'use strict';

process.env.DATABASE_PATH = require('node:path').join(require('node:os').tmpdir(), `family-tree-authz-${process.pid}.db`);
process.env.DEV_AUTH = '1';
process.env.WX_BIRTHDAY_TEMPLATE_ID = 'test-template';
process.env.BIRTHDAY_REMINDERS_ENABLED = 'true';
delete process.env.WX_APPSECRET;

const fs = require('node:fs');
const request = require('supertest');
const app = require('../src/app');
const db = require('../src/db/connection');
const service = require('../src/services/reminderService');

let ownerToken;
let strangerToken;
let familyId;
let otherFamilyId;
let memberId;
let otherMemberId;
let outsiderId;

async function login(code) {
  const response = await request(app).post('/api/auth/login').send({ code });
  return response.body.data.token;
}
function get(token, path) { return request(app).get(path).set('Authorization', `Bearer ${token}`); }
function put(token, path, body) { return request(app).put(path).set('Authorization', `Bearer ${token}`).send(body); }
function post(token, path, body) { return request(app).post(path).set('Authorization', `Bearer ${token}`).send(body); }

beforeAll(async () => {
  ownerToken = await login('dev-owner');
  strangerToken = await login('dev-stranger');
  familyId = (await post(ownerToken, '/api/families', { name: 'Authorized family' })).body.data.id;
  otherFamilyId = (await post(strangerToken, '/api/families', { name: 'Other family' })).body.data.id;
  memberId = (await post(ownerToken, '/api/members', { familyId, name: 'Owner member', birthDate: '1990-01-15', phone: 'private-phone' })).body.data.id;
  otherMemberId = (await post(strangerToken, '/api/members', { familyId: otherFamilyId, name: 'Private member', phone: 'other-private-phone' })).body.data.id;
  outsiderId = (await post(strangerToken, '/api/members', { familyId: otherFamilyId, name: 'Outside relation' })).body.data.id;
  db.prepare('UPDATE members SET father_id = ? WHERE id = ?').run(outsiderId, memberId);
});

afterAll(() => {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
});

describe('member object-level authorization and deep links', () => {
  test('cross-family detail returns generic 403 even with forged familyId', async () => {
    for (const suffix of ['', `?familyId=${otherFamilyId}`, `?familyId=${familyId}`]) {
      const result = await get(ownerToken, `/api/members/${otherMemberId}${suffix}`);
      expect(result.status).toBe(403);
      expect(result.body.code).toBe(403);
      expect(result.body.data).toBeNull();
      expect(JSON.stringify(result.body)).not.toContain('Private member');
      expect(JSON.stringify(result.body)).not.toContain('other-private-phone');
    }
  });

  test('relations cannot expose a cross-family parent', async () => {
    const result = await get(ownerToken, `/api/members/${memberId}`);
    expect(result.status).toBe(200);
    expect(result.body.data.relations.father).toBeNull();
    expect(JSON.stringify(result.body)).not.toContain('Outside relation');
  });

  test('nonmember list/settings/member override/consent/deep-link return 403', async () => {
    expect((await get(strangerToken, `/api/birthdays?familyId=${familyId}`)).status).toBe(403);
    expect((await get(strangerToken, `/api/reminders/settings?familyId=${familyId}`)).status).toBe(403);
    expect((await put(strangerToken, '/api/reminders/settings', { familyId, enabled: true, offsets: [0] })).status).toBe(403);
    expect((await put(strangerToken, `/api/reminders/members/${memberId}`, { enabled: true, offsets: [0] })).status).toBe(403);
    expect((await post(strangerToken, '/api/reminders/consents', { memberId, offsetDays: 0, clientRequestId: 'cross-family-request' })).status).toBe(403);
    expect((await get(strangerToken, `/api/members/${memberId}?familyId=${otherFamilyId}`)).status).toBe(403);
  });

  test('cross-family tree root returns generic 403 and relationship chains cannot leak', async () => {
    const privateChild = (await post(strangerToken, '/api/members', {
      familyId: otherFamilyId, name: 'Private child', fatherId: outsiderId,
    })).body.data.id;
    const response = await get(ownerToken, `/api/members/tree?familyId=${familyId}&rootId=${outsiderId}`);
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ code: 403, message: '无权访问该成员', data: null });
    expect(JSON.stringify(response.body)).not.toMatch(/Outside relation|Private child/);
    const legitimate = await get(strangerToken, `/api/members/tree?familyId=${otherFamilyId}&rootId=${outsiderId}`);
    expect(legitimate.status).toBe(200);
    expect(legitimate.body.data.name).toBe('Outside relation');
    expect(legitimate.body.data.children.map((child) => child.id)).toContain(privateChild);
    // A corrupted cross-family relation cannot expose a node in the legitimate tree.
    db.prepare('UPDATE members SET father_id = ? WHERE id = ?').run(memberId, privateChild);
    const isolated = await get(strangerToken, `/api/members/tree?familyId=${otherFamilyId}&rootId=${privateChild}`);
    expect(isolated.body.data.children).toEqual([]);
  });

  test('write authorization derives member family and rejects cross-family writes', async () => {
    const update = await put(ownerToken, `/api/members/${otherMemberId}`, { familyId, name: 'stolen' });
    expect(update.status).toBe(403);
    const deletion = await request(app).delete(`/api/members/${otherMemberId}?familyId=${familyId}`).set('Authorization', `Bearer ${ownerToken}`);
    expect(deletion.status).toBe(403);
    expect((await get(strangerToken, `/api/members/${otherMemberId}`)).body.data.name).toBe('Private member');
  });
});

