/** Session/family-scoped export jobs, random downloads, limits and finite TTL. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const documents = require('./exportDocuments');

const running = new Set();
const activeDownloads = new Map();
const activeByUser = new Map();
const rateByUser = new Map();
const generationAttempts = new Map();
const testTokens = new Map();
const testLimits = { maxPerUser: null, rateLimit: null };
let cleanupTimer = null;
let nextTestBuild = null;

function nowIso(now = new Date()) { return now.toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function httpError(status, message) { return Object.assign(new Error(message), { status }); }

function removeFile(filePath) {
  if (!filePath) return;
  const root = path.resolve(config.exportDir) + path.sep;
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(root)) return;
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile()) return;
    fs.unlinkSync(resolved);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Export file cleanup failed:', error.message);
  }
}

function isMember(db, userId, familyId) {
  return Boolean(db.prepare(
    `SELECT 1 AS ok FROM families f JOIN family_members fm ON fm.family_id = f.id
     WHERE f.id = ? AND fm.user_id = ?`
  ).get(familyId, userId));
}

function rateAndConcurrencyCheck(db, userId) {
  const now = Date.now();
  const maxPerUser = testLimits.maxPerUser === null ? config.exportMaxConcurrentPerUser : testLimits.maxPerUser;
  const rateLimit = testLimits.rateLimit === null ? config.exportRateLimit : testLimits.rateLimit;
  const previous = (rateByUser.get(userId) || []).filter(time => now - time < config.exportRateWindowMs);
  if (previous.length >= rateLimit) throw httpError(429, '导出请求过于频繁，请稍后再试');
  if ((activeByUser.get(userId) || 0) >= maxPerUser || running.size >= config.exportMaxConcurrentTotal) {
    throw httpError(429, '已有导出正在生成，请稍后重试');
  }
  const active = db.prepare(
    `SELECT COUNT(*) AS count FROM export_tasks
     WHERE user_id = ? AND status = 'generating' AND created_at > datetime('now', '-5 minutes')`
  ).get(userId).count;
  if (active >= maxPerUser) throw httpError(429, '已有导出正在生成，请稍后重试');
  previous.push(now);
  rateByUser.set(userId, previous);
  if (rateByUser.size > 1000) {
    for (const [id, times] of rateByUser) {
      if (!times.some(time => now - time < config.exportRateWindowMs)) rateByUser.delete(id);
    }
  }
}

function taskView(task) {
  return {
    id: task.id, status: task.status, format: task.format,
    fileName: task.file_name, createdAt: task.created_at, expiresAt: task.expires_at,
    includeContacts: Boolean(task.include_contacts), errorMessage: task.error_message,
    downloadUrl: null,
  };
}

function getDownloadUrl(db, userId, taskId) {
  const task = ownedTask(db, userId, taskId);
  if (task.status !== 'ready') throw httpError(409, '文件尚未生成或已失效');
  if (task.expires_at <= nowIso()) {
    revokeTask(db, userId, taskId);
    throw httpError(410, '下载链接已过期，请重新导出');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('UPDATE export_tasks SET download_token_hash = ? WHERE id = ? AND status = \'ready\'')
    .run(tokenHash, taskId);
  if (process.env.NODE_ENV === 'test') testTokens.set(taskId, token);
  return `/api/exports/${taskId}/download?token=${token}`;
}

function createExport(db, userId, options) {
  const { familyId, format, includeContacts } = options;
  const id = Number(familyId);
  if (!Number.isInteger(id) || id < 1 || !['xlsx', 'pdf'].includes(format)) {
    throw httpError(400, '请选择当前家族及 Excel / PDF 格式');
  }
  if (!isMember(db, userId, id)) throw httpError(403, '无权导出该家族');
  rateAndConcurrencyCheck(db, userId);
  const taskId = crypto.randomUUID();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + config.exportTtlSeconds * 1000).toISOString();
  db.prepare(
    `INSERT INTO export_tasks (id, family_id, user_id, format, include_contacts, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'generating', ?, ?)`
  ).run(taskId, id, userId, format, includeContacts === true ? 1 : 0, createdAt, expiresAt);
  activeByUser.set(userId, (activeByUser.get(userId) || 0) + 1);
  if (process.env.NODE_ENV === 'test' && nextTestBuild) {
    generationAttempts.set(taskId, nextTestBuild);
    nextTestBuild = null;
  }
  running.add(taskId);
  const promise = Promise.resolve().then(() => generateTask(db, taskId, createdAt)).catch(error => {
    console.error(`Export ${taskId} failed: ${error.message}`);
  }).finally(() => {
    running.delete(taskId);
    generationAttempts.delete(taskId);
    if (process.env.NODE_ENV === 'test' && !db.prepare('SELECT 1 FROM export_tasks WHERE id = ? AND status = \'ready\'').get(taskId)) {
      testTokens.delete(taskId);
    }
    activeByUser.set(userId, Math.max(0, (activeByUser.get(userId) || 1) - 1));
  });
  return { task: taskView(db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(taskId)), promise };
}

/** Uses a one-time in-process generator builder so failure tests use a real task. */
function setGenerationAttempt(taskId, build) {
  if (process.env.NODE_ENV !== 'test') return;
  if (taskId === null) nextTestBuild = build;
  else generationAttempts.set(taskId, build);
}

