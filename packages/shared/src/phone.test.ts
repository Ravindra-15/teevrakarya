import { describe, expect, it } from 'vitest';
import {
  formatPhone,
  isIndianMobile,
  listDialCodes,
  normalizeIndianMobile,
  normalizeInternationalPhone,
} from './phone';

describe('Indian mobile numbers', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['+91-98765-43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['6000000000', '+916000000000'],
  ])('accepts %s', (input, e164) => {
    expect(normalizeIndianMobile(input)).toBe(e164);
  });

  it.each([
    ['5876543210', 'starts with 5'],
    ['987654321', '9 digits'],
    ['98765432101', '11 digits'],
    ['+971501234567', 'UAE number'],
    ['+14155552671', 'US number'],
    ['abcdefghij', 'letters'],
    ['', 'empty'],
  ])('rejects %s (%s)', (input) => {
    expect(isIndianMobile(input)).toBe(false);
  });
});

describe('international numbers for invited users', () => {
  it('accepts numbers with a country code', () => {
    expect(normalizeInternationalPhone('+971 50 123 4567')).toEqual({
      e164: '+971501234567',
      country: 'AE',
    });
    expect(normalizeInternationalPhone('+44 20 7946 0958')).toEqual({
      e164: '+442079460958',
      country: 'GB',
    });
    expect(normalizeInternationalPhone('+91 98765 43210')?.e164).toBe('+919876543210');
  });

  it('rejects numbers without a country code or that are invalid', () => {
    expect(normalizeInternationalPhone('501234567')).toBeNull();
    expect(normalizeInternationalPhone('+12')).toBeNull();
  });

  it('formats E.164 for display', () => {
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
  });

  it('lists dial codes with India included', () => {
    const india = listDialCodes().find((code) => code.country === 'IN');
    expect(india).toEqual({ country: 'IN', name: 'India', callingCode: '91' });
  });
});
