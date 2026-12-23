import { CURRENCY, DEFAULT_TIMEZONE, MONEY_LOCALE } from './constants';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const inrFormatter = new Intl.NumberFormat(MONEY_LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 123456 becomes "₹1,23,456.00" (Indian digit grouping). */
export function formatINR(amount: number): string {
  return inrFormatter.format(amount);
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Browsers sometimes report the old name "Asia/Calcutta". We store the current IANA name. */
export function normalizeTimeZone(timeZone?: string | null): string {
  if (!timeZone) return DEFAULT_TIMEZONE;
  if (timeZone === 'Asia/Calcutta') return 'Asia/Kolkata';
  return isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
}

function toDate(input: Date | string | number): Date {
  return input instanceof Date ? input : new Date(input);
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: string;
  minute: string;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: get('hour'),
    minute: get('minute'),
  };
}

/** Dates are shown as DD MMM YYYY, for example "23 Dec 2026", in the viewer's timezone. */
export function formatDate(input: Date | string | number, timeZone = DEFAULT_TIMEZONE): string {
  const { year, month, day } = zonedParts(toDate(input), normalizeTimeZone(timeZone));
  return `${String(day).padStart(2, '0')} ${MONTHS[month - 1] ?? ''} ${year}`;
}

function timeZoneAbbreviation(date: Date, timeZone: string): string {
  // en-IN gives "IST" for India; en-US gives familiar names elsewhere (EST, GMT+4, ...).
  const locale = timeZone === 'Asia/Kolkata' ? 'en-IN' : 'en-US';
  const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'short' })
    .formatToParts(date)
    .find((p) => p.type === 'timeZoneName');
  return part?.value ?? timeZone;
}

/** "23 Dec 2026, 14:30 IST" */
export function formatDateTime(input: Date | string | number, timeZone = DEFAULT_TIMEZONE): string {
  const date = toDate(input);
  const zone = normalizeTimeZone(timeZone);
  const { hour, minute } = zonedParts(date, zone);
  return `${formatDate(date, zone)}, ${hour}:${minute} ${timeZoneAbbreviation(date, zone)}`;
}

/** "Asia/Kolkata (GMT+05:30)" for timezone pickers. */
export function timeZoneLabel(timeZone: string, at: Date = new Date()): string {
  const offset =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName')?.value ?? '';
  const name = timeZone.replace(/_/g, ' ');
  return offset ? `${name} (${offset === 'GMT' ? 'GMT+00:00' : offset})` : name;
}

/** All IANA timezones the runtime knows, with India first. */
export function listTimeZones(): string[] {
  const zones = Intl.supportedValuesOf('timeZone').map((zone) =>
    zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone,
  );
  const unique = Array.from(new Set(zones)).filter((zone) => zone !== DEFAULT_TIMEZONE);
  return [DEFAULT_TIMEZONE, ...unique.sort()];
}

/** True for real calendar dates written as YYYY-MM-DD (rejects 2026-02-30). */
export function isValidDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Due dates and meeting dates are calendar dates, not moments in time,
 * so they are shown as written in every timezone: "2026-12-25" → "25 Dec 2026".
 */
export function formatDateOnly(value: string): string {
  if (!isValidDateOnly(value)) return value;
  const [year, month, day] = value.split('-');
  return `${day ?? ''} ${MONTHS[Number(month) - 1] ?? ''} ${year ?? ''}`;
}

/** Today's date (YYYY-MM-DD) in a timezone. */
export function todayInTimeZone(timeZone = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  const { year, month, day } = zonedParts(now, normalizeTimeZone(timeZone));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A due date is overdue once its day has passed in the viewer's timezone. */
export function isOverdue(
  dueDate: string,
  timeZone = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): boolean {
  return isValidDateOnly(dueDate) && dueDate < todayInTimeZone(timeZone, now);
}

/** "r•••@gmail.com" so an invite page can say where the invite went without exposing the address. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  const visible = local.slice(0, 1);
  return `${visible}${'•'.repeat(Math.max(local.length - 1, 3))}@${domain}`;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}
