/** Authorized family archive export and download routes. */
const express = require('express');
const fs = require('fs');
const db = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const exportService = require('../services/exportService');

const router = express.Router();

function createSlowArchiveStream(filePath) {
  const { Readable } = require('stream');
  const bytes = fs.readFileSync(filePath);
  let offset = 0;
  let timer;
  return new Readable({
    read() {
      timer = setTimeout(() => {
        if (offset >= bytes.length) this.push(null);
        else {
          this.push(bytes.subarray(offset, offset + 16));
          offset += 16;
        }
      }, 10);
    },
    destroy(error, callback) {
      clearTimeout(timer);
      callback(error);
    },
  });
}
router.use(requireAuth);

router.post('/', (req, res, next) => {
  try {
    const { task, promise } = exportService.createExport(db, req.user.id, req.body || {});
    res.status(202).json({ code: 0, message: '正在生成导出文件', data: task });
    // Generation errors are caught by createExport; polling exposes their failed state.
    void promise;
  } catch (error) { next(error); }
});

router.get('/:taskId', (req, res, next) => {
  try {
    const task = exportService.getTask(db, req.user.id, req.params.taskId);
    res.json({ code: 0, message: 'ok', data: task });
  } catch (error) { next(error); }
});

router.post('/:taskId/download-url', (req, res, next) => {
  try {
    const downloadUrl = exportService.getDownloadUrl(db, req.user.id, req.params.taskId);
    res.set('Cache-Control', 'private, no-store');
    res.json({ code: 0, message: '短期下载链接已签发', data: { downloadUrl } });
  } catch (error) { next(error); }
});

router.delete('/:taskId', (req, res, next) => {
  try {
    exportService.revokeTask(db, req.user.id, req.params.taskId);
    res.json({ code: 0, message: '下载已撤销', data: null });
  } catch (error) { next(error); }
});

router.get('/:taskId/download', (req, res, next) => {
  try {
    const { task, filePath, stat } = exportService.authorizeDownload(db, req.user.id, req.params.taskId, req.query.token);
    res.status(200);
    res.set({
      'Content-Type': task.format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf',
      'Content-Length': String(stat.size),
      'Content-Disposition': `attachment; filename="family-archive.${task.format}"; filename*=UTF-8''${encodeURIComponent(task.file_name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    exportService.recordDownload(db, task.id);
    const stream = process.env.NODE_ENV === 'test' && req.headers['x-export-test-slow'] === '1'
      ? createSlowArchiveStream(filePath) : fs.createReadStream(filePath);
    exportService.trackDownload(task.id, stream, res, db);
    stream.on('error', error => {
      if (!res.headersSent) next(error);
      else res.destroy(error);
    });
    stream.pipe(res);
  } catch (error) { next(error); }
});

module.exports = router;
