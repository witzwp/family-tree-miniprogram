'use strict';

const crypto = require('crypto');
const defaultDb = require('../db/connection');
const defaultConfig = require('../config');
const calendar = require('../services/birthdayCalendar');
const reminderService = require('../services/reminderService');
const { WechatPushService } = require('../services/wechatPushService');

const ELIGIBILITY_SQL = `EXISTS (SELECT 1 FROM family_members fm
  JOIN members m ON m.family_id = fm.family_id
  LEFT JOIN user_reminder_settings us ON us.user_id = fm.user_id AND us.family_id = fm.family_id
  LEFT JOIN member_reminder_settings ms ON ms.user_id = fm.user_id AND ms.family_id = fm.family_id AND ms.member_id = m.id
  WHERE fm.user_id = birthday_reminders.user_id AND fm.family_id = birthday_reminders.family_id AND m.id = birthday_reminders.member_id
    AND m.birth_date GLOB '????-??-??' AND (m.death_date IS NULL OR m.death_date = '')
    AND COALESCE(ms.enabled, us.enabled, 0) = 1
    AND EXISTS (SELECT 1 FROM json_each(COALESCE(ms.offsets_json, us.offsets_json, '[7,1,0]')) WHERE json_each.value = birthday_reminders.offset_days))`;

const LEASE_MS = 5 * 60 * 1000;
const STALE_SENDING_MS = 15 * 60 * 1000;

function acquireLease(db, name, owner, now) {
  const result = db.prepare(`INSERT INTO scheduler_leases(name, owner_id, acquired_at, expires_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET owner_id = excluded.owner_id,
    acquired_at = excluded.acquired_at, expires_at = excluded.expires_at
    WHERE scheduler_leases.expires_at <= ?`)
    .run(name, owner, now.toISOString(), new Date(now.getTime() + LEASE_MS).toISOString(), now.toISOString());
  return result.changes === 1;
}

function releaseLease(db, name, owner) {
  db.prepare('DELETE FROM scheduler_leases WHERE name = ? AND owner_id = ?').run(name, owner);
}

function safeErrorMessage(result) {
  const messages = {
    push_disabled: '推送服务未启用', missing_appid: '缺少小程序 AppID',
    missing_appsecret: '缺少小程序 AppSecret', missing_template: '缺少订阅消息模板',
    consent_invalid: '一次性授权已失效，需要重新授权', token_error: '微信 access_token 获取失败',
    token_http_error: '微信 access_token HTTP 错误', http_error: '微信推送 HTTP 错误',
    wechat_errcode: '微信推送返回错误码', send_timeout: '推送超时，结果未知',
    send_network: '推送网络中断，结果未知', send_transport_unavailable: '无可用推送传输，结果未知',
  };
  return messages[result.code] || '推送状态需要人工核对';
}

/**
 * Plan annual nodes only for currently eligible members. Never enqueue missing/invalid dates or deceased members.
 */
function planOccurrences(now, db, runtimeConfig) {
  const transaction = db.transaction(() => planOccurrencesImmediate(now, db, runtimeConfig));
  return transaction();
}

