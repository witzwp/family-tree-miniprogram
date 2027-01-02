'use strict';

process.env.WX_BIRTHDAY_TEMPLATE_ID = 'test-template';
process.env.BIRTHDAY_REMINDERS_ENABLED = 'true';
process.env.WX_APPID = 'test-appid';
process.env.WX_APPSECRET = 'test-secret';

const { memoryDb, setup } = require('./helpers');
const reminders = require('../src/services/reminderService');
const job = require('../src/jobs/birthdayReminderJob');
const { WechatPushService } = require('../src/services/wechatPushService');

const config = { wxAppId: 'test-appid', wxAppSecret: 'test-secret', wxBirthdayTemplateId: 'test-template', birthdayRemindersEnabled: true, birthdayReminderSendTime: '09:00' };
let db;
let ids;
beforeEach(() => { db = memoryDb(); ids = setup(db); });
afterEach(() => db.close());

function settings(offsets, now = new Date('2027-01-07T00:00:00Z')) {
  reminders.saveSettings(ids.userId, ids.familyId, { enabled: true, offsets }, db, now, config);
}
function consent(offset, requestId, occurrenceDate, now = new Date('2027-01-07T00:00:00Z')) {
  return reminders.recordConsent(ids.userId, { memberId: ids.memberId, offsetDays: offset, clientRequestId: requestId, occurrenceDate }, db, now);
}

test('annual consent after an existing pending row binds that year and never a later year', () => {
  settings([0], new Date('2027-01-10T00:00:00Z'));
  job.planOccurrences(new Date('2027-01-10T00:00:00Z'), db, config);
  const pending = db.prepare("SELECT * FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 0").get();
  expect(pending).toMatchObject({ status: 'pending_consent', grant_id: null });
  const accepted = consent(0, 'consent-after-pending', undefined, new Date('2027-01-10T00:00:00Z'));
  expect(accepted.status).toBe(201);
  const attached = db.prepare("SELECT * FROM birthday_reminders WHERE occurrence_date = '2027-01-15' AND offset_days = 0").get();
  expect(attached).toMatchObject({ id: pending.id, status: 'scheduled', grant_id: accepted.data.grantId });
  expect(db.prepare('SELECT occurrence_date FROM subscription_grants WHERE id = ?').get(accepted.data.grantId).occurrence_date).toBe('2027-01-15');
  expect(consent(0, 'consent-after-pending', undefined, new Date('2027-01-10T00:00:00Z')).status).toBe(200);
  job.planOccurrences(new Date('2028-01-10T00:00:00Z'), db, config);
  const next = db.prepare("SELECT * FROM birthday_reminders WHERE occurrence_date = '2028-01-15' AND offset_days = 0").get();
  expect(next).toMatchObject({ status: 'pending_consent', grant_id: null });
  expect(job.claimDue(new Date('2028-01-15T02:00:00Z'), db, config)).toHaveLength(0);
  expect(db.prepare('SELECT COUNT(*) n FROM subscription_grants').get().n).toBe(1);
});

test('runOnce persists missing template without send and retries once after recovery', async () => {
  settings([0]); consent(0, 'template-missing-run-once');
  const now = new Date('2027-01-15T02:00:00Z');
  const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'recovered', httpStatus: 200 }));
  const missing = await job.runOnce(now, { sendBirthdayReminder: send }, { db, config: { ...config, wxBirthdayTemplateId: '' } });
  expect(send).not.toHaveBeenCalled();
  expect(db.prepare('SELECT status,last_error_code FROM birthday_reminders').get()).toEqual({ status: 'failed_retryable', last_error_code: 'missing_template' });
  const recovered = await job.runOnce(new Date(now.getTime() + 15 * 60 * 1000), { sendBirthdayReminder: send }, { db, config });
  expect(recovered).toMatchObject({ claimed: 1, sent: 1 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.prepare("SELECT status FROM birthday_reminders WHERE occurrence_date = '2027-01-15'").get().status).toBe('sent');
  expect(missing.claimed).toBe(0);
});

