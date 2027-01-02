'use strict';

const defaultDb = require('../db/connection');
const config = require('../config');
const calendar = require('./birthdayCalendar');

const DEFAULT_OFFSETS = Object.freeze([7, 1, 0]);
const WINDOW_DAYS = 30;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function offsets(value) {
  if (!Array.isArray(value)) return null;
  if (value.some((item) => !Number.isInteger(item) || item < 0 || item > 30)) return null;
  if (new Set(value).size !== value.length) return null;
  return [...value].sort((a, b) => a - b);
}

function parseStoredOffsets(value) {
  if (value === null || value === undefined) return null;
  try {
    return offsets(JSON.parse(value)) || [];
  } catch (_) {
    return [];
  }
}

function setting(row, fallback) {
  return {
    enabled: row && row.enabled !== null ? Boolean(row.enabled) : fallback.enabled,
    offsets: row && row.offsets_json !== null ? parseStoredOffsets(row.offsets_json) : [...fallback.offsets],
  };
}

function requireFamily(db, userId, familyId) {
  if (!Number.isInteger(Number(familyId)) || Number(familyId) <= 0) return null;
  return db.prepare('SELECT 1 AS ok FROM family_members WHERE user_id = ? AND family_id = ?')
    .get(userId, Number(familyId));
}

function authorizedMember(db, userId, memberId) {
  if (!Number.isInteger(Number(memberId)) || Number(memberId) <= 0) return null;
  const member = db.prepare('SELECT id, family_id, birth_date, death_date FROM members WHERE id = ?').get(Number(memberId));
  if (!member) return { missing: true };
  if (!requireFamily(db, userId, member.family_id)) return { forbidden: true };
  return { member };
}

function getSettings(userId, familyId, db = defaultDb) {
  if (!requireFamily(db, userId, familyId)) return null;
  const row = db.prepare('SELECT enabled, offsets_json FROM user_reminder_settings WHERE user_id = ? AND family_id = ?')
    .get(userId, Number(familyId));
  return { familyId: Number(familyId), ...setting(row, { enabled: false, offsets: DEFAULT_OFFSETS }) };
}

function ensureGlobalSettings(db, userId, familyId, now) {
  db.prepare(`INSERT INTO user_reminder_settings(user_id, family_id, enabled, offsets_json, updated_at)
    VALUES (?, ?, NULL, NULL, ?) ON CONFLICT(user_id, family_id) DO NOTHING`)
    .run(userId, familyId, now.toISOString());
}

function saveSettings(userId, familyId, input, db = defaultDb, now = new Date(), runtimeConfig = config) {
  if (!requireFamily(db, userId, familyId)) return null;
  if (!input || typeof input.enabled !== 'boolean' || input.offsets === undefined) return { invalid: true };
  const parsed = offsets(input.offsets);
  if (!parsed) return { invalid: true };
  db.transaction(() => {
    db.prepare(`INSERT INTO user_reminder_settings(user_id, family_id, enabled, offsets_json, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, family_id) DO UPDATE SET
      enabled = excluded.enabled, offsets_json = excluded.offsets_json, updated_at = excluded.updated_at`)
      .run(userId, Number(familyId), input.enabled && parsed.length ? 1 : 0, JSON.stringify(parsed), now.toISOString());
    reconcileFutureOccurrences(now, db, runtimeConfig);
  })();
  return getSettings(userId, familyId, db);
}

function effectiveMemberSettings(userId, member, db = defaultDb) {
  const global = getSettings(userId, member.family_id, db);
  if (!global) return null;
  const row = db.prepare(`SELECT enabled, offsets_json FROM member_reminder_settings
    WHERE user_id = ? AND member_id = ? AND family_id = ?`).get(userId, member.id, member.family_id);
  return setting(row, global);
}

