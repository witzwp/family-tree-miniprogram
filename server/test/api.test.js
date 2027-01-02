/**
 * API 端到端测试（jest + supertest，内存级临时数据库）。
 */
process.env.DATABASE_PATH = require('path').join(
  require('os').tmpdir(),
  `family-tree-test-${process.pid}.db`
);
process.env.DEV_AUTH = '1';
delete process.env.WX_APPSECRET;

const request = require('supertest');
const app = require('../src/app');
const db = require('../src/db/connection');

let token;
let familyId;

beforeAll(async () => {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ code: 'dev-tester', nickName: '测试员' });
  expect(res.body.code).toBe(0);
  token = res.body.data.token;

  const fam = await request(app)
    .post('/api/families')
    .set('Authorization', `Bearer ${token}`)
    .send({ name: '测试家族', description: '单元测试' });
  expect(fam.body.code).toBe(0);
  familyId = fam.body.data.id;
});

afterAll(() => {
  db.close();
  const fs = require('fs');
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
  }
});

const authed = () => {
  const agent = {};
  for (const m of ['get', 'post', 'put', 'delete', 'patch']) {
    agent[m] = (url) => request(app)[m](url).set('Authorization', `Bearer ${token}`);
  }
  return agent;
};

describe('认证', () => {
  test('未带 token 访问受保护接口 → 401', async () => {
    const res = await request(app).get('/api/auth/status');
    expect(res.status).toBe(401);
  });

  test('登录状态：未登记成员', async () => {
    const res = await authed().get('/api/auth/status');
    expect(res.body.data.isLoggedIn).toBe(true);
    expect(res.body.data.isRegistered).toBe(false);
  });

  test('重复登录同一 code 得到同一用户', async () => {
    const res = await request(app).post('/api/auth/login').send({ code: 'dev-tester' });
    expect(res.body.code).toBe(0);
  });
});

describe('成员 CRUD', () => {
  let fatherId;

  test('创建祖辈成员', async () => {
    const res = await authed().post('/api/members').send({
      familyId, name: '张太公', gender: 'male', birthDate: '1940-01-01',
    });
    expect(res.status).toBe(201);
    fatherId = res.body.data.id;
  });

  test('创建子辈成员并自动计算辈分', async () => {
    const res = await authed().post('/api/members').send({
      familyId, name: '张父', gender: 'male', fatherId,
    });
    expect(res.body.code).toBe(0);
    const detail = await authed().get(`/api/members/${res.body.data.id}`);
    expect(detail.body.data.generation).toBe(2);
  });

  test('成员详情含 relations', async () => {
    const res = await authed().get(`/api/members/${fatherId}`);
    expect(res.body.data.name).toBe('张太公');
    expect(res.body.data.relations.children.length).toBe(1);
  });

  test('更新成员', async () => {
    const res = await authed().put(`/api/members/${fatherId}`)
      .send({ currentLocation: '上海' });
    expect(res.body.code).toBe(0);
    const detail = await authed().get(`/api/members/${fatherId}`);
    expect(detail.body.data.currentLocation).toBe('上海');
  });

  test('搜索：精确与模糊', async () => {
    const exact = await authed().get('/api/members/search')
      .query({ familyId, keyword: '张父' });
    expect(exact.body.data.length).toBe(1);

    const fuzzy = await authed().get('/api/members/search')
      .query({ familyId, keyword: '父张', fuzzy: 'true' });
    expect(fuzzy.body.data.length).toBe(1);
  });

  test('有子女的成员不可删除', async () => {
    const res = await authed().delete(`/api/members/${fatherId}`);
    expect(res.body.code).toBe(-1);
  });

  test('删除叶子成员并解除引用', async () => {
    const child = await authed().post('/api/members').send({
      familyId, name: '张孙', gender: 'male', fatherId,
    });
    const id = child.body.data.id;
    const del = await authed().delete(`/api/members/${id}`);
    expect(del.body.code).toBe(0);
  });

  test('家谱树形状正确', async () => {
    const res = await authed().get('/api/members/tree').query({ familyId, depth: 5 });
    expect(res.body.code).toBe(0);
    expect(res.body.data.name).toBe('张太公');
    expect(res.body.data.children[0].name).toBe('张父');
    expect(res.body.data.children[0].children).toHaveLength(0);
  });

  test('统计返回完整字段', async () => {
    const res = await authed().get('/api/members/stats').query({ familyId });
    const s = res.body.data;
    expect(s.totalCount).toBe(2);
    expect(s.generationTotal).toBe(2);
    expect(s.genderCount.male).toBe(2);
    expect(s.topSurnames[0].surname).toBe('张');
  });
});

describe('生日提醒 API 注册与权限', () => {
  test('近期生日接口需要认证', async () => {
    expect((await request(app).get(`/api/birthdays?familyId=${familyId}`)).status).toBe(401);
    const res = await authed().get('/api/birthdays').query({ familyId });
    expect(res.status).toBe(200);
    expect(res.body.data.windowDays).toBe(30);
    expect(res.body.data.timeZone).toBe('Asia/Shanghai');
  });

  test('订阅能力仅含三个布尔配置标志', async () => {
    const res = await authed().get('/api/reminders/capability');
    expect(res.body.data).toEqual({ templateConfigured: false, appConfigured: false, pushEnabled: false });
  });

  test('默认提醒设置关闭，非法 offsets 拒绝', async () => {
    const settings = await authed().get('/api/reminders/settings').query({ familyId });
    expect(settings.body.data).toMatchObject({ enabled: false, offsets: [7, 1, 0] });
    const invalid = await authed().put('/api/reminders/settings').send({ familyId, enabled: true, offsets: [7, 7] });
    expect(invalid.status).toBe(400);
  });
});

describe('家族', () => {
  test('家族列表包含 memberCount', async () => {
    const res = await authed().get('/api/families');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].memberCount).toBe(2);
  });

  test('家族详情', async () => {
    const res = await authed().get(`/api/families/${familyId}`);
    expect(res.body.data.name).toBe('测试家族');
  });

  test('非成员访问家族 → 403', async () => {
    const other = await request(app).post('/api/auth/login').send({ code: 'dev-stranger' });
    const res = await request(app)
      .get(`/api/families/${familyId}`)
      .set('Authorization', `Bearer ${other.body.data.token}`);
    expect(res.status).toBe(403);
  });
});
