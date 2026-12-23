import { describe, expect, it } from 'vitest';
import { detectFinancialDocument, passesLuhn, redactFinancialDetails } from './sensitive';

describe('financial document check (screenshot text)', () => {
  it('holds back invoices', () => {
    const check = detectFinancialDocument(
      'TAX INVOICE\nInvoice No: 118\nBill To: Acme Retail\nGrand Total ₹12,500',
    );
    expect(check.flagged).toBe(true);
    expect(check.reasons).toContain('invoice');
  });

  it('holds back bank details', () => {
    expect(detectFinancialDocument('Beneficiary: Asha\nIFSC: HDFC0001234').reasons).toContain(
      'bank_details',
    );
    expect(detectFinancialDocument('Account No. 123456789012').reasons).toEqual(['bank_details']);
    expect(detectFinancialDocument('ifsc code: sbin0005943').flagged).toBe(true);
  });

  it('holds back card numbers only when they look like real cards', () => {
    expect(detectFinancialDocument('Card 4111 1111 1111 1111 exp 12/29').reasons).toContain(
      'card_number',
    );
    expect(detectFinancialDocument('4111-1111-1111-1111').flagged).toBe(true);
    // Order IDs that happen to be long numbers are not cards.
    expect(detectFinancialDocument('Order 4111111111111112 shipped').flagged).toBe(false);
    expect(detectFinancialDocument('Tracking 1234567890123456').flagged).toBe(false);
  });

  it('holds back PANs and GSTINs', () => {
    expect(detectFinancialDocument('PAN: ABCPV1234K').reasons).toEqual(['tax_id']);
    expect(detectFinancialDocument('GSTIN 27AAPFU0939F1ZV').reasons).toContain('tax_id');
  });

  it('lets ordinary app screenshots through', () => {
    for (const text of [
      'Checkout page\nPay now\nYour cart has 3 items',
      'Dashboard  Invoices  Settings  Logout',
      'Login\nEmail\nPassword\nForgot password?',
      'Call us on +91 98765 43210',
    ]) {
      expect(detectFinancialDocument(text).flagged, text).toBe(false);
    }
  });
});

describe('redacting typed notes', () => {
  it('removes cards, account numbers, IFSC codes and PANs, and counts them', () => {
    const { text, count } = redactFinancialDetails(
      'Refund card 4111 1111 1111 1111 to a/c no: 1234 5678 9012, IFSC HDFC0001234, PAN ABCPV1234K.',
    );
    expect(text).toBe(
      'Refund card [card number removed] to a/c no: [number removed], IFSC [code removed], PAN [PAN removed].',
    );
    expect(count).toBe(4);
  });

  it('leaves normal notes alone', () => {
    const notes = 'The logo should be 20% bigger. Release on 23 Dec 2026, version 2.4.1.';
    expect(redactFinancialDetails(notes)).toEqual({ text: notes, count: 0 });
  });

  it('checks the Luhn digit', () => {
    expect(passesLuhn('4111111111111111')).toBe(true);
    expect(passesLuhn('4111111111111112')).toBe(false);
  });
});
