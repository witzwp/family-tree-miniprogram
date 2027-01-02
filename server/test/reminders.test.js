'use strict';

process.env.WX_BIRTHDAY_TEMPLATE_ID = 'test-template';
process.env.BIRTHDAY_REMINDERS_ENABLED = 'true';
process.env.WX_APPID = 'test-appid';
process.env.WX_APPSECRET = 'test-secret';

const { memoryDb, setup, addUser, addFamily, addMember } = require('./helpers');
const service = require('../src/services/reminderService');
const birthdays = require('../src/services/birthdayService');
const job = require('../src/jobs/birthdayReminderJob');
const calendar = require('../src/services/birthdayCalendar');
const { WechatPushService } = require('../src/services/wechatPushService');

let db;
let ids;
const runtimeConfig = {
  wxAppId: 'test-appid', wxAppSecret: 'test-secret', wxBirthdayTemplateId: 'test-template',
  birthdayRemindersEnabled: true, birthdayReminderSendTime: '09:00',
};
const jan10 = new Date('2027-01-10T00:00:00Z');

beforeEach(() => {
  db = memoryDb();
  ids = setup(db);
});
afterEach(() => db.close());

function enable(offsets = [7, 1, 0]) {
  return service.saveSettings(ids.userId, ids.familyId, { enabled: true, offsets }, db);
}

function consent(offsetDays, requestId = `request-${offsetDays}-abcdefgh`) {
  const reminderDay = calendar.reminderDate('2027-01-15', offsetDays);
  const now = new Date(`${reminderDay}T00:00:00Z`);
  return service.recordConsent(ids.userId, { memberId: ids.memberId, offsetDays, clientRequestId: requestId }, db, now);
}

describe('settings inheritance and validation', () => {
  test('defaults disabled with offsets [7,1,0]; NULL inherits, explicit false/empty disables', () => {
    expect(service.getSettings(ids.userId, ids.familyId, db)).toMatchObject({ enabled: false, offsets: [7, 1, 0] });
    enable();
    expect(service.effectiveMemberSettings(ids.userId, { id: ids.memberId, family_id: ids.familyId }, db))
      .toMatchObject({ enabled: true, offsets: [0, 1, 7] });
    expect(service.saveMemberSettings(ids.userId, ids.memberId, { enabled: null, offsets: null }, db))
      .toMatchObject({ enabled: true, offsets: [0, 1, 7] });
    expect(service.saveMemberSettings(ids.userId, ids.memberId, { enabled: true, offsets: [] }, db))
      .toMatchObject({ enabled: false, offsets: [] });
    expect(service.saveMemberSettings(ids.userId, ids.memberId, { enabled: false, offsets: null }, db).enabled).toBe(false);
  });

  test.each([[[1, 1]], [[-1]], [[31]], [[1.5]], [['1']], [null], ['7,1,0']])('rejects invalid offsets %p', (offsets) => {
    expect(enable(offsets).invalid).toBe(true);
  });

  test('cross-family settings and member overrides are rejected', () => {
    const stranger = addUser(db, 'other-user');
    const otherFamily = addFamily(db, 'Other');
    expect(service.getSettings(stranger, ids.familyId, db)).toBeNull();
    expect(service.saveSettings(stranger, ids.familyId, { enabled: true, offsets: [0] }, db)).toBeNull();
    const otherMember = addMember(db, otherFamily);
    expect(service.saveMemberSettings(ids.userId, otherMember, { enabled: true, offsets: [0] }, db).forbidden).toBe(true);
  });
});

