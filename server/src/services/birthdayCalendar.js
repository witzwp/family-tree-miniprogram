'use strict';

const TIME_ZONE = 'Asia/Shanghai';
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const DAY_MS = 24 * 60 * 60 * 1000;

function partsFor(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid instant');
  return Object.fromEntries(dateFormatter.formatToParts(date)
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)]));
}

function calendarDayNumber(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
}

function parseCalendarDate(value) {
  const match = typeof value === 'string' && DATE_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1
      || probe.getUTCDate() !== day) return null;
  return { year, month, day, dayNumber: calendarDayNumber(year, month, day) };
}

function isValidBirthDate(value) {
  return parseCalendarDate(value) !== null;
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function localDate(now = new Date()) {
  const { year, month, day } = partsFor(now);
  return {
    year, month, day,
    date: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    dayNumber: calendarDayNumber(year, month, day),
  };
}

function occurrenceForYear(birthDate, year) {
  const birth = parseCalendarDate(birthDate);
  if (!birth || !Number.isInteger(year) || year < birth.year) return null;
  const adjusted = birth.month === 2 && birth.day === 29 && !isLeapYear(year);
  const month = birth.month;
  const day = adjusted ? 28 : birth.day;
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    occurrenceDate: date,
    dayNumber: calendarDayNumber(year, month, day),
    observedOnFebruary28: adjusted,
  };
}

function nextOccurrence(birthDate, now = new Date()) {
  const today = localDate(now);
  for (const year of [today.year, today.year + 1]) {
    const occurrence = occurrenceForYear(birthDate, year);
    if (occurrence && occurrence.dayNumber >= today.dayNumber) {
      return { ...occurrence, countdownDays: occurrence.dayNumber - today.dayNumber };
    }
  }
  return null;
}

function reminderDate(occurrenceDate, offsetDays) {
  const occurrence = parseCalendarDate(occurrenceDate);
  if (!occurrence || !Number.isInteger(offsetDays) || offsetDays < 0 || offsetDays > 30) return null;
  const instant = new Date((occurrence.dayNumber - offsetDays) * DAY_MS);
  return instant.toISOString().slice(0, 10);
}

function validateSendTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function zoneOffsetMs(instant) {
  const parts = partsFor(instant);
  const represented = Date.UTC(parts.year, parts.month - 1, parts.day,
    parts.hour, parts.minute, parts.second);
  return represented - Math.floor(instant.getTime() / 1000) * 1000;
}

function scheduledForUtc(occurrenceDate, offsetDays, sendTime = '09:00') {
  const date = reminderDate(occurrenceDate, offsetDays);
  if (!date || !validateSendTime(sendTime)) return null;
  const { year, month, day } = parseCalendarDate(date);
  const [hour, minute] = sendTime.split(':').map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = new Date(localAsUtc);
  for (let i = 0; i < 2; i += 1) {
    utc = new Date(localAsUtc - zoneOffsetMs(utc));
  }
  return utc.toISOString();
}

function nodeMatchesToday(occurrenceDate, offsetDays, now = new Date()) {
  const date = reminderDate(occurrenceDate, offsetDays);
  return date !== null && date === localDate(now).date;
}

module.exports = {
  TIME_ZONE,
  DAY_MS,
  parseCalendarDate,
  isValidBirthDate,
  isLeapYear,
  localDate,
  occurrenceForYear,
  nextOccurrence,
  reminderDate,
  validateSendTime,
  scheduledForUtc,
  nodeMatchesToday,
};
