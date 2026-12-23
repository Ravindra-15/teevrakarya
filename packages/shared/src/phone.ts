import {
  getCountries,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from 'libphonenumber-js';

/** Indian mobile numbers: 10 digits starting with 6, 7, 8 or 9. */
const INDIAN_MOBILE = /^[6-9]\d{9}$/;

/**
 * Accepts the common ways people type an Indian mobile number
 * (98765 43210, 09876543210, +91 98765 43210, 919876543210)
 * and returns it in E.164 (+919876543210), or null if it is not a valid Indian mobile.
 */
export function normalizeIndianMobile(input: string): string | null {
  const cleaned = input.replace(/[\s().-]/g, '');
  let national: string;
  if (/^\+91\d{10}$/.test(cleaned)) national = cleaned.slice(3);
  else if (/^91\d{10}$/.test(cleaned)) national = cleaned.slice(2);
  else if (/^0\d{10}$/.test(cleaned)) national = cleaned.slice(1);
  else if (/^\d{10}$/.test(cleaned)) national = cleaned;
  else return null;
  return INDIAN_MOBILE.test(national) ? `+91${national}` : null;
}

export function isIndianMobile(input: string): boolean {
  return normalizeIndianMobile(input) !== null;
}

export interface NormalizedPhone {
  e164: string;
  country: string | null;
}

/**
 * For invited users from any country. The number must include its country code
 * (for example +971 50 123 4567). Returns E.164 and the detected country.
 */
export function normalizeInternationalPhone(input: string): NormalizedPhone | null {
  const cleaned = input.trim();
  if (!cleaned.startsWith('+')) return null;
  const parsed = parsePhoneNumberFromString(cleaned);
  if (!parsed?.isValid()) return null;
  return { e164: parsed.number, country: parsed.country ?? null };
}

export function isInternationalPhone(input: string): boolean {
  return normalizeInternationalPhone(input) !== null;
}

/** Splits a stored E.164 number back into country and national digits for editing. */
export function splitInternationalPhone(
  value: string | null | undefined,
): { country: string; national: string } | null {
  if (!value) return null;
  const parsed = parsePhoneNumberFromString(value);
  if (!parsed?.country) return null;
  return { country: parsed.country, national: parsed.nationalNumber };
}

/** "+919876543210" becomes "+91 98765 43210". */
export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

export interface DialCode {
  country: string;
  name: string;
  callingCode: string;
}

/** Country calling codes for the phone picker, sorted by country name. */
export function listDialCodes(locale = 'en'): DialCode[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return getCountries()
    .map((country: CountryCode) => ({
      country,
      name: names.of(country) ?? country,
      callingCode: getCountryCallingCode(country),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