function saveMemberSettings(userId, memberId, input, db = defaultDb, now = new Date(), runtimeConfig = config) {
  const access = authorizedMember(db, userId, memberId);
  if (!access || access.missing || access.forbidden) return access;
  if (!input || (typeof input.enabled !== 'boolean' && input.enabled !== null)) return { invalid: true };
  const parsed = input.offsets === null || input.offsets === undefined ? null : offsets(input.offsets);
  if (input.offsets !== null && input.offsets !== undefined && !parsed) return { invalid: true };
  const enabled = input.enabled === null ? null : (input.enabled && (!parsed || parsed.length) ? 1 : 0);
  const familyId = access.member.family_id;
  db.transaction(() => {
    ensureGlobalSettings(db, userId, familyId, now);
    db.prepare(`INSERT INTO member_reminder_settings(user_id, family_id, member_id, enabled, offsets_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, member_id) DO UPDATE SET
      enabled = excluded.enabled, offsets_json = excluded.offsets_json, updated_at = excluded.updated_at`)
      .run(userId, familyId, Number(memberId), enabled, parsed && JSON.stringify(parsed), now.toISOString());
    reconcileFutureOccurrences(now, db, runtimeConfig);
  })();
  return effectiveMemberSettings(userId, access.member, db);
}

function capability() {
  return {
    templateConfigured: Boolean(config.wxBirthdayTemplateId),
    appConfigured: Boolean(config.wxAppId && config.wxAppSecret),
    pushEnabled: Boolean(config.birthdayRemindersEnabled),
  };
}

class ConsentConflictError extends Error {}

function recordConsent(userId, input, db = defaultDb, now = new Date()) {
  if (!input || !REQUEST_ID_PATTERN.test(input.clientRequestId || '')
      || !Number.isInteger(input.offsetDays) || input.offsetDays < 0 || input.offsetDays > 30) {
    return { status: 400, code: 400, message: '无效的授权请求', data: null };
  }
  if (!config.wxBirthdayTemplateId) {
    return { status: 409, code: 409, message: '未配置生日提醒模板', data: { consentStatus: 'templateMissing' } };
  }
  const access = authorizedMember(db, userId, input.memberId);
  if (!access || access.missing) return { status: 404, code: 404, message: '成员不存在', data: null };
  if (access.forbidden) return { status: 403, code: 403, message: '无权访问该成员', data: null };
  const { member } = access;
  if (!calendar.isValidBirthDate(member.birth_date) || member.death_date) {
    return { status: 409, code: 409, message: '该成员不符合生日提醒条件', data: { consentStatus: 'off' } };
  }
  const settings = effectiveMemberSettings(userId, member, db);
  if (!settings || !settings.enabled || !settings.offsets.includes(input.offsetDays)) {
    return { status: 409, code: 409, message: '请先开启此提醒节点', data: { consentStatus: 'off' } };
  }
  const occurrence = calendar.nextOccurrence(member.birth_date, now);
  const requestedYear = input.occurrenceDate && calendar.parseCalendarDate(input.occurrenceDate)
    ? Number(input.occurrenceDate.slice(0, 4)) : null;
  if (requestedYear !== null) {
    const expected = calendar.occurrenceForYear(member.birth_date, requestedYear);
    if (!expected || expected.occurrenceDate !== input.occurrenceDate
        || expected.dayNumber < calendar.localDate(now).dayNumber) {
      return { status: 409, code: 409, message: '年度发生日期无效', data: null };
    }
    occurrence.occurrenceDate = expected.occurrenceDate;
    occurrence.dayNumber = expected.dayNumber;
  }
  const reminderDay = calendar.reminderDate(requestedYear !== null ? input.occurrenceDate : occurrence.occurrenceDate, input.offsetDays);
  if (!reminderDay || reminderDay < calendar.localDate(now).date) {
    return { status: 409, code: 409, message: '此年度提醒日期已过，不能补授权延迟发送', data: { consentStatus: 'off' } };
  }
  let grantId;
  let idempotent = false;
  try {
    db.transaction(() => {
      const existing = db.prepare('SELECT * FROM subscription_grants WHERE user_id = ? AND client_request_id = ?')
        .get(userId, input.clientRequestId);
      if (existing) {
        if (existing.member_id !== member.id || existing.family_id !== member.family_id
            || existing.offset_days !== input.offsetDays
            || (existing.occurrence_date && existing.occurrence_date !== occurrence.occurrenceDate)) {
          throw new ConsentConflictError();
        }
        grantId = existing.id;
        idempotent = true;
      } else {
        const result = db.prepare(`INSERT INTO subscription_grants
          (user_id, family_id, member_id, offset_days, occurrence_date, client_request_id, template_id, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'accepted', ?)`)
          .run(userId, member.family_id, member.id, input.offsetDays, occurrence.occurrenceDate,
            input.clientRequestId, config.wxBirthdayTemplateId, now.toISOString());
        grantId = Number(result.lastInsertRowid);
      }
      upsertOccurrence(userId, member, occurrence, input.offsetDays, grantId, now, db, config);
      const linked = db.prepare('SELECT id FROM birthday_reminders WHERE grant_id = ?').get(grantId);
      if (!linked) {
        db.prepare("UPDATE subscription_grants SET status = 'invalidated' WHERE id = ? AND status = 'accepted'").run(grantId);
        throw new ConsentConflictError();
      }
    })();
  } catch (error) {
    if (error instanceof ConsentConflictError) {
      return { status: 409, code: 409, message: '授权请求编号已用于其他提醒节点或年度', data: null };
    }
    throw error;
  }
  return {
    status: idempotent ? 200 : 201, code: 0, message: '一次性授权已记录，不代表推送已送达',
    data: { grantId, idempotent, occurrenceDate: occurrence.occurrenceDate, consentStatus: 'subscribed-awaiting-schedule' },
  };
}

