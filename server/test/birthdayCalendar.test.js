'use strict';

const calendar = require('../src/services/birthdayCalendar');

const at = (value) => new Date(value);

describe('Asia/Shanghai birthday calendar', () => {
  test.each(['2023-02-29', '2023-13-01', '2023-04-31', '20230229', '', null, '2023-2-03', '2024-02-30'])(
    'rejects missing or non-real YYYY-MM-DD birth date %p', (value) => {
      expect(calendar.isValidBirthDate(value)).toBe(false);
      expect(calendar.nextOccurrence(value, at('2027-01-01T00:00:00Z'))).toBeNull();
    });

  test('accepts real leap dates and normal dates only', () => {
    expect(calendar.isValidBirthDate('2024-02-29')).toBe(true);
    expect(calendar.isValidBirthDate('2000-02-29')).toBe(true);
    expect(calendar.isValidBirthDate('1900-02-29')).toBe(false);
    expect(calendar.isValidBirthDate('1990-12-31')).toBe(true);
  });

  test('uses Asia/Shanghai calendar day near midnight and supports countdown zero', () => {
    expect(calendar.localDate(at('2027-01-01T15:59:59Z')).date).toBe('2027-01-01');
    expect(calendar.localDate(at('2027-01-01T16:00:00Z')).date).toBe('2027-01-02');
    expect(calendar.nextOccurrence('1990-01-02', at('2027-01-01T16:00:00Z'))).toMatchObject({
      occurrenceDate: '2027-01-02', countdownDays: 0,
    });
  });

  test('year-end crossing uses the next annual occurrence', () => {
    expect(calendar.nextOccurrence('2000-01-01', at('2026-12-31T20:00:00Z'))).toMatchObject({
      occurrenceDate: '2027-01-01', countdownDays: 0,
    });
    expect(calendar.nextOccurrence('2000-12-31', at('2026-12-30T20:00:00Z')).countdownDays).toBe(0);
    expect(calendar.nextOccurrence('2000-01-01', at('2026-12-31T15:00:00Z')).countdownDays).toBe(1);
  });

  test('non-leap Feb 29 observes Feb 28 for every reminder node', () => {
    expect(calendar.occurrenceForYear('2000-02-29', 2027)).toMatchObject({ occurrenceDate: '2027-02-28', observedOnFebruary28: true });
    expect([7, 1, 0].map((offset) => calendar.reminderDate('2027-02-28', offset)))
      .toEqual(['2027-02-21', '2027-02-27', '2027-02-28']);
    expect([7, 1, 0].map((offset) => calendar.reminderDate('2028-02-29', offset)))
      .toEqual(['2028-02-22', '2028-02-28', '2028-02-29']);
  });

  test('annual occurrences are distinct', () => {
    expect(calendar.occurrenceForYear('1990-03-15', 2027).occurrenceDate).not.toBe(
      calendar.occurrenceForYear('1990-03-15', 2028).occurrenceDate);
  });

  test('default 09:00 Asia/Shanghai converts to 01:00Z and supports same-day catch-up', () => {
    expect(calendar.scheduledForUtc('2027-02-28', 0)).toBe('2027-02-28T01:00:00.000Z');
    expect(calendar.nodeMatchesToday('2027-02-28', 0, at('2027-02-28T05:00:00Z'))).toBe(true);
    expect(calendar.scheduledForUtc('2027-02-28', 0, '25:00')).toBeNull();
  });

  test('date arithmetic never depends on host local time', () => {
    const results = ['UTC', 'America/Los_Angeles'].map((timezone) => {
      const descriptor = Object.getOwnPropertyDescriptor(process.env, 'TZ');
      process.env.TZ = timezone;
      const result = [calendar.localDate(at('2027-03-01T00:30:00Z')).date,
        calendar.nextOccurrence('2000-03-01', at('2027-03-01T00:30:00Z'))];
      if (descriptor) Object.defineProperty(process.env, 'TZ', descriptor); else delete process.env.TZ;
      return result;
    });
    expect(results[0]).toEqual(results[1]);
  });
});