describe('birthday list and one-time consent', () => {
  test('30-day window includes today, excludes invalid/missing dates, marks deceased ineligible', () => {
    addMember(db, ids.familyId, 'Today', '1990-01-10');
    addMember(db, ids.familyId, 'Edge', '1990-02-09');
    addMember(db, ids.familyId, 'Outside', '1990-02-10');
    addMember(db, ids.familyId, 'Invalid', '2023-02-29');
    addMember(db, ids.familyId, 'Missing', null);
    const deceased = addMember(db, ids.familyId, 'Deceased', '1990-01-11', '2020-01-01');
    const result = birthdays.listBirthdays(ids.userId, ids.familyId, jan10, db);
    expect(result.map((item) => item.name)).toEqual(['Today', 'Deceased', 'Member', 'Edge']);
    expect(result[0].countdownDays).toBe(0);
    expect(result.find((item) => item.memberId === deceased)).toMatchObject({ isDeceased: true, effectiveOffsets: [], enabled: false });
    expect(service.recordConsent(ids.userId, { memberId: deceased, offsetDays: 0, clientRequestId: 'deceased-request' }, db).status).toBe(409);
    expect(db.prepare('SELECT COUNT(*) n FROM birthday_reminders').get().n).toBe(0);
  });

  test('sorts next occurrence then member id and includes leap explanation', () => {
    const first = addMember(db, ids.familyId, 'Leap', '2000-02-29');
    const list = birthdays.listBirthdays(ids.userId, ids.familyId, new Date('2027-02-10T00:00:00Z'), db);
    expect(list.map((item) => item.memberId)).toEqual([first]);
    expect(list[0]).toMatchObject({ occurrenceDate: '2027-02-28', observedOnFebruary28: true });
    expect(list[0].nonLeapExplanation).toContain('2 月 28 日');
  });

  test('idempotent clientRequestId creates one grant and no duplicate annual node', () => {
    enable();
    const first = consent(7);
    const repeat = consent(7);
    expect(first.status).toBe(201);
    expect(repeat).toMatchObject({ status: 200, data: { idempotent: true, grantId: first.data.grantId } });
    expect(db.prepare('SELECT COUNT(*) n FROM subscription_grants').get().n).toBe(1);
    expect(db.prepare('SELECT COUNT(*) n FROM birthday_reminders').get().n).toBe(1);
    expect(first.data.consentStatus).toBe('subscribed-awaiting-schedule');
    expect(first.data.deliverySucceeded).toBeUndefined();
  });

  test('clientRequestId cannot be reused for a different node', () => {
    enable();
    consent(7, 'same-request-id');
    expect(consent(1, 'same-request-id').status).toBe(409);
  });

  test('member override can enable defaults without a global settings row', () => {
    expect(service.saveMemberSettings(ids.userId, ids.memberId, { enabled: true, offsets: null }, db))
      .toMatchObject({ enabled: true, offsets: [7, 1, 0] });
    consent(7);
    const due = new Date('2027-01-08T02:00:00Z');
    expect(job.claimDue(due, db, runtimeConfig)).toHaveLength(1);
  });

  test('annual consent targets the requested next occurrence and never reuses consumed grant', () => {
    enable(); consent(7);
    const next = new Date('2028-01-10T00:00:00Z');
    const result = service.recordConsent(ids.userId, {
      memberId: ids.memberId, offsetDays: 0, clientRequestId: 'annual-renewal-001', occurrenceDate: '2028-01-15',
    }, db, next);
    expect(result.data.occurrenceDate).toBe('2028-01-15');
    expect(db.prepare("SELECT grant_id FROM birthday_reminders WHERE occurrence_date = '2028-01-15' AND offset_days = 0").get().grant_id)
      .toBe(result.data.grantId);
    expect(db.prepare("SELECT COUNT(*) n FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get().n).toBe(1);
    expect(service.recordConsent(ids.userId, {
      memberId: ids.memberId, offsetDays: 7, clientRequestId: 'annual-invalid-001', occurrenceDate: '2028-01-16',
    }, db, next).status).toBe(409);
  });

  test('capability returns flags only', () => {
    expect(service.capability()).toEqual({ templateConfigured: true, appConfigured: true, pushEnabled: true });
    expect(JSON.stringify(service.capability())).not.toContain('secret');
  });
});

describe('durable planning, eligibility and failure states', () => {
  test('same annual node is reused and next year is distinct', () => {
    enable();
    consent(7);
    job.planOccurrences(jan10, db, runtimeConfig);
    job.planOccurrences(jan10, db, runtimeConfig);
    expect(db.prepare('SELECT COUNT(*) n FROM birthday_reminders WHERE offset_days = 7').get().n).toBe(2);
    const next = new Date('2028-01-10T00:00:00Z');
    service.recordConsent(ids.userId, { memberId: ids.memberId, offsetDays: 7, clientRequestId: 'next-year-request' }, db, next);
    job.planOccurrences(next, db, runtimeConfig);
    expect(db.prepare("SELECT COUNT(*) n FROM birthday_reminders WHERE offset_days = 7 AND occurrence_date LIKE '2027-%'").get().n).toBe(1);
    expect(db.prepare("SELECT COUNT(*) n FROM birthday_reminders WHERE offset_days = 7 AND occurrence_date LIKE '2028-%'").get().n).toBe(1);
  });

  test.each([
    ['death date added', "UPDATE members SET death_date = '2026-01-01' WHERE id = ?", 'skipped_ineligible'],
    ['birth date cleared', 'UPDATE members SET birth_date = NULL WHERE id = ?', 'skipped_ineligible'],
    ['left family', 'DELETE FROM family_members WHERE user_id = ?', 'cancelled'],
  ])('cancels/skips pending occurrence after %s', (_, sql, expected) => {
    enable(); consent(7);
    if (sql.includes('members')) db.prepare(sql).run(ids.memberId); else db.prepare(sql).run(ids.userId);
    job.planOccurrences(jan10, db, runtimeConfig);
    expect(db.prepare('SELECT status FROM birthday_reminders').get().status).toBe(expected);
  });

  test('disabling settings cancels future pending node', () => {
    enable(); consent(7);
    service.saveSettings(ids.userId, ids.familyId, { enabled: false, offsets: [7] }, db);
    expect(db.prepare('SELECT status FROM birthday_reminders').get().status).toBe('cancelled');
  });

  test('one-shot run sends only to authenticated user openid and consumes one grant on explicit success', async () => {
    enable(); consent(7);
    const now = new Date('2027-01-08T02:00:00Z'); // local Jan 8, Jan 15 birthday offset 7, after 09:00
    const send = jest.fn().mockResolvedValue({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'wx-msg-1', httpStatus: 200 });
    const summary = await job.runOnce(now, { sendBirthdayReminder: send }, { db, config: runtimeConfig, ownerId: 'one' });
    expect(summary).toMatchObject({ claimed: 1, sent: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].openid).toBe('test-openid');
    expect(db.prepare("SELECT status FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get().status).toBe('sent');
    expect(db.prepare("SELECT status FROM subscription_grants WHERE offset_days = 7").get().status).toBe('consumed');
    expect(db.prepare('SELECT COUNT(*) n FROM push_attempts').get().n).toBe(1);
    await job.runOnce(now, { sendBirthdayReminder: send }, { db, config: runtimeConfig, ownerId: 'restart' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('concurrent runOnce invocations have only one lease and one claim', async () => {
    enable(); consent(7);
    const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'one', httpStatus: 200 }));
    const now = new Date('2027-01-08T02:00:00Z');
    const results = await Promise.all([
      job.runOnce(now, { sendBirthdayReminder: send }, { db, config: runtimeConfig, ownerId: 'a' }),
      job.runOnce(now, { sendBirthdayReminder: send }, { db, config: runtimeConfig, ownerId: 'b' }),
    ]);
    expect(results.filter((result) => result.leased)).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test.each([
    [{ status: 'failed_retryable', code: 'missing_appid' }, 'failed_retryable'],
    [{ status: 'failed_retryable', code: 'missing_appsecret' }, 'failed_retryable'],
    [{ status: 'failed_retryable', code: 'missing_template' }, 'failed_retryable'],
    [{ status: 'failed_retryable', code: 'push_disabled' }, 'failed_retryable'],
    [{ status: 'failed_retryable', code: 'token_error', httpStatus: 200 }, 'failed_retryable'],
    [{ status: 'failed_permanent', code: 'wechat_errcode', wxErrcode: 40037 }, 'failed_permanent'],
  ])('persists configured gateway failure %p without consuming grant', async (result, expected) => {
    enable(); consent(7);
    const now = new Date('2027-01-08T02:00:00Z');
    await job.runOnce(now, { sendBirthdayReminder: async () => result }, { db, config: runtimeConfig });
    expect(db.prepare('SELECT status, last_error_code FROM birthday_reminders').get()).toMatchObject({ status: expected, last_error_code: result.code });
    expect(db.prepare('SELECT status FROM subscription_grants').get().status).toBe('accepted');
  });

  test('terminal sent/unknown audit is not reverted to pending by later planning', async () => {
    enable(); consent(7);
    const now = new Date('2027-01-08T02:00:00Z');
    await job.runOnce(now, { sendBirthdayReminder: async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'sent-id', httpStatus: 200 }) }, { db, config: runtimeConfig });
    job.planOccurrences(now, db, runtimeConfig);
    job.planOccurrences(now, db, runtimeConfig);
    expect(db.prepare("SELECT status, grant_id FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get())
      .toMatchObject({ status: 'sent', grant_id: 1 });
    expect(service.nodeViews(ids.userId, { id: ids.memberId, family_id: ids.familyId }, [7], '2027-01-15', db)[0].latestDeliveryStatus).toBe('exhausted');
  });

  test('disabled and re-enabled settings cancel then reuse the same annual identity without duplicate grant', () => {
    enable(); consent(7);
    const id = db.prepare('SELECT id FROM birthday_reminders').get().id;
    service.saveSettings(ids.userId, ids.familyId, { enabled: false, offsets: [7] }, db, new Date('2027-01-08T00:00:00Z'), runtimeConfig);
    expect(db.prepare('SELECT status, grant_id FROM birthday_reminders').get()).toMatchObject({ status: 'cancelled', grant_id: 1 });
    service.saveSettings(ids.userId, ids.familyId, { enabled: true, offsets: [7] }, db, new Date('2027-01-08T00:00:00Z'), runtimeConfig);
    job.planOccurrences(new Date('2027-01-08T00:00:00Z'), db, runtimeConfig);
    expect(db.prepare('SELECT id, status, grant_id FROM birthday_reminders').get()).toMatchObject({ id, status: 'scheduled', grant_id: 1 });
    expect(db.prepare("SELECT COUNT(*) n FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get().n).toBe(1);
  });

  test('real WeChat gateway missing config persists explicit error and makes no request', async () => {
    enable(); consent(7);
    const fetch = jest.fn();
    const gateway = new WechatPushService({ config: { ...runtimeConfig, wxBirthdayTemplateId: '' }, fetch });
    const now = new Date('2027-01-08T02:00:00Z');
    // Claim while the template still matches, then expose runtime config loss before send.
    job.planOccurrences(now, db, runtimeConfig);
    const claimed = job.claimDue(now, db, runtimeConfig);
    expect(claimed).toHaveLength(1);
    const result = await gateway.sendBirthdayReminder(claimed[0], { name: 'Member' });
    job.persistResult(claimed[0], result, now, db, { ...runtimeConfig, wxBirthdayTemplateId: '' });
    expect(result.code).toBe('missing_template');
    expect(fetch).not.toHaveBeenCalled();
    expect(db.prepare("SELECT last_error_code FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get().last_error_code).toBe('missing_template');
  });

  test('43101 invalidates consent and needs new authorization', async () => {
    enable(); consent(7);
    await job.runOnce(new Date('2027-01-08T02:00:00Z'), { sendBirthdayReminder: async () => ({
      status: 'failed_permanent', code: 'consent_invalid', wxErrcode: 43101, invalidateGrant: true,
    }) }, { db, config: runtimeConfig });
    expect(db.prepare('SELECT status FROM subscription_grants').get().status).toBe('invalidated');
  });

  test.each(['unknown', 'stale'])('%s result never automatically resends', async (kind) => {
    enable(); consent(7);
    const now = new Date('2027-01-08T02:00:00Z');
    if (kind === 'unknown') {
      await job.runOnce(now, { sendBirthdayReminder: async () => ({ status: 'unknown', code: 'send_timeout' }) }, { db, config: runtimeConfig });
    } else {
      job.planOccurrences(now, db, runtimeConfig);
      job.claimDue(now, db, runtimeConfig);
      db.prepare("UPDATE birthday_reminders SET updated_at = '2027-01-08T01:00:00.000Z'").run();
    }
    const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'should-not-send' }));
    await job.runOnce(new Date('2027-01-08T03:00:00Z'), { sendBirthdayReminder: send }, { db, config: runtimeConfig });
    expect(send).not.toHaveBeenCalled();
    expect(db.prepare("SELECT status FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7").get().status).toBe('unknown');
    expect(db.prepare("SELECT status FROM push_attempts WHERE reminder_id = (SELECT id FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 7)").get().status).toBe('unknown');
    expect(db.prepare("SELECT status FROM subscription_grants WHERE offset_days = 7").get().status).toBe('accepted');
  });
});

describe('WeChat gateway without real network', () => {
  const base = { ...runtimeConfig, birthdayRemindersEnabled: false };
  test.each([
    [{ ...base }, 'push_disabled'],
    [{ ...base, birthdayRemindersEnabled: true, wxAppId: '' }, 'missing_appid'],
    [{ ...base, birthdayRemindersEnabled: true, wxAppSecret: '' }, 'missing_appsecret'],
    [{ ...base, birthdayRemindersEnabled: true, wxBirthdayTemplateId: '' }, 'missing_template'],
  ])('missing config performs no external request', async (config, code) => {
    const fetch = jest.fn();
    const gateway = new WechatPushService({ config, fetch });
    expect(await gateway.sendBirthdayReminder({}, {})).toMatchObject({ code });
    expect(fetch).not.toHaveBeenCalled();
  });

  function response(body, status = 200) { return { status, json: async () => body }; }

  test('caches access token and payload excludes unnecessary privacy', async () => {
    const fetch = jest.fn()
      .mockResolvedValueOnce(response({ access_token: 'token-private', expires_in: 7200 }))
      .mockResolvedValueOnce(response({ errcode: 0, msgid: 123 }))
      .mockResolvedValueOnce(response({ errcode: 0, msgid: 124 }));
    const gateway = new WechatPushService({ config: runtimeConfig, fetch });
    const reminder = { openid: 'authorized-openid', member_id: 1, family_id: 2, occurrence_date: '2027-01-15', offset_days: 7 };
    const member = { name: 'Name', phone: 'private-phone', wechat_id: 'private-wechat', bio: 'private-bio' };
    expect(await gateway.sendBirthdayReminder(reminder, member)).toMatchObject({ status: 'succeeded', wxMsgid: '123' });
    expect(await gateway.sendBirthdayReminder(reminder, member)).toMatchObject({ status: 'succeeded' });
    expect(fetch).toHaveBeenCalledTimes(3);
    const body = JSON.parse(fetch.mock.calls[2][1].body);
    expect(body).toMatchObject({ touser: 'authorized-openid', page: 'pages/member/detail?id=1&familyId=2' });
    expect(Object.keys(body.data)).toEqual(['name1', 'date2', 'thing3']);
    expect(JSON.stringify(body)).not.toMatch(/private-phone|private-wechat|private-bio/);
  });

  test.each([
    ['token fetch errcode', [response({ errcode: 40013 })], 'failed_retryable', 'token_error'],
    ['token network failure', [Promise.reject(new Error('offline'))], 'failed_retryable', 'token_network'],
    ['token HTTP failure', [response({}, 503)], 'failed_retryable', 'token_http_error'],
    ['send HTTP retryable', [response({ access_token: 't', expires_in: 7200 }), response({}, 503)], 'failed_retryable', 'http_error'],
    ['send HTTP permanent', [response({ access_token: 't', expires_in: 7200 }), response({}, 400)], 'failed_permanent', 'http_error'],
    ['send errcode retryable', [response({ access_token: 't', expires_in: 7200 }), response({ errcode: 45009 })], 'failed_retryable', 'wechat_errcode'],
    ['send rejection', [response({ access_token: 't', expires_in: 7200 }), response({ errcode: 43101 })], 'failed_permanent', 'consent_invalid'],
    ['send disconnect unknown', [response({ access_token: 't', expires_in: 7200 }), Promise.reject(new Error('disconnect'))], 'unknown', 'send_network'],
  ])('%s has classified audit result', async (_, replies, status, code) => {
    const fetch = jest.fn();
    for (const reply of replies) fetch.mockImplementationOnce(() => Promise.resolve(reply).then((value) => { if (value instanceof Error) throw value; return value; }));
    const gateway = new WechatPushService({ config: runtimeConfig, fetch });
    expect(await gateway.sendBirthdayReminder({ openid: 'x', member_id: 1, family_id: 1 }, { name: 'n' }))
      .toMatchObject({ status, code });
  });

  test('send timeout after request is unknown, not retryable', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const fetch = jest.fn().mockResolvedValueOnce(response({ access_token: 't', expires_in: 7200 })).mockRejectedValueOnce(abort);
    const gateway = new WechatPushService({ config: runtimeConfig, fetch });
    expect(await gateway.sendBirthdayReminder({ openid: 'x', member_id: 1, family_id: 1 }, { name: 'n' }))
      .toMatchObject({ status: 'unknown', code: 'send_timeout' });
  });
});