describe('birthday and consent HTTP APIs', () => {
  test('authenticated list uses server membership and returns only birthday fields', async () => {
    const result = await get(ownerToken, `/api/birthdays?familyId=${familyId}`);
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ windowDays: 30, timeZone: 'Asia/Shanghai' });
    expect(result.body.data.members[0]).toMatchObject({ memberId, name: 'Owner member', birthDate: '1990-01-15', isDeceased: false });
    expect(JSON.stringify(result.body)).not.toMatch(/private-phone|openid|appsecret/i);
  });

  test('PUT settings, one consent per node, repeat idempotent, capability no secrets', async () => {
    const settings = await put(ownerToken, '/api/reminders/settings', { familyId, enabled: true, offsets: [7, 1, 0] });
    expect(settings.status).toBe(200);
    expect(settings.body.data).toMatchObject({ enabled: true, offsets: [0, 1, 7] });
    const first = await post(ownerToken, '/api/reminders/consents', { memberId, offsetDays: 7, clientRequestId: 'http-request-001' });
    expect(first.status).toBe(201);
    expect(first.body.message).not.toContain('送达成功');
    const repeat = await post(ownerToken, '/api/reminders/consents', { memberId, offsetDays: 7, clientRequestId: 'http-request-001' });
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.grantId).toBe(first.body.data.grantId);
    const flags = await get(ownerToken, '/api/reminders/capability');
    expect(flags.body.data).toEqual({ templateConfigured: true, appConfigured: false, pushEnabled: true });
    expect(Object.keys(flags.body.data)).toHaveLength(3);
    expect(db.prepare('SELECT COUNT(*) n FROM subscription_grants').get().n).toBe(1);
  });

  test('unauthenticated birthday, settings and consent endpoints return 401', async () => {
    expect((await request(app).get(`/api/birthdays?familyId=${familyId}`)).status).toBe(401);
    expect((await request(app).get(`/api/reminders/settings?familyId=${familyId}`)).status).toBe(401);
    expect((await request(app).post('/api/reminders/consents').send({})).status).toBe(401);
  });

  test('invalid offsets and deceased member cannot be authorized', async () => {
    expect((await put(ownerToken, '/api/reminders/settings', { familyId, enabled: true, offsets: [1, 1] })).status).toBe(400);
    const deceased = (await post(ownerToken, '/api/members', { familyId, name: 'Deceased', birthDate: '1950-01-16', deathDate: '2020-01-01' })).body.data.id;
    expect((await post(ownerToken, '/api/reminders/consents', { memberId: deceased, offsetDays: 7, clientRequestId: 'dead-request-001' })).status).toBe(409);
    expect(service.authorizedMember(db, 1, deceased).member.death_date).toBe('2020-01-01');
  });
});
