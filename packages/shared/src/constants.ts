export const APP_NAME = 'Teevrakarya';

/** Every request gets a human ID per project: TK-1, TK-2, ... */
export const REQUEST_KEY_PREFIX = 'TK';

/** Money is always shown in Indian rupees with Indian digit grouping. */
export const CURRENCY = 'INR';
export const MONEY_LOCALE = 'en-IN';

/** Default display timezone. Each user can pick their own; all times are stored in UTC. */
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** Bump this when the privacy notice changes, so we know which version each user agreed to. */
export const PRIVACY_NOTICE_VERSION = '2026-12-23';

export const INVITE_TTL_DAYS = 7;

export const INDIA_ONLY_MESSAGE =
  'Teevrakarya is currently available for agencies in India only. Please use an Indian mobile number (+91).';