test.each(['wxAppId', 'wxAppSecret'])('safe missing %s makes no request and succeeds exactly once after recovery', async (field) => {
  settings([0]); consent(0, `recovery-${field}`);
  const fetch = jest.fn(async () => { throw new Error('network forbidden in this test'); });
  const now = new Date('2027-01-15T02:00:00Z');
  const gateway = new WechatPushService({ config: { ...config, [field]: '' }, fetch });
  await job.runOnce(now, gateway, { db, config: { ...config, [field]: '' } });
  expect(fetch).not.toHaveBeenCalled();
  expect(db.prepare('SELECT status,last_error_code FROM birthday_reminders').get()).toEqual({
    status: 'failed_retryable', last_error_code: field === 'wxAppId' ? 'missing_appid' : 'missing_appsecret',
  });
  const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'one-recovery', httpStatus: 200 }));
  const second = await job.runOnce(new Date(now.getTime() + 15 * 60 * 1000), { sendBirthdayReminder: send }, { db, config });
  expect(second).toMatchObject({ claimed: 1, sent: 1 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(fetch).not.toHaveBeenCalled();
});

test('pre-network failure is not retried inside 15 minutes but recovers on the next scheduled run', async () => {
  settings([0]); consent(0, 'bounded-config-retry');
  const now = new Date('2027-01-15T02:00:00Z');
  await job.runOnce(now, { sendBirthdayReminder: async () => ({ status: 'failed_retryable', code: 'missing_appid' }) }, { db, config });
  const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'later', httpStatus: 200 }));
  await job.runOnce(new Date('2027-01-15T02:05:00Z'), { sendBirthdayReminder: send }, { db, config });
  expect(send).not.toHaveBeenCalled();
  await job.runOnce(new Date('2027-01-15T02:15:00Z'), { sendBirthdayReminder: send }, { db, config });
  expect(send).toHaveBeenCalledTimes(1);
});

test.each([
  { offset: 7, nowText: '2027-01-08T02:00:00Z', expectedSends: 1, reason: null },
  { offset: 7, nowText: '2027-01-09T02:00:00Z', expectedSends: 0, reason: 'reminder_day_passed' },
  { offset: 1, nowText: '2027-01-14T02:00:00Z', expectedSends: 1, reason: null },
  { offset: 1, nowText: '2027-01-15T02:00:00Z', expectedSends: 0, reason: 'reminder_day_passed' },
  { offset: 0, nowText: '2027-01-15T02:00:00Z', expectedSends: 1, reason: null },
  { offset: 0, nowText: '2027-01-16T02:00:00Z', expectedSends: 0, reason: 'reminder_day_passed' },
])('offset $offset at $nowText sends=$expectedSends and skip reason=$reason', async ({ offset, expectedSends, nowText, reason }) => {
  const before = new Date('2027-01-07T00:00:00Z');
  settings([offset], before); consent(offset, `day-${offset}-${nowText.replace(/\D/g, '')}`, undefined, before);
  const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'on-time', httpStatus: 200 }));
  await job.runOnce(new Date(nowText), { sendBirthdayReminder: send }, { db, config });
  expect(send).toHaveBeenCalledTimes(expectedSends);
  const row = db.prepare('SELECT status,last_error_code FROM birthday_reminders').get();
  expect(row.last_error_code).toBe(reason);
  expect(row.status).toBe(expectedSends ? 'sent' : 'skipped_ineligible');
});

test('Shanghai date boundaries and next-year identity prevent early, late and unconsented sends', async () => {
  settings([0]); consent(0, 'timezone-day-edge', undefined, new Date('2027-01-07T00:00:00Z'));
  const send = jest.fn(async () => ({ status: 'succeeded', wxErrcode: 0, wxMsgid: 'same-day', httpStatus: 200 }));
  await job.runOnce(new Date('2027-01-15T00:59:59Z'), { sendBirthdayReminder: send }, { db, config });
  expect(send).not.toHaveBeenCalled(); // 08:59:59 Shanghai
  await job.runOnce(new Date('2027-01-15T01:00:00Z'), { sendBirthdayReminder: send }, { db, config });
  expect(send).toHaveBeenCalledTimes(1);
  job.planOccurrences(new Date('2028-01-10T00:00:00Z'), db, config);
  const next = db.prepare("SELECT status,grant_id FROM birthday_reminders WHERE occurrence_date = '2028-01-15' AND offset_days = 0").get();
  expect(next).toEqual({ status: 'pending_consent', grant_id: null });
  expect(job.claimDue(new Date('2028-01-15T02:00:00Z'), db, config)).toHaveLength(0);
});
