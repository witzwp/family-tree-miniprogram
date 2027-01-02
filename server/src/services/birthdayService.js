'use strict';

const defaultDb = require('../db/connection');
const calendar = require('./birthdayCalendar');
const reminders = require('./reminderService');

function listBirthdays(userId, familyId, now = new Date(), db = defaultDb) {
  if (!reminders.requireFamily(db, userId, familyId)) return null;
  const rows = db.prepare(`SELECT id, family_id, name, birth_date, death_date FROM members
    WHERE family_id = ? ORDER BY id`).all(Number(familyId));
  const flags = reminders.capability();
  const items = [];
  for (const member of rows) {
    const occurrence = calendar.nextOccurrence(member.birth_date, now);
    if (!occurrence || occurrence.countdownDays > reminders.WINDOW_DAYS) continue;
    const effective = reminders.effectiveMemberSettings(userId, member, db);
    const enabled = Boolean(effective && effective.enabled && effective.offsets.length && !member.death_date);
    const offsets = enabled ? effective.offsets : [];
    const configuredOffsets = effective ? effective.offsets : [7, 1, 0];
    const nodes = enabled ? reminders.nodeViews(userId, member, offsets, occurrence.occurrenceDate, db) : [];
    items.push({
      memberId: member.id,
      name: member.name,
      birthDate: member.birth_date,
      occurrenceDate: occurrence.occurrenceDate,
      countdownDays: occurrence.countdownDays,
      isDeceased: Boolean(member.death_date),
      observedOnFebruary28: occurrence.observedOnFebruary28,
      nonLeapExplanation: occurrence.observedOnFebruary28
        ? '原始生日为 2 月 29 日；非闰年所有提醒节点按 2 月 28 日计算。' : null,
      enabled,
      configuredOffsets,
      effectiveOffsets: offsets,
      consentStatus: nodes.some((node) => node.consentStatus === 'subscribed-awaiting-schedule')
        ? 'subscribed-awaiting-schedule' : enabled ? 'pendingConsent' : 'off',
      latestDeliveryStatus: nodes.length
        ? reminders.deliveryState(null, false, flags) === 'pushUnavailable'
          ? 'pushUnavailable' : nodes.some((node) => node.latestDeliveryStatus === 'unknown') ? 'unknown'
            : nodes.some((node) => ['sent', 'sending', 'failed'].includes(node.latestDeliveryStatus))
              ? nodes.find((node) => ['sent', 'sending', 'failed'].includes(node.latestDeliveryStatus)).latestDeliveryStatus
              : nodes[0].latestDeliveryStatus
        : 'off',
      nodes,
    });
  }
  return items.sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate) || a.memberId - b.memberId);
}

module.exports = { listBirthdays };
