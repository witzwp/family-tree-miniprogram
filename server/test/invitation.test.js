process.env.DATABASE_PATH = require('path').join(
  require('os').tmpdir(), `family-tree-invitation-test-${process.pid}.db`
);
process.env.DEV_AUTH = '1';
process.env.INVITATION_SECRET = 'test-only-invitation-signing-key-not-production';
delete process.env.WX_APPSECRET;
delete process.env.WX_APPID;

const fs = require('fs');
const request = require('supertest');
const app = require('../src/app');
const db = require('../src/db/connection');
const config = require('../src/config');
const { createInvitation, verifyInvitation } = require('../src/services/invitationService');
const familyInvitationService = require('../src/services/familyInvitationService');
const posterService = require('../src/services/posterService');

const FIXED_NOW = new Date('2027-01-02T00:00:00Z');

async function login(code) {
  const result = await request(app).post('/api/auth/login').send({ code });
  return result.body.data.token;
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

async function createFamily(token, name) {
  const result = await request(app).post('/api/families').set(auth(token)).send({ name });
  return result.body.data.id;
}

function signedScene(familyId, inviterId) {
  return familyInvitationService.createInvitationRecord(familyId, inviterId);
}

afterAll(() => {
  db.close();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
});

describe('邀请签名与有效期', () => {
  const secret = config.invitationSecret;

  test('绑定 familyId、邀请人和有效期；独立修改 familyId 验证失败', () => {
    const token = createInvitation({ familyId: 7, userId: 3, secret, now: FIXED_NOW });
    expect(verifyInvitation(token, secret, FIXED_NOW)).toMatchObject({
      familyId: 7, inviterId: 3, expiresAt: 1798848000 + 604800,
    });
    const [payload, signature] = token.split('.');
    const tampered = JSON.parse(Buffer.from(payload, 'base64url').toString());
    tampered.fid = 8;
    const changedPayload = Buffer.from(JSON.stringify(tampered)).toString('base64url');
    expect(() => verifyInvitation(`${changedPayload}.${signature}`, secret, FIXED_NOW))
      .toThrow(expect.objectContaining({ status: 403, code: 'INVITATION_INVALID' }));
  });

  test('伪造签名、错误密钥、额外字段和超长有效期被拒绝', () => {
    const token = createInvitation({ familyId: 7, userId: 3, secret, now: FIXED_NOW });
    const [payload] = token.split('.');
    expect(() => verifyInvitation(`${payload}.${'0'.repeat(64)}`, secret, FIXED_NOW)).toThrow('邀请签名无效');
    expect(() => verifyInvitation(token, 'another-test-only-signing-key-1234567890', FIXED_NOW)).toThrow('邀请签名无效');
    const value = JSON.parse(Buffer.from(payload, 'base64url').toString());
    value.exp += 1;
    const reencoded = Buffer.from(JSON.stringify(value)).toString('base64url');
    expect(() => verifyInvitation(`${reencoded}.${token.split('.')[1]}`, secret, FIXED_NOW)).toThrow();
    const overlong = createInvitation({ familyId: 7, userId: 3, secret, now: FIXED_NOW, ttlSeconds: 604800 });
    const overlongPayload = JSON.parse(Buffer.from(overlong.split('.')[0], 'base64url').toString());
    overlongPayload.exp = overlongPayload.iat + 604801;
    const crypto = require('crypto');
    const encoded = Buffer.from(JSON.stringify(overlongPayload)).toString('base64url');
    const forgedLong = crypto.createHmac('sha256', secret).update(encoded).digest('hex');
    expect(() => verifyInvitation(`${encoded}.${forgedLong}`, secret, FIXED_NOW)).toThrow('邀请有效期无效');
  });

  test('到期时立即拒绝，过期邀请返回明确 410', () => {
    const token = createInvitation({ familyId: 7, userId: 3, secret, now: FIXED_NOW });
    const expiresAt = verifyInvitation(token, secret, FIXED_NOW).expiresAt;
    expect(() => verifyInvitation(token, secret, new Date((expiresAt - 1) * 1000))).not.toThrow();
    expect(() => verifyInvitation(token, secret, new Date(expiresAt * 1000)))
      .toThrow(expect.objectContaining({ status: 410, code: 'INVITATION_EXPIRED' }));
  });

  test('无签名配置时拒绝生成，不能产生伪邀请', () => {
    expect(() => createInvitation({ familyId: 1, userId: 1, secret: '', now: FIXED_NOW }))
      .toThrow(expect.objectContaining({ status: 503, code: 'INVITATION_UNAVAILABLE' }));
  });
});

describe('海报接口与邀请权限', () => {
  let owner;
  let ownerId;
  let stranger;
  let familyId;
  let otherFamilyId;

  beforeAll(async () => {
    owner = await login('dev-invite-owner');
    ownerId = db.prepare("SELECT id FROM users WHERE openid = 'dev-invite-owner'").get().id;
    stranger = await login('dev-invite-stranger');
    familyId = await createFamily(owner, '张氏家族');
    otherFamilyId = await createFamily(owner, '另一个家族');
    await request(app).post('/api/members').set(auth(owner)).send({
      familyId, name: '隐私成员', birthDate: '1950-01-01', phone: '13800000000', wechatId: 'private-wechat',
    });
  });

  test('未认证访问海报或邀请接口均拒绝，打开海报不授予成员身份', async () => {
    expect((await request(app).post(`/api/families/${familyId}/poster`)).status).toBe(401);
    expect((await request(app).get('/api/families/invitations/not-a-real-scene-not-a-real-scene')).status).toBe(401);
    expect((await request(app).post(`/api/families/${familyId}/join`)).status).toBe(401);
    expect(isMember(stranger, familyId)).toBe(false);
  });

  test('无 QR 配置时海报安全失败，有预览元数据但没有伪二维码或隐私', async () => {
    const result = await request(app).post(`/api/families/${familyId}/poster`).set(auth(owner));
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('QR_UNAVAILABLE');
    expect(result.body.data).toMatchObject({ available: false, familyName: '张氏家族' });
    expect(result.body.data.qrCodeDataUrl).toBeUndefined();
    assertRedacted(result.body);
  });

  test('非成员与已退出成员不能生成海报', async () => {
    expect((await request(app).post(`/api/families/${familyId}/poster`).set(auth(stranger))).status).toBe(403);
    await request(app).post(`/api/families/${familyId}/leave`).set(auth(owner));
    expect((await request(app).post(`/api/families/${familyId}/poster`).set(auth(owner))).status).toBe(403);
    db.prepare("INSERT INTO family_members (family_id, user_id, role) VALUES (?, ?, 'admin')").run(familyId, ownerId);
  });

  test('无签名配置时不调用微信、不留邀请、不生成海报', async () => {
    const original = config.invitationSecret;
    config.invitationSecret = '';
    const before = db.prepare('SELECT COUNT(*) AS count FROM family_invitations').get().count;
    const result = await request(app).post(`/api/families/${familyId}/poster`).set(auth(owner));
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('INVITATION_UNAVAILABLE');
    expect(result.body.data.qrCodeDataUrl).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS count FROM family_invitations').get().count).toBe(before);
    config.invitationSecret = original;
  });

  test('真实码成功路径只返回白名单海报字段，scene 限长且不包含家族数据', async () => {
    const original = { appId: config.wxAppId, secret: config.wxAppSecret };
    config.wxAppId = 'test-app-id';
    config.wxAppSecret = 'test-app-secret';
    const realCreate = posterService.createMiniProgramCode;
    let suppliedScene;
    posterService.createMiniProgramCode = async scene => {
      suppliedScene = scene;
      return Buffer.from('actual-wechat-image-response');
    };
    try {
      const result = await request(app).post(`/api/families/${familyId}/poster`).set(auth(owner));
      expect(result.status).toBe(200);
      expect(Object.keys(result.body.data).sort()).toEqual([
        'available', 'defaultAvatar', 'entryInstructions', 'expiresAt', 'familyName', 'invitationText', 'qrCodeDataUrl',
      ].sort());
      expect(result.body.data.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(suppliedScene).toMatch(/^[A-Za-z0-9_-]{32}$/);
      assertRedacted(result.body);
      db.prepare('DELETE FROM family_invitations WHERE public_id = ?').run(suppliedScene);
    } finally {
      posterService.createMiniProgramCode = realCreate;
      config.wxAppId = original.appId;
      config.wxAppSecret = original.secret;
    }
  });

  test('不能仅凭 familyId 加入；伪造、错家族、篡改的邀请均不授权', async () => {
    const scene = signedScene(familyId, ownerId);
    const noInvitation = await request(app).post(`/api/families/${familyId}/join`).set(auth(stranger));
    expect(noInvitation.status).toBe(400);
    expect(isMember(stranger, familyId)).toBe(false);

    const wrongFamily = await request(app).post(`/api/families/${otherFamilyId}/join`)
      .set(auth(stranger)).send({ invitation: scene.publicId });
    expect(wrongFamily.status).toBe(403);
    expect(isMember(stranger, otherFamilyId)).toBe(false);

    const tamperedFamily = await request(app).post(`/api/families/${familyId}/join`)
      .set(auth(stranger)).send({ invitation: scene.publicId, familyId: otherFamilyId });
    // Caller familyId is ignored; a valid scene still maps to its own family.
    expect(tamperedFamily.status).toBe(200);
    expect(isMember(stranger, otherFamilyId)).toBe(false);
    await request(app).post(`/api/families/${familyId}/leave`).set(auth(stranger));

    db.prepare('UPDATE family_invitations SET signature = ? WHERE public_id = ?').run('0'.repeat(64), scene.publicId);
    const tampered = await request(app).post(`/api/families/${familyId}/join`)
      .set(auth(stranger)).send({ invitation: scene.publicId });
    expect(tampered.status).toBe(403);
    expect(isMember(stranger, familyId)).toBe(false);
  });

  test('过期邀请不能预览或加入', async () => {
    const scene = signedScene(familyId, ownerId);
    const crypto = require('crypto');
    const pastExpiry = Math.floor(Date.now() / 1000) - 1;
    const signature = crypto.createHmac('sha256', config.invitationSecret)
      .update(`family-invite-v1\n${scene.publicId}\n${familyId}\n${ownerId}\n${pastExpiry}`)
      .digest('base64url');
    db.prepare('UPDATE family_invitations SET signature = ?, expires_at = ? WHERE public_id = ?')
      .run(signature, pastExpiry, scene.publicId);
    const preview = await request(app).get(`/api/families/invitations/${scene.publicId}`).set(auth(stranger));
    expect(preview.status).toBe(410);
    expect(preview.body.message).toContain('过期');
    const join = await request(app).post(`/api/families/invitations/${scene.publicId}/join`)
      .set(auth(stranger)).send({ familyId: otherFamilyId });
    expect(join.status).toBe(410);
    expect(isMember(stranger, familyId)).toBe(false);
    expect(isMember(stranger, otherFamilyId)).toBe(false);
  });

  test('非成员不能调用退出破坏邀请人或重复退出状态', async () => {
    const scene = signedScene(familyId, ownerId);
    const result = await request(app).post(`/api/families/${familyId}/leave`).set(auth(stranger));
    expect(result.status).toBe(403);
    expect(isMember(owner, familyId)).toBe(true);
    expect((await request(app).get(`/api/families/invitations/${scene.publicId}`).set(auth(stranger))).status).toBe(200);
  });

  test('邀请人已退出家族后邀请失效', async () => {
    const scene = signedScene(familyId, ownerId);
    await request(app).post(`/api/families/${familyId}/leave`).set(auth(owner));
    const join = await request(app).post(`/api/families/invitations/${scene.publicId}/join`).set(auth(stranger));
    expect(join.status).toBe(403);
    expect(join.body.message).toContain('邀请人已退出');
    expect(isMember(stranger, familyId)).toBe(false);
    db.prepare("INSERT INTO family_members (family_id, user_id, role) VALUES (?, ?, 'admin')").run(familyId, ownerId);
  });

  test('WeChat 客户端仅发送受限 scene，并拒绝 JSON 错误冒充图片', async () => {
    const calls = [];
    const accessResponse = new Response(JSON.stringify({ access_token: 'short-lived-test-token', expires_in: 7200 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
    const errorResponse = new Response(JSON.stringify({ errcode: 41030, errmsg: 'invalid page' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
    const fetchImpl = async (url, options) => {
      const redactedUrl = url.replace(config.wxAppSecret, '[REDACTED]');
      expect(redactedUrl).not.toContain('test-app-secret');
      calls.push({ url: redactedUrl, body: options && options.body });
      return calls.length === 1 ? accessResponse : errorResponse;
    };
    const original = { appId: config.wxAppId, secret: config.wxAppSecret };
    config.wxAppId = 'test-app-id';
    config.wxAppSecret = 'test-app-secret';
    try {
      await expect(posterService.createMiniProgramCode('a'.repeat(32), { fetchImpl }))
        .rejects.toMatchObject({ status: 502, code: 'QR_UNAVAILABLE' });
      const codeRequest = JSON.parse(calls[1].body);
      expect(codeRequest).toMatchObject({
        scene: 'a'.repeat(32), page: 'pages/family/poster', width: 430, env_version: 'release',
      });
      expect(JSON.stringify(codeRequest)).not.toContain('familyId');
      expect(calls[0].url).not.toContain('test-app-secret');
      expect(calls[0].url).toContain('secret=[REDACTED]');
      expect(calls[1].url).toContain('access_token=short-lived-test-token');
      expect(JSON.parse(calls[1].body)).not.toHaveProperty('access_token');
      await expect(posterService.createMiniProgramCode('a'.repeat(33), { fetchImpl }))
        .rejects.toThrow('邀请入口参数');
    } finally {
      config.wxAppId = original.appId;
      config.wxAppSecret = original.secret;
    }
  });

  test('预览脱敏；明确确认后加入，重复加入不重复建记录', async () => {
    const scene = signedScene(familyId, ownerId);
    const preview = await request(app).get(`/api/families/invitations/${scene.publicId}`).set(auth(stranger));
    expect(preview.status).toBe(200);
    expect(Object.keys(preview.body.data).sort()).toEqual(['alreadyMember', 'expiresAt', 'familyName']);
    expect(preview.body.data.alreadyMember).toBe(false);
    expect(isMember(stranger, familyId)).toBe(false);
    assertRedacted(preview.body);

    const join = await request(app).post(`/api/families/invitations/${scene.publicId}/join`)
      .set(auth(stranger)).send({ familyId: otherFamilyId });
    expect(join.status).toBe(200);
    expect(join.body.data).toMatchObject({ code: 'JOINED', familyId });
    expect(isMember(stranger, familyId)).toBe(true);
    expect(isMember(stranger, otherFamilyId)).toBe(false);
    const repeat = await request(app).post(`/api/families/invitations/${scene.publicId}/join`).set(auth(stranger));
    expect(repeat.body.data.code).toBe('ALREADY_MEMBER');
    expect(db.prepare('SELECT COUNT(*) AS count FROM family_members WHERE family_id = ? AND user_id = ?')
      .get(familyId, db.prepare("SELECT id FROM users WHERE openid = 'dev-invite-stranger'").get().id).count).toBe(1);
  });
});

function isMember(token, familyId) {
  const row = db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(token);
  return Boolean(db.prepare('SELECT 1 FROM family_members WHERE user_id = ? AND family_id = ?').get(row.user_id, familyId));
}

function assertRedacted(body) {
  const text = JSON.stringify(body);
  for (const forbidden of ['隐私成员', '1950-01-01', '13800000000', 'private-wechat', 'memberCount',
    'birthDate', 'birth_date', 'phone', 'wechatId', 'wechat_id', 'roster', 'members', 'inviterId']) {
    expect(text).not.toContain(forbidden);
  }
}