function planOccurrencesImmediate(now, db, runtimeConfig) {
  const today = calendar.localDate(now);
  const settings = db.prepare(`SELECT m.id, m.family_id, m.name, m.birth_date, m.death_date,
    s.user_id FROM member_reminder_settings s JOIN members m ON m.id = s.member_id
    JOIN family_members fm ON fm.family_id = s.family_id AND fm.user_id = s.user_id`).all();
  const users = db.prepare(`SELECT s.user_id, m.id, m.family_id, m.name, m.birth_date, m.death_date
    FROM user_reminder_settings s JOIN members m ON m.family_id = s.family_id
    JOIN family_members fm ON fm.family_id = s.family_id AND fm.user_id = s.user_id`).all();
  const seen = new Set();
  const planned = [];
  for (const member of [...users, ...settings]) {
    const key = `${member.user_id}:${member.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!calendar.isValidBirthDate(member.birth_date) || member.death_date) continue;
    const effective = reminderService.effectiveMemberSettings(member.user_id, member, db);
    if (!effective || !effective.enabled || !effective.offsets.length) continue;
    for (const year of [today.year, today.year + 1]) {
      const occurrence = calendar.occurrenceForYear(member.birth_date, year);
      if (!occurrence || occurrence.dayNumber < today.dayNumber || occurrence.dayNumber > today.dayNumber + 370) continue;
      for (const offset of effective.offsets) {
        if (calendar.reminderDate(occurrence.occurrenceDate, offset) < today.date) continue;
        const existing = db.prepare(`SELECT id FROM birthday_reminders WHERE user_id = ? AND member_id = ?
          AND occurrence_date = ? AND offset_days = ?`).get(member.user_id, member.id, occurrence.occurrenceDate, offset);
        if (existing && !['cancelled', 'skipped_ineligible'].includes(existing.status)) continue;
        const grant = reminderService.grantForOccurrence(member.user_id, member.id, offset, occurrence.occurrenceDate, db);
        reminderService.upsertOccurrence(member.user_id, member, occurrence, offset,
          grant && grant.id, now, db, runtimeConfig);
        planned.push({ userId: member.user_id, memberId: member.id, occurrenceDate: occurrence.occurrenceDate, offset });
      }
    }
  }
  reminderService.reconcileFutureOccurrences(now, db, runtimeConfig);
  return planned;
}

function claimDue(now, db, runtimeConfig) {
  return db.transaction(() => {
    const candidates = db.prepare(`SELECT r.*, m.birth_date, m.death_date, m.family_id AS current_family_id,
      u.openid FROM birthday_reminders r JOIN members m ON m.id = r.member_id JOIN users u ON u.id = r.user_id
      WHERE r.status IN ('scheduled', 'failed_retryable') AND r.scheduled_for_utc <= ?
      ORDER BY r.scheduled_for_utc, r.id LIMIT 100`).all(now.toISOString());
    const claimed = [];
    for (const row of candidates) {
      if (row.status === 'failed_retryable' && row.updated_at
          && now.getTime() < new Date(row.updated_at).getTime() + 15 * 60 * 1000) continue;
      const occurrence = calendar.occurrenceForYear(row.birth_date, Number(row.occurrence_date.slice(0, 4)));
      const eligibility = reminderService.memberEligible(db, row.user_id, row.family_id, row.member_id,
        row.occurrence_date, row.offset_days, occurrence ? occurrence.dayNumber : -1, row.grant_id, now, runtimeConfig);
      const currentOccurrence = row.birth_date && calendar.occurrenceForYear(row.birth_date, Number(row.occurrence_date.slice(0, 4)));
      const occurrenceMatches = currentOccurrence && currentOccurrence.occurrenceDate === row.occurrence_date;
      const usableGrant = row.grant_id && db.prepare(`SELECT 1 AS ok FROM subscription_grants WHERE id = ?
        AND user_id = ? AND family_id = ? AND member_id = ? AND offset_days = ? AND occurrence_date = ?
        AND status = 'accepted' AND consumed_at IS NULL`)
        .get(row.grant_id, row.user_id, row.family_id, row.member_id, row.offset_days, row.occurrence_date);
      const sendTime = calendar.scheduledForUtc(row.occurrence_date, row.offset_days, runtimeConfig.birthdayReminderSendTime);
      if (!eligibility.ok) {
        if (eligibility.code === 'not_due') continue;
        if (eligibility.status === 'failed_retryable' && row.status === 'failed_retryable'
            && row.last_error_code === eligibility.code && row.updated_at) {
          const nextAttempt = new Date(new Date(row.updated_at).getTime() + 15 * 60 * 1000);
          if (now.getTime() < nextAttempt.getTime()) continue;
        }
        db.prepare(`UPDATE birthday_reminders SET status = ?, last_error_code = ?,
          last_error_message = ?, updated_at = ? WHERE id = ? AND status IN ('scheduled', 'failed_retryable')`)
          .run(eligibility.status, eligibility.code, eligibility.message, now.toISOString(), row.id);
        continue;
      }
      const result = db.prepare(`UPDATE birthday_reminders SET status = 'sending', updated_at = ?
        WHERE id = ? AND status IN ('scheduled', 'failed_retryable') AND ${ELIGIBILITY_SQL}
        AND EXISTS (SELECT 1 FROM subscription_grants g WHERE g.id = birthday_reminders.grant_id
          AND g.user_id = birthday_reminders.user_id AND g.family_id = birthday_reminders.family_id
          AND g.member_id = birthday_reminders.member_id AND g.offset_days = birthday_reminders.offset_days
          AND g.occurrence_date = birthday_reminders.occurrence_date
          AND g.status = 'accepted' AND g.consumed_at IS NULL AND g.template_id = ?)
        AND ? = 1 AND ? = birthday_reminders.scheduled_for_utc AND ? = 1`)
      .run(now.toISOString(), row.id, runtimeConfig.wxBirthdayTemplateId || '',
        occurrenceMatches && usableGrant ? 1 : 0, sendTime, runtimeConfig.birthdayRemindersEnabled ? 1 : 0);
      if (result.changes !== 1) {
        if (eligibility.ok && !runtimeConfig.wxBirthdayTemplateId) {
          db.prepare(`UPDATE birthday_reminders SET status = 'failed_retryable', last_error_code = 'missing_template',
            last_error_message = '缺少订阅消息模板', updated_at = ? WHERE id = ? AND status IN ('scheduled', 'failed_retryable')`)
            .run(now.toISOString(), row.id);
        }
        continue;
      }
      const attemptNo = db.prepare('SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next FROM push_attempts WHERE reminder_id = ?')
        .get(row.id).next;
      db.prepare(`INSERT INTO push_attempts(reminder_id, attempt_no, status, started_at)
        VALUES (?, ?, 'sending', ?)`).run(row.id, attemptNo, now.toISOString());
      claimed.push({ ...row, openid: row.openid, attempt_no: attemptNo });
    }
    return claimed;
  })();
}

function markStaleSending(now, db) {
  const threshold = new Date(now.getTime() - STALE_SENDING_MS).toISOString();
  const rows = db.prepare("SELECT id FROM birthday_reminders WHERE status = 'sending' AND updated_at <= ?").all(threshold);
  const transaction = db.transaction(() => {
    for (const row of rows) {
      const changed = db.prepare(`UPDATE birthday_reminders SET status = 'unknown',
        last_error_code = 'stale_sending', last_error_message = '进程重启或发送超时；需人工核对，禁止自动重发',
        updated_at = ? WHERE id = ? AND status = 'sending'`).run(now.toISOString(), row.id);
      if (changed.changes) {
        db.prepare(`UPDATE push_attempts SET status = 'unknown', finished_at = ?
          WHERE reminder_id = ? AND status = 'sending'`).run(now.toISOString(), row.id);
      }
    }
  });
  transaction();
  return rows.length;
}

function persistResult(reminder, result, now, db, runtimeConfig = defaultConfig) {
  return db.transaction(() => {
    const eligibility = reminderService.memberEligible(db, reminder.user_id, reminder.family_id,
      reminder.member_id, reminder.occurrence_date, reminder.offset_days, null, reminder.grant_id, now, runtimeConfig);
    const allowedTransition = ['succeeded', 'failed_retryable', 'failed_permanent', 'unknown',
      'cancelled', 'skipped_ineligible'].includes(result.status);
    let status = result.status === 'succeeded' ? 'sent' : result.status;
    let errorCode = result.code;
    if (!allowedTransition) throw new Error('Invalid gateway result status');
    if (!eligibility.ok) {
      status = eligibility.status;
      errorCode = eligibility.code;
      if (eligibility.code === 'not_due' && result.status === 'unknown') {
        status = 'unknown';
        errorCode = result.code;
      }
    }
    const updated = db.prepare(`UPDATE birthday_reminders SET status = ?, last_error_code = ?,
      last_error_message = ?, updated_at = ? WHERE id = ? AND status = 'sending'
      AND (${ELIGIBILITY_SQL} OR ? IN ('missing_appid', 'missing_appsecret', 'missing_template', 'push_disabled')
        OR ? = 'failed_retryable')`)
      .run(status, errorCode, errorCode ? (eligibility.ok ? safeErrorMessage(result) : eligibility.message) : null,
        now.toISOString(), reminder.id, errorCode, result.status);
    if (!updated.changes) return false;
    const attemptStatus = eligibility.ok ? result.status
      : ['cancelled', 'skipped_ineligible'].includes(result.status) ? 'failed_permanent' : 'unknown';
    db.prepare(`UPDATE push_attempts SET status = ?, wx_errcode = ?, wx_msgid = ?, http_status = ?, finished_at = ?
      WHERE reminder_id = ? AND attempt_no = ? AND status = 'sending'`)
      .run(attemptStatus, result.wxErrcode === undefined ? null : result.wxErrcode,
        result.wxMsgid || null, result.httpStatus || null, now.toISOString(), reminder.id, reminder.attempt_no);
    if (status === 'sent') {
      const consumed = db.prepare(`UPDATE subscription_grants SET status = 'consumed', consumed_at = ?
        WHERE id = ? AND status = 'accepted' AND consumed_at IS NULL`).run(now.toISOString(), reminder.grant_id);
      if (consumed.changes !== 1) throw new Error('Grant consumption conflict');
    }
    if (result.invalidateGrant) {
      db.prepare("UPDATE subscription_grants SET status = 'invalidated' WHERE id = ?").run(reminder.grant_id);
    }
    return true;
  })();
}

/** Injectable one-shot runner. gateway may be an object or a function returning a gateway. */
async function runOnce(now = new Date(), gateway, options = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(instant.getTime())) throw new TypeError('Invalid run time');
  const db = options.db || defaultDb;
  const runtimeConfig = options.config || defaultConfig;
  const owner = options.ownerId || crypto.randomUUID();
  if (!acquireLease(db, 'birthday_reminders', owner, instant)) {
    return { leased: false, planned: 0, claimed: 0, sent: 0, unknown: 0, skipped: 0 };
  }
  const summary = { leased: true, planned: 0, claimed: 0, sent: 0, unknown: 0, failed: 0, skipped: 0, staleUnknown: 0 };
  try {
    summary.staleUnknown = markStaleSending(instant, db);
    summary.planned = planOccurrences(instant, db, runtimeConfig).length;
    const claimed = claimDue(instant, db, runtimeConfig);
    summary.claimed = claimed.length;
    const sender = typeof gateway === 'function' ? gateway() : gateway;
    for (const reminder of claimed) {
      // Re-evaluate settings/death/membership immediately before any external send.
      const eligible = reminderService.memberEligible(db, reminder.user_id, reminder.family_id,
        reminder.member_id, reminder.occurrence_date, reminder.offset_days, null, reminder.grant_id, instant, runtimeConfig);
      if (!eligible.ok) {
        persistResult(reminder, { status: eligible.status, code: eligible.code }, instant, db, runtimeConfig);
        summary.skipped += 1;
        continue;
      }
      const member = db.prepare('SELECT id, name FROM members WHERE id = ?').get(reminder.member_id);
      let result;
      try {
        if (!sender || typeof sender.sendBirthdayReminder !== 'function') {
          result = { status: 'failed_retryable', code: 'push_disabled' };
        } else {
          result = await sender.sendBirthdayReminder(reminder, member);
        }
      } catch (_) {
        result = { status: 'unknown', code: 'send_network' };
      }
      const persisted = persistResult(reminder, result, instant, db, runtimeConfig);
      if (!persisted) continue;
      if (result.status === 'succeeded') summary.sent += 1;
      else if (result.status === 'unknown') summary.unknown += 1;
      else summary.failed += 1;
    }
    return summary;
  } finally {
    releaseLease(db, 'birthday_reminders', owner);
  }
}

module.exports = {
  runOnce,
  acquireLease,
  releaseLease,
  planOccurrences,
  claimDue,
  markStaleSending,
  persistResult,
  LEASE_MS,
  STALE_SENDING_MS,
};
