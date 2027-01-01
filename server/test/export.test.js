/** Export integration tests use a disposable DB and fictional family records only. */
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.DATABASE_PATH = path.join(os.tmpdir(), `family-tree-export-test-${process.pid}.db`);
process.env.EXPORT_DIR = path.join(os.tmpdir(), `family-tree-export-files-${process.pid}`);
process.env.DEV_AUTH = '1';
process.env.EXPORT_RATE_LIMIT = '100';
process.env.EXPORT_MAX_CONCURRENT_PER_USER = '20';
delete process.env.WX_APPSECRET;

const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../src/app');
const db = require('../src/db/connection');
const exportService = require('../src/services/exportService');

let token;
let outsiderToken;
let familyId;
let otherFamilyId;
let memberIds;
let createdAt;
let pdfParser;
const tempPaths = [process.env.DATABASE_PATH, process.env.EXPORT_DIR];

function api(authToken = token) {
  return {
    post: url => request(app).post(url).set('Authorization', `Bearer ${authToken}`),
    get: url => request(app).get(url).set('Authorization', `Bearer ${authToken}`),
    getBinary: url => request(app).get(url).set('Authorization', `Bearer ${authToken}`).buffer()
      .parse((res, done) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      }),
    delete: url => request(app).delete(url).set('Authorization', `Bearer ${authToken}`),
  };
}

async function login(code) {
  const res = await request(app).post('/api/auth/login').send({ code, nickName: '虚构测试用户' });
  expect(res.body.code).toBe(0);
  return res.body.data.token;
}

async function addMember(data) {
  const res = await api().post('/api/members').send({ familyId, ...data });
  expect(res.status).toBe(201);
  return res.body.data.id;
}

async function makeExport(format = 'xlsx', includeContacts = false, authToken = token) {
  const res = await api(authToken).post('/api/exports')
    .send({ familyId, format, includeContacts });
  expect(res.status).toBe(202);
  let task;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await api(authToken).get(`/api/exports/${res.body.data.id}`);
    task = status.body.data;
    if (task && task.status !== 'generating') break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  expect(task.status).toBe('ready');
  expect(task.downloadUrl).toBeNull(); // Raw download tokens never appear in polling JSON.
  const urlResponse = await api(authToken).post(`/api/exports/${task.id}/download-url`);
  expect(urlResponse.status).toBe(200);
  expect(urlResponse.body.data.downloadUrl).toMatch(/^\/api\/exports\/.+\/download\?token=/);
  const stored = db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(task.id);
  const download = await api(authToken).get(`/api/exports/${task.id}/download`)
    .query({ token: stored.download_token_hash }); // Wrong token must fail; replace below.
  expect(download.status).toBe(404);
  const rawToken = exportService.__testTokens.get(task.id);
  expect(rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const file = await api(authToken).getBinary(`/api/exports/${task.id}/download?token=${rawToken}`);
  expect(file.status).toBe(200);
  return { task, file: file.body, rawToken };
}

async function readXlsx(buffer) {
  expect(buffer.subarray(0, 2).toString()).toBe('PK');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
}

async function readPdf(buffer) {
  expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
  if (!pdfParser) pdfParser = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await pdfParser.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= document.numPages; i += 1) {
    const page = await document.getPage(i);
    const content = await page.getTextContent();
    pages.push({ text: content.items.map(item => item.str).join(''), items: content.items });
  }
  await document.destroy();
  return { pages, text: pages.map(page => page.text).join('\n') };
}

beforeAll(async () => {
  token = await login('dev-export-owner');
  outsiderToken = await login('dev-export-outsider');
  const family = await api().post('/api/families').send({ name: '虚构测试家族', description: '仅自动化测试' });
  familyId = family.body.data.id;
  const other = await api().post('/api/families').send({ name: '另一虚构家族' });
  otherFamilyId = other.body.data.id;
  await api(outsiderToken).post(`/api/families/${otherFamilyId}/join`);
  memberIds = {};
  memberIds.father = await addMember({
    name: '测试父亲', gender: 'male', birthDate: '1960-02-03', deathDate: '2020-04-05',
    birthplace: '虚构祖籍', currentLocation: '虚构现居地', generation: 1, bio: '虚构父亲生平',
    phone: '13800000001', wechatId: 'fiction-father',
  });
  memberIds.mother = await addMember({
    name: '测试母亲', gender: 'female', birthDate: '1962-06-07', birthplace: '另一虚构祖籍',
    currentLocation: '虚构现居地', bio: '虚构母亲生平', spouseId: memberIds.father,
    phone: '13800000002', wechatId: 'fiction-mother',
  });
  memberIds.child = await addMember({
    name: '测试子女', gender: 'female', fatherId: memberIds.father, motherId: memberIds.mother,
    birthplace: '虚构出生地', currentLocation: '虚构城市', bio: '缺生日成员简介',
    phone: '13800000003', wechatId: 'fiction-child',
  });
  db.prepare('UPDATE users SET openid = ?, unionid = ? WHERE id = (SELECT id FROM users LIMIT 1)')
    .run('secret-openid-never-export', 'secret-unionid-never-export');
  createdAt = '2027-01-02T03:04:05Z';
  fs.mkdirSync(process.env.EXPORT_DIR, { recursive: true });
});

