import { Pipe, type PipeTransform } from '@angular/core';
import { region } from './region';

/** Without a configured locale the apps' English interface text decides. */
const FALLBACK = 'en-US';

/** What a date can look like. The order, the separators and the 12 or 24 hour clock come from the locale. */
const DATE_STYLES = {
  /** Dec 22, 2026 */
  date: { dateStyle: 'medium' },
  /** December 22, 2026 */
  longDate: { dateStyle: 'long' },
  /** Dec 22, 2026, 3:04 PM */
  dateTime: { dateStyle: 'medium', timeStyle: 'short' },
  /** Dec 22 */
  monthDay: { month: 'short', day: 'numeric' },
  /** Dec 22, 3:04 PM */
  monthDayTime: { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
  /** 3:04 PM */
  time: { timeStyle: 'short' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateStyle = keyof typeof DATE_STYLES;
export type DateValue = string | number | Date | null | undefined;

const DAY_MS = 86_400_000;
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parse(value: DateValue): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A date in the instance's locale and time zone, or '' when there is none. A bare day ("2026-12-22") never shifts. */
export function formatDate(
  value: DateValue,
  style: DateStyle | Intl.DateTimeFormatOptions = 'date'
): string {
  const date = parse(value);
  if (!date) return '';
  const { locale, timeZone } = region();
  const options = typeof style === 'string' ? DATE_STYLES[style] : style;
  return new Intl.DateTimeFormat(locale ?? FALLBACK, {
    timeZone: typeof value === 'string' && DAY_ONLY.test(value) ? 'UTC' : timeZone,
    ...options,
  }).format(date);
}

/** A number in the instance's locale, or '' when there is none. */
export function formatNumber(
  value: number | null | undefined,
  options?: Intl.NumberFormatOptions
): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? new Intl.NumberFormat(region().locale ?? FALLBACK, options).format(value)
    : '';
}

/** Binary units as on the plans. Don't round a small file down to zero or up to 1,024 of a smaller unit. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '';
  const labels = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while (Math.abs(bytes) >= 1023.5 && unit < labels.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return (
    formatNumber(bytes, { maximumFractionDigits: Math.abs(bytes) < 10 ? 1 : 0 }) +
    ' ' +
    labels[unit]
  );
}

// Stripe's API units are independent of the locale's display precision. https://docs.stripe.com/currencies
const WHOLE = new Set('bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf'.split(' '));
const THOUSANDTHS = new Set('bhd jod kwd omr tnd'.split(' '));
const HUNDREDTHS = new Set(
  (
    'aed afn all amd ang aoa ars aud awg azn bam bbd bdt bmd bnd bob brl bsd bwp byn bzd cad ' +
    'cdf chf cny cop crc cve czk dkk dop dzd egp etb eur fjd fkp gbp gel gip gmd gtq gyd hkd ' +
    'hnl htg huf idr ils inr isk jmd kes kgs khr kyd kzt lak lbp lkr lrd lsl mad mdl mkd mmk ' +
    'mnt mop mur mvr mwk mxn myr mzn nad ngn nio nok npr nzd pab pen pgk php pkr pln qar ron ' +
    'rsd rub sar sbd scr sek sgd shp sle sos srd std szl thb tjs top try ttd twd tzs uah ugx ' +
    'usd uyu uzs wst xcd xcg yer zar zmw'
  ).split(' ')
);

/** An amount in Stripe's minor units: 1500 in "usd" is $15.00, and 1500 in "jpy" is ¥1,500. */
export function formatMoney(amount: number, currency: string): string {
  if (
    !Number.isSafeInteger(amount) ||
    typeof currency !== 'string' ||
    !/^[a-z]{3}$/i.test(currency)
  )
    return '';
  const code = currency.toLowerCase();
  const digits = WHOLE.has(code) ? 0 : THOUSANDTHS.has(code) ? 3 : HUNDREDTHS.has(code) ? 2 : null;
  if (digits === null) return '';
  // Stripe counts UGX and ISK in hundredths but valid charges always end in 00.
  const places = (code === 'ugx' || code === 'isk') && amount % 100 === 0 ? 0 : digits;
  return formatNumber(amount / 10 ** digits, {
    style: 'currency',
    currency,
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, seconds: number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['week', 7 * 86_400],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];

/** "just now", "5 minutes ago", "3 weeks ago". A time slightly in the future (clock skew) is "just now". */
export function formatRelativeTime(value: DateValue, now: number = Date.now()): string {
  const date = parse(value);
  if (!date) return '';
  const locale = region().locale ?? FALLBACK;
  const seconds = Math.floor((now - date.getTime()) / 1000);
  const unit = UNITS.find(([, size]) => seconds >= size);
  if (unit) {
    return new Intl.RelativeTimeFormat(locale).format(-Math.floor(seconds / unit[1]), unit[0]);
  }
  return /^en\b/.test(locale)
    ? 'just now'
    : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'second');
}

/** "today", "yesterday", "3 days ago", then the date after 30 days: when someone joined or was invited. */
export function formatRelativeDate(value: DateValue, now: number = Date.now()): string {
  const date = parse(value);
  if (!date) return '';
  const days = Math.max(0, (calendarDay(now) - calendarDay(date.getTime())) / DAY_MS);
  return days < 30
    ? new Intl.RelativeTimeFormat(region().locale ?? FALLBACK, { numeric: 'auto' }).format(
        -days,
        'day'
      )
    : formatDate(value);
}

/** Midnight UTC of the day `time` falls on in the instance's time zone, so that days can be subtracted. */
function calendarDay(time: number): number {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: region().timeZone,
      calendar: 'gregory',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
      .formatToParts(time)
      .map(({ type, value }) => [type, Number(value)])
  );
  return Date.UTC(part['year'], part['month'] - 1, part['day']);
}

/** `{{ value | regionDate }}`, `{{ value | regionDate: 'dateTime' }}`: use it instead of Angular's `date`. */
@Pipe({ name: 'regionDate' })
export class RegionDatePipe implements PipeTransform {
  transform(value: DateValue, style?: DateStyle | Intl.DateTimeFormatOptions): string {
    return formatDate(value, style);
  }
}

/** `{{ value | regionNumber }}`: use it instead of Angular's `number`. */
@Pipe({ name: 'regionNumber' })
export class RegionNumberPipe implements PipeTransform {
  transform(value: number | null | undefined, options?: Intl.NumberFormatOptions): string {
    return formatNumber(value, options);
  }
}

/** `{{ value | relativeTime }}`: {@link formatRelativeTime} at the time the view was drawn. */
@Pipe({ name: 'relativeTime' })
export class RelativeTimePipe implements PipeTransform {
  transform(value: DateValue): string {
    return formatRelativeTime(value);
  }
}

/** `{{ value | relativeDate }}`: {@link formatRelativeDate} at the time the view was drawn. */
@Pipe({ name: 'relativeDate' })
export class RelativeDatePipe implements PipeTransform {
  transform(value: DateValue): string {
    return formatRelativeDate(value);
  }
}
