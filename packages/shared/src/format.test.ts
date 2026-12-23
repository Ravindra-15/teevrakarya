import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatINR,
  initials,
  isValidTimeZone,
  listTimeZones,
  maskEmail,
  normalizeTimeZone,
  timeZoneLabel,
} from './format';

describe('money', () => {
  it('formats INR with Indian digit grouping', () => {
    expect(formatINR(123456)).toBe('₹1,23,456.00');
    expect(formatINR(10000000)).toBe('₹1,00,00,000.00');
    expect(formatINR(99.5)).toBe('₹99.50');
  });
});

describe('dates', () => {
  // 18:30 UTC on 22 Dec is already 23 Dec in India.
  const instant = new Date('2026-12-22T18:30:00Z');

  it('shows DD MMM YYYY in IST by default', () => {
    expect(formatDate(instant)).toBe('23 Dec 2026');
  });

  it("uses the viewer's own timezone", () => {
    expect(formatDate(instant, 'America/New_York')).toBe('22 Dec 2026');
    expect(formatDate(instant, 'Asia/Dubai')).toBe('22 Dec 2026');
  });

  it('always writes September as Sep', () => {
    expect(formatDate('2026-09-05T06:00:00Z')).toBe('05 Sep 2026');
  });

  it('adds the time and zone name', () => {
    expect(formatDateTime(instant)).toBe('23 Dec 2026, 00:00 IST');
  });
});

describe('timezones', () => {
  it('validates and normalises IANA names', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(normalizeTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(normalizeTimeZone(undefined)).toBe('Asia/Kolkata');
    expect(normalizeTimeZone('Not/AZone')).toBe('Asia/Kolkata');
  });

  it('labels a timezone with its offset', () => {
    expect(timeZoneLabel('Asia/Kolkata')).toBe('Asia/Kolkata (GMT+05:30)');
  });

  it('lists India first', () => {
    const zones = listTimeZones();
    expect(zones[0]).toBe('Asia/Kolkata');
    expect(zones).toContain('Asia/Dubai');
    expect(zones.filter((zone) => zone === 'Asia/Kolkata')).toHaveLength(1);
  });
});

describe('small helpers', () => {
  it('masks emails', () => {
    expect(maskEmail('ravindra@gmail.com')).toBe('r•••••••@gmail.com');
    expect(maskEmail('ab@x.in')).toBe('a•••@x.in');
  });

  it('builds initials', () => {
    expect(initials('Ravindra Kumar')).toBe('RK');
    expect(initials('asha')).toBe('A');
    expect(initials('  ')).toBe('?');
  });
});