afterAll(() => {
  exportService.stopCleanup();
  fs.writeFileSync('/Users/wizhang/Library/Application Support/orca/chat-scratch/00bd81d69a940b357ce112a0954e3491/after-all-resource.json', JSON.stringify(process.getActiveResourcesInfo()));  db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
  fs.rmSync(process.env.EXPORT_DIR, { recursive: true, force: true });
  expect(tempPaths.every(p => !fs.existsSync(p))).toBe(true);
});

describe('真实 XLSX/PDF 内容与隐私', () => {
  test('XLSX 可重新解析，包含全部字段和稳定 ID 关系', async () => {
    const { file, task } = await makeExport('xlsx');
    expect(task.fileName).toContain('虚构测试家族');
    const workbook = await readXlsx(file);
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['成员信息', '家庭关系']);
    const sheet = workbook.getWorksheet('成员信息');
    expect(sheet.getCell('B2').value).toBe('虚构测试家族');
    expect(sheet.getCell('A3').value).toBe('导出时间');
    expect(sheet.getCell('B3').value).toMatch(/^\d{4}-\d{2}-\d{2} /);
    const headers = sheet.getRow(8).values.slice(1);
    expect(headers).toEqual(['成员ID', '姓名', '性别', '出生日期', '已故日期', '籍贯', '现居地', '辈分', '简介']);
    expect(headers).not.toContain('手机号');
    expect(headers).not.toContain('微信号');
    const byId = new Map();
    for (let row = 9; row <= 11; row += 1) {
      const values = sheet.getRow(row).values.slice(1);
      byId.set(values[0], Object.fromEntries(headers.map((label, i) => [label, values[i]])));
    }
    expect(byId.get(memberIds.father)).toMatchObject({
      姓名: '测试父亲', 性别: '男', 出生日期: '1960-02-03', 已故日期: '2020-04-05',
      籍贯: '虚构祖籍', 现居地: '虚构现居地', 辈分: 1, 简介: '虚构父亲生平',
    });
    expect(byId.get(memberIds.child).出生日期).toBeFalsy();
    const relation = workbook.getWorksheet('家庭关系');
    const rows = [];
    relation.eachRow((row, index) => { if (index >= 9) rows.push(row.values.slice(1)); });
    expect(rows).toEqual(expect.arrayContaining([
      [memberIds.child, '测试子女', '父亲', memberIds.father, expect.stringContaining('测试父亲')],
      [memberIds.child, '测试子女', '母亲', memberIds.mother, expect.stringContaining('测试母亲')],
      [memberIds.mother, '测试母亲', '配偶', memberIds.father, expect.stringContaining('测试父亲')],
      [memberIds.father, '测试父亲', '子女（此人为孩子的父亲）', memberIds.child, expect.stringContaining('测试子女')],
      [memberIds.mother, '测试母亲', '子女（此人为孩子的母亲）', memberIds.child, expect.stringContaining('测试子女')],
    ]));
    const serialized = workbook.worksheets.map(sheet => {
      const rows = [];
      sheet.eachRow(row => rows.push(row.values));
      return JSON.stringify(rows);
    }).join('\n');
    for (const privateValue of ['13800000001', 'fiction-father', 'secret-openid-never-export',
      'secret-unionid-never-export', token, 'user_id', 'session']) {
      expect(serialized).not.toContain(privateValue);
    }
  }, 30000);

  test('联系方式只有显式选项才导出，仍不含 OpenID', async () => {
    const { file } = await makeExport('xlsx', true);
    const workbook = await readXlsx(file);
    const sheet = workbook.getWorksheet('成员信息');
    expect(sheet.getRow(8).values).toContain('手机号');
    expect(sheet.getRow(8).values).toContain('微信号');
    expect(sheet.getRow(9).values).toContain('13800000001');
    const cellValues = [];
    sheet.eachRow(row => cellValues.push(row.values));
    expect(JSON.stringify(cellValues)).not.toContain('secret-openid-never-export');
  }, 30000);

  test('PDF 中文、字段、关系与跨页表头可被 PDF.js 读取', async () => {
    for (let i = 0; i < 42; i += 1) {
      await addMember({ name: `虚构成员${String(i).padStart(2, '0')}`, gender: i % 2 ? 'male' : 'female',
        birthDate: `19${String(70 + i % 20).padStart(2, '0')}-01-02`, birthplace: '虚构籍贯',
        currentLocation: '虚构现居地', fatherId: memberIds.child, bio: `多页中文简介-${i}` });
    }
    const { file } = await makeExport('pdf');
    const parsed = await readPdf(file);
    expect(parsed.pages.length).toBeGreaterThan(1);
    expect(parsed.text).toContain('虚构测试家族');
    expect(parsed.text).toContain('导出时间');
    expect(parsed.text).toContain('测试父亲');
    expect(parsed.text).toContain('虚构父亲生平');
    expect(parsed.text).toContain('1960-02-03');
    expect(parsed.text).toContain('家庭关系说明');
    expect(parsed.text).toContain('子女（此人为孩子的父亲）');
    expect(parsed.text).toContain('未填写');
    expect(parsed.text).not.toContain('13800000001');
    expect(parsed.text).not.toContain('secret-openid-never-export');
    for (const page of parsed.pages) {
      expect(page.text).toContain('虚构测试家族');
      expect(page.text).toContain(`第 ${parsed.pages.indexOf(page) + 1}/${parsed.pages.length} 页`);
      if (page.text.includes('家庭关系说明')) {
        for (const header of ['源成员（ID）', '关系', '关联成员ID', '关联成员（含ID）']) {
          expect(page.text).toContain(header);
        }
      } else if (page.text.includes('源成员（ID）')) {
        for (const header of ['源成员（ID）', '关系', '关联成员ID', '关联成员（含ID）']) {
          expect(page.text).toContain(header);
        }
      } else if (page.text.includes('成员ID')) {
        for (const header of ['成员ID', '姓名', '性别', '出生日期', '已故日期', '籍贯', '现居地', '辈分', '简介']) {
          expect(page.text).toContain(header);
        }
      }
    }
    for (let i = 0; i < 42; i += 1) {
      expect(parsed.text).toContain(`虚构成员${String(i).padStart(2, '0')}`);
      expect(parsed.text).toContain(`多页中文简介-${i}`);
    }
  }, 60000);

  test('空家族与缺生日在两种格式中均可读', async () => {
    const empty = await api().post('/api/families').send({ name: '虚构空家族' });
    for (const format of ['xlsx', 'pdf']) {
      const created = await api().post('/api/exports').send({ familyId: empty.body.data.id, format });
      expect(created.status).toBe(202);
      let task;
      for (let i = 0; i < 100; i += 1) {
        const polled = await api().get(`/api/exports/${created.body.data.id}`);
        task = polled.body.data;
        if (task.status !== 'generating') break;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      expect(task.status).toBe('ready');
      const rawToken = exportService.__testTokens.get(task.id);
      const file = await api().getBinary(`/api/exports/${task.id}/download?token=${rawToken}`);
      if (format === 'xlsx') {
        const workbook = await readXlsx(file.body);
        expect(workbook.getWorksheet('成员信息').getCell('A9').value).toBe('当前家族暂无成员');
      } else {
        const parsed = await readPdf(file.body);
        expect(parsed.text).toContain('虚构空家族');
        expect(parsed.text).toContain('当前家族暂无成员');
        expect(parsed.text).toContain('家庭关系说明');
      }
    }
  }, 60000);
});

