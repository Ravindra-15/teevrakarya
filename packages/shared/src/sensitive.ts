/**
 * Teevrakarya never stores invoices, payment receipts or bank details (docs/PROJECT_PLAN.md §4).
 * These checks run on screenshot text (to hold back files that look like financial documents)
 * and on typed notes (to remove card numbers, bank account numbers, IFSC codes and PANs before
 * anything is saved or sent to an AI provider). They are deliberately simple and explainable.
 */

export const SENSITIVE_REASONS = ['invoice', 'bank_details', 'card_number', 'tax_id'] as const;
export type SensitiveReason = (typeof SENSITIVE_REASONS)[number];

export const SENSITIVE_REASON_LABELS: Record<SensitiveReason, string> = {
  invoice: 'looks like an invoice or bill',
  bank_details: 'shows bank account details',
  card_number: 'shows a card number',
  tax_id: 'shows a PAN or GSTIN',
};

const IFSC = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const IFSC_LABELLED = /\b(ifsc(?:\s*code)?\s*[:.-]?\s*)([a-z]{4}0[a-z0-9]{6})\b/gi;
const PAN = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;
const ACCOUNT_NUMBER =
  /\b((?:a\/c|acct|account)(?:\s*(?:no\.?|number|num|#))?\s*[:.-]?\s*)(\d[\d -]{6,22}\d)/gi;
const CARD_CANDIDATE = /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g;
const CARD_TERMS =
  /\b(card|visa|master ?card|rupay|amex|american express|credit|debit|cvv|expiry|valid thru)\b/i;
const BANK_TERMS =
  /\b(ifsc|swift|iban|beneficiary|bank account|account holder|micr|upi id|net ?banking|routing number|branch code)\b/gi;
const INVOICE_TERMS =
  /\b(tax invoice|invoice (?:no|number|#|date)|bill to|billed to|amount due|balance due|total due|payment due|proforma|gstin|hsn|sac code|cgst|sgst|igst|grand total|amount in words|payment receipt|receipt no)\b/gi;

function distinctMatches(text: string, pattern: RegExp): Set<string> {
  return new Set([...text.matchAll(pattern)].map((match) => match[0].toLowerCase()));
}

/** Luhn checksum, used by every payment card number. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (digit < 0 || digit > 9) return false;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * Card numbers: 13–19 digits with a card-network prefix and a valid Luhn checksum, written in
 * groups (4111 1111 1111 1111) or next to card words. Random IDs rarely pass all three.
 */
function cardNumbersIn(text: string): string[] {
  const hasCardTerms = CARD_TERMS.test(text);
  return [...text.matchAll(CARD_CANDIDATE)]
    .map((match) => match[0])
    .filter((candidate) => {
      const digits = candidate.replace(/[ -]/g, '');
      if (digits.length < 13 || digits.length > 19) return false;
      if (!/^[2-6]/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
      if (!passesLuhn(digits)) return false;
      const grouped = /^\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}$/.test(candidate.trim());
      return grouped || hasCardTerms;
    });
}

export interface FinancialCheck {
  flagged: boolean;
  reasons: SensitiveReason[];
}

/** Does this screenshot text look like an invoice, bank document or card? */
export function detectFinancialDocument(text: string): FinancialCheck {
  const reasons = new Set<SensitiveReason>();
  if (cardNumbersIn(text).length > 0) reasons.add('card_number');
  const bankTerms = distinctMatches(text, BANK_TERMS);
  if (
    text.match(IFSC) ||
    text.match(IFSC_LABELLED) ||
    text.match(ACCOUNT_NUMBER) ||
    bankTerms.size >= 2
  ) {
    reasons.add('bank_details');
  }
  if (distinctMatches(text, INVOICE_TERMS).size >= 2) reasons.add('invoice');
  if (text.match(PAN) || text.match(GSTIN)) reasons.add('tax_id');
  const list = SENSITIVE_REASONS.filter((reason) => reasons.has(reason));
  return { flagged: list.length > 0, reasons: list };
}

export interface Redaction {
  text: string;
  /** How many details were removed. */
  count: number;
}

/** Removes card numbers, bank account numbers, IFSC codes and PANs from free text. */
export function redactFinancialDetails(input: string): Redaction {
  let count = 0;
  let text = input;
  for (const card of cardNumbersIn(text)) {
    text = text.split(card).join('[card number removed]');
    count += 1;
  }
  text = text.replace(ACCOUNT_NUMBER, (_match, label: string) => {
    count += 1;
    return `${label}[number removed]`;
  });
  text = text.replace(IFSC_LABELLED, (_match, label: string) => {
    count += 1;
    return `${label}[code removed]`;
  });
  text = text.replace(IFSC, () => {
    count += 1;
    return '[IFSC code removed]';
  });
  // GSTINs are public business IDs, so typed notes keep them (a PAN inside one is not matched).
  text = text.replace(PAN, () => {
    count += 1;
    return '[PAN removed]';
  });
  return { text, count };
}