async function generateTask(db, taskId, createdAt) {
  const task = db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(taskId);
  if (!task || task.status !== 'generating' || !isMember(db, task.user_id, task.family_id)) {
    revokeTask(db, taskId);
    return;
  }
  const filePath = path.join(config.exportDir, `${taskId}.${task.format}`);
  const partialPath = `${filePath}.partial`;
  try {
    fs.mkdirSync(config.exportDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(config.exportDir, 0o700);
    documents.validateFont();
    const archive = documents.getFamilyArchive(db, task.family_id, Boolean(task.include_contacts));
    const build = generationAttempts.get(taskId) || (task.format === 'xlsx'
      ? documents.buildXlsxBuffer : documents.buildPdfBuffer);
    generationAttempts.delete(taskId);
    const buffer = await build(archive, createdAt, Boolean(task.include_contacts), config.exportMaxFileBytes);
    if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > config.exportMaxFileBytes) {
      throw new Error('导出文件为空或超过大小限制');
    }
    if (!isMember(db, task.user_id, task.family_id)) throw httpError(403, '家族成员资格已失效');
    const current = db.prepare('SELECT status FROM export_tasks WHERE id = ?').get(taskId);
    if (!current || current.status !== 'generating') throw new Error('导出已过期或已撤销');
    const fileName = documents.safeFileName(archive.family.name, task.format, createdAt);
    const descriptor = fs.openSync(partialPath, 'wx', 0o600);
    try { fs.writeFileSync(descriptor, buffer); } finally { fs.closeSync(descriptor); }
    fs.renameSync(partialPath, filePath);
    fs.chmodSync(filePath, 0o600);
    const downloadToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(downloadToken).digest('hex');
    if (process.env.NODE_ENV === 'test') testTokens.set(taskId, downloadToken);
    const result = db.prepare(
      `UPDATE export_tasks SET status = 'ready', file_path = ?, file_name = ?, download_token_hash = ?
       WHERE id = ? AND status = 'generating' AND expires_at > ?`
    ).run(filePath, fileName, tokenHash, taskId, nowIso());
    if (result.changes !== 1) {
      removeFile(filePath);
      throw new Error('导出已过期或已撤销');
    }
  } catch (error) {
    removeFile(partialPath);
    removeFile(filePath);
    db.prepare(
      `UPDATE export_tasks SET status = 'failed', file_path = NULL, error_message = ?,
       download_token_hash = NULL WHERE id = ? AND status = 'generating'`
    ).run(error.status === 403 ? error.message : '文件生成失败，请重试', taskId);
    throw error;
  } finally {
    removeFile(partialPath);
  }
}

function ownedTask(db, userId, taskId) {
  if (typeof taskId !== 'string' || !/^[a-f0-9-]{36}$/.test(taskId)) throw httpError(404, '导出任务不存在');
  const task = db.prepare('SELECT * FROM export_tasks WHERE id = ? AND user_id = ?').get(taskId, userId);
  if (!task) throw httpError(404, '导出任务不存在');
  if (!isMember(db, userId, task.family_id)) throw httpError(403, '无权访问该家族导出');
  return task;
}

function getTask(db, userId, taskId) {
  const task = ownedTask(db, userId, taskId);
  if (task.status === 'ready' && task.expires_at <= nowIso()) {
    revokeTask(db, userId, taskId);
    throw httpError(410, '下载链接已过期，请重新导出');
  }
  return taskView(task);
}

/** Idempotently stops every active response before removing private archive metadata. */
function invalidateTask(db, task, now = new Date()) {
  if (!task) return;
  db.prepare(
    `UPDATE export_tasks SET status = 'revoked', revoked_at = ?, download_token_hash = NULL
     WHERE id = ? AND status != 'revoked'`
  ).run(now.toISOString(), task.id);
  testTokens.delete(task.id);
  for (const stream of activeDownloads.get(task.id) || []) {
    if (stream.response && !stream.response.destroyed) stream.response.destroy();
    stream.destroy(new Error('下载已过期或撤销'));
    if (!stream.closed) stream.emit('close');
  }
  removeFile(task.file_path);
}

function revokeTask(db, userIdOrTaskId, taskId) {
  const task = taskId ? ownedTask(db, userIdOrTaskId, taskId)
    : db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(userIdOrTaskId);
  invalidateTask(db, task);
}