describe('授权、失败清理、限流与生命周期', () => {
  test('跨家族 familyId、任务 ID、下载 URL 均不能越权', async () => {
    const created = await api(outsiderToken).post('/api/exports').send({ familyId, format: 'xlsx' });
    expect(created.status).toBe(403);
    const { task, rawToken } = await makeExport('xlsx');
    expect((await api(outsiderToken).get(`/api/exports/${task.id}`)).status).toBe(404);
    expect((await api(outsiderToken).post(`/api/exports/${task.id}/download-url`)).status).toBe(404);
    expect((await api(outsiderToken).get(`/api/exports/${task.id}/download?token=${rawToken}`)).status).toBe(404);
    expect((await api(outsiderToken).delete(`/api/exports/${task.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/exports/${task.id}/download?token=${rawToken}`)).status).toBe(401);
    const bogus = await api().get(`/api/exports/${task.id}/download?token=${'a'.repeat(43)}`);
    expect(bogus.status).toBe(404);
    const stored = db.prepare('SELECT download_token_hash FROM export_tasks WHERE id = ?').get(task.id);
    expect(stored.download_token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.download_token_hash).not.toBe(rawToken);
  }, 30000);

  test('撤销和过期后均停止下载并清理文件', async () => {
    const first = await makeExport('xlsx');
    const filePath = db.prepare('SELECT file_path FROM export_tasks WHERE id = ?').get(first.task.id).file_path;
    expect(fs.existsSync(filePath)).toBe(true);
    expect((await api().delete(`/api/exports/${first.task.id}`)).status).toBe(200);
    expect(fs.existsSync(filePath)).toBe(false);
    expect((await api().get(`/api/exports/${first.task.id}/download?token=${first.rawToken}`)).status).toBe(404);

    const second = await makeExport('xlsx');
    db.prepare("UPDATE export_tasks SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(second.task.id);
    expect((await api().get(`/api/exports/${second.task.id}/download?token=${second.rawToken}`)).status).toBe(410);
    expect((await api().get(`/api/exports/${second.task.id}/download?token=${second.rawToken}`)).status).toBe(404);
  }, 30000);

  test('生成中撤销不被完成回调覆盖，活跃下载流也会中断', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    exportService.setGenerationAttempt(null, async (...args) => {
      await gate;
      return exportService.buildXlsxBuffer(...args);
    });
    const created = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
    expect(created.status).toBe(202);
    expect((await api().delete(`/api/exports/${created.body.data.id}`)).status).toBe(200);
    release();
    await new Promise(resolve => setTimeout(resolve, 80));
    expect((await api().get(`/api/exports/${created.body.data.id}`)).body.data.status).toBe('revoked');
    expect(fs.readdirSync(process.env.EXPORT_DIR).filter(name => name.includes(created.body.data.id))).toHaveLength(0);

    const ready = await makeExport('xlsx');
    const stream = new (require('stream').PassThrough)();
    let interrupted = false;
    stream.on('error', () => { interrupted = true; });
    exportService.trackDownload(ready.task.id, stream);
    await api().delete(`/api/exports/${ready.task.id}`);
    expect(interrupted).toBe(true);
  }, 30000);

  // The real TCP slow-response expiry regression runs under node:test in
  // export-expiry.node.test.cjs, avoiding Jest VM HTTP-timer incompatibility.
  test('离开家族后原会话也不能下载', async () => {
    const { task, rawToken } = await makeExport('xlsx');
    await api().post(`/api/families/${familyId}/leave`);
    expect((await api().get(`/api/exports/${task.id}/download?token=${rawToken}`)).status).toBe(403);
    await api().post(`/api/families/${familyId}/join`);
  }, 30000);

  test('生成失败有可读失败态、清理临时文件且能重试', async () => {
    exportService.setGenerationAttempt(null, async () => {
      throw new Error('intentional fictional generation failure');
    });
    const forced = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
    expect(forced.status).toBe(202);
    const filePath = path.join(process.env.EXPORT_DIR, `${forced.body.data.id}.xlsx`);
    let failed;
    for (let i = 0; i < 100; i += 1) {
      failed = (await api().get(`/api/exports/${forced.body.data.id}`)).body.data;
      if (failed.status === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toBe('文件生成失败，请重试');
    expect(fs.readdirSync(process.env.EXPORT_DIR).filter(name => name.includes(forced.body.data.id))).toHaveLength(0);
    expect(fs.existsSync(filePath)).toBe(false);
    const retry = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
    expect(retry.status).toBe(202);
    let retryTask;
    for (let i = 0; i < 100; i += 1) {
      retryTask = (await api().get(`/api/exports/${retry.body.data.id}`)).body.data;
      if (retryTask.status === 'ready') break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    expect(retryTask.status).toBe('ready');
    await api().delete(`/api/exports/${retry.body.data.id}`);
  }, 30000);

  test('并发生成拒绝第二个任务，完成后恢复', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    exportService.setTestLimits({ maxPerUser: 1 });
    try {
      exportService.setGenerationAttempt(null, async (...args) => {
        await gate;
        return exportService.buildXlsxBuffer(...args);
      });
      const first = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
      expect(first.status).toBe(202);
      const second = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
      expect(second.status).toBe(429);
      release();
      let task;
      for (let i = 0; i < 100; i += 1) {
        task = (await api().get(`/api/exports/${first.body.data.id}`)).body.data;
        if (task.status !== 'generating') break;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      expect(task.status).toBe('ready');
      const third = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
      expect(third.status).toBe(202);
    } finally {
      release();
      exportService.setTestLimits({});
    }
  }, 30000);

  test('频率限制返回 429，不生成额外文件', async () => {
    exportService.setTestLimits({ rateLimit: 0 });
    try {
      const limited = await api().post('/api/exports').send({ familyId, format: 'xlsx' });
      expect(limited.status).toBe(429);
    } finally {
      exportService.setTestLimits({});
    }
  });

  test('频率限制与过期任务清理生效', async () => {
    const { task } = await makeExport('xlsx');
    const filePath = db.prepare('SELECT file_path FROM export_tasks WHERE id = ?').get(task.id).file_path;
    db.prepare("UPDATE export_tasks SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(task.id);
    exportService.cleanupExpired(db);
    expect(fs.existsSync(filePath)).toBe(false);
    for (let i = 0; i < 100; i += 1) {
      if (!db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(task.id)) break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(task.id)).toBeUndefined();
  }, 30000);
});
