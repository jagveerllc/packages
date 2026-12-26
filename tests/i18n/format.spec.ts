import {
  formatDate,
  formatMoney,
  formatNumber,
  formatRelativeDate,
  formatRelativeTime,
  region,
  setRegion,
} from '@jagveerllc/platform/i18n';

const at = '2026-12-22T23:30:00Z';
const now = Date.parse(at);
const MINUTE = 60_000;
const DAY = 86_400_000;

describe('dates and numbers', () => {
  const before = region();
  afterEach(() => setRegion(before));

  it('follow the instance’s language and time zone', () => {
    setRegion({ locale: 'de', timeZone: 'Europe/Berlin' });
    expect(formatDate(at)).toBe('23.12.2026');
    expect(formatDate(at, 'dateTime')).toBe('23.12.2026, 00:30');
    expect(formatDate(at, { weekday: 'long' })).toBe('Mittwoch');
    expect(formatNumber(1234.5)).toBe('1.234,5');
    setRegion({ locale: 'en-US', timeZone: 'America/New_York' });
    expect(formatDate(at)).toBe('Dec 22, 2026');
    expect(formatDate(at, 'monthDayTime').replace(/\s/g, ' ')).toBe('Dec 22, 6:30 PM');
  });

  it('are American English without a configured language', () => {
    setRegion({ timeZone: 'UTC' });
    expect(formatDate(at, 'longDate')).toBe('December 22, 2026');
    expect(formatNumber(0.25, { style: 'percent' })).toBe('25%');
  });

  it('write a price in the currency’s own units', () => {
    setRegion({ locale: 'en-US', timeZone: 'UTC' });
    expect(formatMoney(1500, 'usd')).toBe('$15.00');
    expect(formatMoney(1500, 'jpy')).toBe('¥1,500');
    expect(formatMoney(150_000, 'ugx').replace(/\s/g, ' ')).toBe('UGX 1,500');
    setRegion({ locale: 'de', timeZone: 'UTC' });
    expect(formatMoney(499, 'eur').replace(/\s/g, ' ')).toBe('4,99 €');
  });

  it('uses Stripe units even when local currency defaults differ', () => {
    setRegion({ locale: 'en-US', timeZone: 'UTC' });
    for (const code of [
      'AFN',
      'all',
      'cop',
      'huf',
      'idr',
      'lak',
      'lbp',
      'mmk',
      'pkr',
      'sos',
      'std',
      'yer',
    ]) {
      expect(formatMoney(1501, code)).toContain('15.01');
    }
    expect(formatMoney(1501, 'kwd')).toContain('1.501');
    for (const code of ['xyz', '7', '', ' js']) expect(formatMoney(1, code)).toBe('');
    for (const value of [NaN, Infinity, 1.5]) expect(formatMoney(value, 'usd')).toBe('');
  });

  it('never move a bare day to the day before', () => {
    setRegion({ locale: 'en-US', timeZone: 'America/Los_Angeles' });
    expect(formatDate('2026-12-22')).toBe('Dec 22, 2026');
  });

  it('are empty without a valid value', () => {
    for (const value of [null, undefined, '', 'soon']) {
      expect(formatDate(value)).toBe('');
      expect(formatRelativeTime(value)).toBe('');
      expect(formatRelativeDate(value)).toBe('');
    }
    expect(formatNumber(null)).toBe('');
    expect(formatNumber(Number.NaN)).toBe('');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('time that has passed', () => {
  const before = region();
  beforeEach(() => setRegion({ locale: 'en-US', timeZone: 'UTC' }));
  afterEach(() => setRegion(before));

  it.each([
    [-MINUTE, 'just now'],
    [0.9 * MINUTE, 'just now'],
    [5 * MINUTE, '5 minutes ago'],
    [119 * MINUTE, '1 hour ago'],
    [6.9 * DAY, '6 days ago'],
    [20 * DAY, '2 weeks ago'],
    [40 * DAY, '1 month ago'],
    [800 * DAY, '2 years ago'],
  ])('%i ms ago is "%s"', (ago, text) => {
    expect(formatRelativeTime(now - ago, now)).toBe(text);
  });

  it('counts calendar days in the instance’s time zone, then shows the date', () => {
    expect(formatRelativeDate(now - 23 * 60 * MINUTE, now)).toBe('today');
    expect(formatRelativeDate(now - DAY, now)).toBe('yesterday');
    expect(formatRelativeDate(now - 3 * DAY, now)).toBe('3 days ago');
    expect(formatRelativeDate(now + DAY, now)).toBe('today');
    expect(formatRelativeDate(now - 30 * DAY, now)).toBe('Nov 22, 2026');
    setRegion({ locale: 'fr', timeZone: 'Asia/Tokyo' });
    expect(formatRelativeDate(now - 23 * 60 * MINUTE, now)).toBe('hier');
    expect(formatRelativeTime(now, now)).toBe('maintenant');
  });
});