/** Select only a grant that has never been attached to an occurrence. */
function grantForOccurrence(userId, memberId, offsetDays, occurrenceDate, db) {
  if (!occurrenceDate) return null;
  return db.prepare(`SELECT g.* FROM subscription_grants g WHERE g.user_id = ? AND g.member_id = ?
    AND g.offset_days = ? AND g.occurrence_date = ? AND g.status = 'accepted'
    AND NOT EXISTS (SELECT 1 FROM birthday_reminders r WHERE r.grant_id = g.id)
    ORDER BY g.id LIMIT 1`).get(userId, memberId, offsetDays, occurrenceDate);
}

function upsertOccurrence(userId, member, occurrence, offset, grantId, now, db, runtimeConfig) {
  let existing = db.prepare(`SELECT * FROM birthday_reminders WHERE user_id = ? AND member_id = ?
    AND occurrence_date = ? AND offset_days = ?`).get(userId, member.id, occurrence.occurrenceDate, offset);
  if (existing) {
    if (grantId && !existing.grant_id && !['sent', 'sending', 'unknown'].includes(existing.status)) {
      const attached = db.prepare(`UPDATE birthday_reminders SET grant_id = ? WHERE id = ? AND grant_id IS NULL
        AND EXISTS (SELECT 1 FROM subscription_grants g WHERE g.id = ? AND g.occurrence_date = birthday_reminders.occurrence_date
          AND g.status = 'accepted' AND g.consumed_at IS NULL)`).run(grantId, existing.id, grantId);
      if (attached.changes === 1) existing = { ...existing, grant_id: grantId };
    }
    if (['pending_consent', 'cancelled', 'skipped_ineligible'].includes(existing.status)) {
      const check = memberEligible(db, userId, member.family_id, member.id, occurrence.occurrenceDate,
        offset, occurrence.dayNumber, existing.grant_id, now, runtimeConfig);
      db.prepare(`UPDATE birthday_reminders SET status = ?, last_error_code = ?, last_error_message = ?, updated_at = ? WHERE id = ?`)
        .run(check.ok || check.code === 'not_due' ? (existing.grant_id ? 'scheduled' : 'pending_consent') : check.status,
          check.ok || check.code === 'not_due' ? null : check.code,
          check.ok || check.code === 'not_due' ? null : check.message, now.toISOString(), existing.id);
    }
    return existing.id;
  }
  if (grantId) {
    const used = db.prepare('SELECT id FROM birthday_reminders WHERE grant_id = ?').get(grantId);
    if (used) grantId = null;
  }
  const check = memberEligible(db, userId, member.family_id, member.id, occurrence.occurrenceDate,
    offset, occurrence.dayNumber, grantId, now, runtimeConfig);
  const status = check.ok ? (grantId ? 'scheduled' : 'pending_consent')
    : check.code === 'not_due' ? (grantId ? 'scheduled' : 'pending_consent') : check.status;
  const scheduled = calendar.scheduledForUtc(occurrence.occurrenceDate, offset, runtimeConfig.birthdayReminderSendTime);
  return Number(db.prepare(`INSERT INTO birthday_reminders
    (user_id, family_id, member_id, occurrence_date, offset_days, scheduled_for_utc, grant_id, status, last_error_code, last_error_message, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, member.family_id, member.id, occurrence.occurrenceDate, offset, scheduled,
      grantId, status, check.ok || check.code === 'not_due' ? null : check.code,
      check.ok || check.code === 'not_due' ? null : check.message,
      now.toISOString(), now.toISOString()).lastInsertRowid);
}

function memberEligible(db, userId, familyId, memberId, occurrenceDate, offset, occurrenceDay, grantId, now, runtimeConfig) {
  if (!requireFamily(db, userId, familyId)) return { ok: false, status: 'cancelled', code: 'not_family_member', message: '用户已离开家族' };
  const member = db.prepare('SELECT family_id, birth_date, death_date FROM members WHERE id = ?').get(memberId);
  if (!member || member.family_id !== familyId) return { ok: false, status: 'cancelled', code: 'member_family_mismatch', message: '成员不属于该家族' };
  if (member.death_date) return { ok: false, status: 'skipped_ineligible', code: 'deceased', message: '已故成员不进入提醒队列' };
  if (!calendar.isValidBirthDate(member.birth_date)) return { ok: false, status: 'skipped_ineligible', code: 'invalid_birth_date', message: '出生日期缺失或无效' };
  const occurrence = calendar.occurrenceForYear(member.birth_date, Number(occurrenceDate.slice(0, 4)));
  if (!occurrence || occurrence.occurrenceDate !== occurrenceDate) {
    return { ok: false, status: 'cancelled', code: 'occurrence_changed', message: '生日发生日期已变化' };
  }
  const settings = effectiveMemberSettings(userId, { id: memberId, family_id: familyId }, db);
  if (!settings || !settings.enabled || !settings.offsets.includes(offset)) {
    return { ok: false, status: 'cancelled', code: 'settings_disabled', message: '提醒已关闭或节点已移除' };
  }
  const reminderDay = calendar.reminderDate(occurrenceDate, offset);
  const scheduled = calendar.scheduledForUtc(occurrenceDate, offset, runtimeConfig.birthdayReminderSendTime);
  if (!reminderDay || !scheduled) {
    return { ok: false, status: 'skipped_ineligible', code: 'invalid_reminder_date', message: '提醒日期或发送时间无效' };
  }
  const today = calendar.localDate(now).date;
  if (reminderDay < today) {
    return { ok: false, status: 'skipped_ineligible', code: 'reminder_day_passed', message: '提醒日历日已过，禁止延迟发送' };
  }
  if (reminderDay > today || now.getTime() < new Date(scheduled).getTime()) {
    return { ok: false, status: 'not_due', code: 'not_due', message: '尚未到本节点的发送日期时间' };
  }
  if (!runtimeConfig.birthdayRemindersEnabled) return { ok: false, status: 'failed_retryable', code: 'push_disabled', message: '推送服务未启用' };
  if (grantId) {
    const grant = db.prepare(`SELECT * FROM subscription_grants WHERE id = ? AND user_id = ?
      AND family_id = ? AND member_id = ? AND offset_days = ? AND status = 'accepted' AND consumed_at IS NULL`)
      .get(grantId, userId, familyId, memberId, offset);
    if (!grant) return { ok: false, status: 'pending_consent', code: 'grant_required', message: '需要本年度此节点的一次性授权' };
  }
  return { ok: true };
}

function latestDelivery(userId, memberId, offset, occurrenceDate, db) {
  return db.prepare(`SELECT status, last_error_code, grant_id,
    (SELECT status FROM subscription_grants g WHERE g.id = birthday_reminders.grant_id) AS grant_status FROM birthday_reminders
    WHERE user_id = ? AND member_id = ? AND offset_days = ? AND occurrence_date = ?
    ORDER BY id DESC LIMIT 1`).get(userId, memberId, offset, occurrenceDate);
}

function deliveryState(row, hasGrant, flags) {
  if (!flags.pushEnabled) return 'pushUnavailable';
  if (!flags.templateConfigured) return 'templateMissing';
  if (!flags.appConfigured) return 'pushUnavailable';
  const map = { sent: 'sent', sending: 'sending', unknown: 'unknown', failed_retryable: 'failed', failed_permanent: 'failed' };
  if (row && map[row.status]) return map[row.status];
  if (row && row.status === 'scheduled') return 'subscribed-awaiting-schedule';
  if (row && ['cancelled', 'skipped_ineligible'].includes(row.status)) return 'off';
  return hasGrant ? 'subscribed-awaiting-schedule' : 'pendingConsent';
}

function nodeViews(userId, member, effectiveOffsets, occurrenceDate, db) {
  const flags = capability();
  return effectiveOffsets.map((offset) => {
    const delivery = latestDelivery(userId, member.id, offset, occurrenceDate, db);
    const grant = delivery && delivery.grant_status === 'accepted' ? delivery.grant_id : null;
    const freeGrant = grantForOccurrence(userId, member.id, offset, occurrenceDate, db);
    let latestDeliveryStatus = deliveryState(delivery, Boolean(grant || freeGrant), flags);
    const exhausted = delivery && ['sent', 'failed_permanent'].includes(delivery.status)
      && !['consent_invalid'].includes(delivery.last_error_code);
    if (exhausted) latestDeliveryStatus = 'exhausted';
    return {
      offset,
      consentStatus: grant || freeGrant ? 'subscribed-awaiting-schedule' : 'pendingConsent',
      latestDeliveryStatus,
      lastErrorCode: delivery ? delivery.last_error_code : null,
    };
  });
}

function reconcileFutureOccurrences(now, db, runtimeConfig) {
  const rows = db.prepare(`SELECT * FROM birthday_reminders
    WHERE status IN ('pending_consent', 'scheduled', 'failed_retryable', 'cancelled', 'skipped_ineligible')`).all();
  for (const row of rows) {
    const member = db.prepare('SELECT id, family_id, birth_date, death_date FROM members WHERE id = ?').get(row.member_id);
    if (!member) {
      db.prepare("UPDATE birthday_reminders SET status = 'cancelled', last_error_code = 'member_missing', updated_at = ? WHERE id = ?")
        .run(now.toISOString(), row.id);
      continue;
    }
    const occurrence = calendar.occurrenceForYear(member.birth_date, Number(row.occurrence_date.slice(0, 4)));
    const check = memberEligible(db, row.user_id, row.family_id, row.member_id, row.occurrence_date,
      row.offset_days, occurrence ? occurrence.dayNumber : -1, row.grant_id, now, runtimeConfig);
    if (!check.ok || (row.status === 'pending_consent' && row.grant_id)
        || (['cancelled', 'skipped_ineligible'].includes(row.status) && row.grant_id)) {
      db.prepare(`UPDATE birthday_reminders SET status = ?, last_error_code = ?,
        last_error_message = ?, updated_at = ? WHERE id = ?`)
        .run(check.ok || check.code === 'not_due' ? (row.grant_id ? 'scheduled' : 'pending_consent') : check.status,
          check.ok ? null : check.code, check.ok ? null : check.message, now.toISOString(), row.id);
    }
  }
}

module.exports = {
  DEFAULT_OFFSETS, WINDOW_DAYS, capability, offsets, requireFamily, authorizedMember,
  getSettings, saveSettings, effectiveMemberSettings, saveMemberSettings, recordConsent,
  memberEligible, upsertOccurrence, reconcileFutureOccurrences, nodeViews, deliveryState,
  latestDelivery, grantForOccurrence,
};