function authorizeDownload(db, userId, taskId, token) {
  const task = ownedTask(db, userId, taskId);
  if (task.status !== 'ready' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw httpError(404, '下载链接无效或已撤销');
  }
  const supplied = Buffer.from(token);
  const expected = crypto.createHash('sha256').update(supplied).digest();
  const stored = task.download_token_hash ? Buffer.from(task.download_token_hash, 'hex') : Buffer.alloc(32);
  if (stored.length !== 32 || !crypto.timingSafeEqual(stored, expected)) {
    throw httpError(404, '下载链接无效或已撤销');
  }
  if (task.expires_at <= nowIso()) {
    revokeTask(db, userId, taskId);
    throw httpError(410, '下载链接已过期，请重新导出');
  }
  const expectedPath = path.resolve(config.exportDir, `${taskId}.${task.format}`);
  if (!task.file_path || path.resolve(task.file_path) !== expectedPath) {
    throw httpError(404, '导出文件已清理，请重新导出');
  }
  let stat;
  try { stat = fs.statSync(expectedPath); } catch { throw httpError(404, '导出文件已清理，请重新导出'); }
  if (!stat.isFile()) throw httpError(404, '导出文件已清理，请重新导出');
  return { task, filePath: expectedPath, stat };
}

function recordDownload(db, taskId) {
  db.prepare('UPDATE export_tasks SET last_downloaded_at = ? WHERE id = ?').run(nowIso(), taskId);
}

function trackDownload(taskId, stream, response, database) {
  if (!activeDownloads.has(taskId)) activeDownloads.set(taskId, new Set());
  stream.response = response;
  activeDownloads.get(taskId).add(stream);
  stream.once('close', () => {
    const streams = activeDownloads.get(taskId);
    if (streams) streams.delete(stream);
    if (streams && streams.size === 0) {
      activeDownloads.delete(taskId);
      // Expiry keeps metadata until all active streams have actually closed.
      if (database && database.open) {
        database.prepare("DELETE FROM export_tasks WHERE id = ? AND status = 'revoked'").run(taskId);
      }
    }
  });
}

function cleanupExpired(db, now = new Date()) {
  const iso = now.toISOString();
  const rows = db.prepare(
    `SELECT id, file_path, status FROM export_tasks
     WHERE (status IN ('ready', 'failed', 'revoked') AND COALESCE(revoked_at, expires_at) <= ?)
        OR (status = 'generating' AND created_at <= ?)`
  ).all(iso, new Date(now.getTime() - 5 * 60 * 1000).toISOString());
  for (const task of rows) {
    invalidateTask(db, task, now);
    if (!running.has(task.id) && !(activeDownloads.get(task.id) || []).size) {
      db.prepare('DELETE FROM export_tasks WHERE id = ?').run(task.id);
      testTokens.delete(task.id);
    }
  }
  // Remove orphaned final files and partial files from a crashed process.
  try {
    const knownPaths = new Set(db.prepare('SELECT file_path FROM export_tasks WHERE file_path IS NOT NULL')
      .all().map(row => path.resolve(row.file_path)));
    for (const file of fs.readdirSync(config.exportDir)) {
      if (!/^[a-f0-9-]{36}\.(xlsx|pdf)(\.partial)?$/.test(file)) continue;
      const fullPath = path.join(config.exportDir, file);
      const stat = fs.lstatSync(fullPath);
      const ageExpired = now.getTime() - stat.mtimeMs > config.exportTtlSeconds * 1000;
      if (stat.isFile() && ageExpired && (!knownPaths.has(path.resolve(fullPath)) || file.endsWith('.partial'))) {
        removeFile(fullPath);
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Export cleanup failed:', error.message);
  }
}

function startCleanup(db) {
  if (cleanupTimer) return;
  documents.validateFont();
  cleanupExpired(db);
  cleanupTimer = setInterval(() => {
    try { cleanupExpired(db); } catch (error) { console.error('Export cleanup failed:', error.message); }
  }, config.exportCleanupIntervalMs);
  cleanupTimer.unref();
}

function stopCleanup() {
  if (cleanupTimer) clearInterval(cleanupTimer);
  cleanupTimer = null;
}

function setTestLimits(limits) {
  if (process.env.NODE_ENV !== 'test') return;
  testLimits.maxPerUser = limits.maxPerUser === undefined ? null : limits.maxPerUser;
  testLimits.rateLimit = limits.rateLimit === undefined ? null : limits.rateLimit;
}

module.exports = {
  createExport, getTask, getDownloadUrl, revokeTask, authorizeDownload, recordDownload, trackDownload,
  cleanupExpired, startCleanup, stopCleanup, setGenerationAttempt, setTestLimits, __testTokens: testTokens,
  getFamilyArchive: documents.getFamilyArchive,
  buildXlsxBuffer: documents.buildXlsxBuffer, buildPdfBuffer: documents.buildPdfBuffer,
};
