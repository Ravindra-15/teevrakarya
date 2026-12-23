import { describe, expect, it } from 'vitest';
import { INDIA_ONLY_MESSAGE } from './constants';
import { checkPassword, isStrongPassword } from './password';
import { googleCompleteSchema, inviteRegisterSchema, registerSchema } from './schemas/auth';
import { createInviteSchema, updateProjectSchema } from './schemas/account';
import { parseJobPayload } from './jobs';

const validAgency = {
  name: 'Ravindra Kumar',
  email: '  Ravindra@Example.IN ',
  agencyName: 'Teevra Labs',
  phone: '98765 43210',
  password: 'Str0ngPassword',
  consent: true,
};

function fieldError(
  result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } },
  field: string,
) {
  return result.error?.issues.find((issue) => issue.path[0] === field)?.message;
}

describe('agency sign-up (India rules)', () => {
  it('accepts a valid Indian agency and normalises the email', () => {
    const result = registerSchema.parse(validAgency);
    expect(result.email).toBe('ravindra@example.in');
  });

  it('shows the polite India-only message for a foreign number', () => {
    const result = registerSchema.safeParse({ ...validAgency, phone: '+971 50 123 4567' });
    expect(result.success).toBe(false);
    expect(fieldError(result, 'phone')).toBe(INDIA_ONLY_MESSAGE);
  });

  it('explains the format for a mistyped Indian number', () => {
    const result = registerSchema.safeParse({ ...validAgency, phone: '12345' });
    expect(fieldError(result, 'phone')).toMatch(/10-digit Indian mobile/);
  });

  it('requires consent', () => {
    const result = registerSchema.safeParse({ ...validAgency, consent: false });
    expect(fieldError(result, 'consent')).toMatch(/privacy notice/);
  });

  it('requires a strong password', () => {
    const result = registerSchema.safeParse({ ...validAgency, password: 'password' });
    expect(fieldError(result, 'password')).toMatch(/at least 10 characters/);
  });
});

describe('invited users (any country)', () => {
  const base = {
    name: 'Fatima Ali',
    password: 'Str0ngPassword',
    timezone: 'Asia/Dubai',
    consent: true,
  };

  it('accepts a foreign phone, or none at all', () => {
    expect(inviteRegisterSchema.safeParse({ ...base, phone: '+971 50 123 4567' }).success).toBe(
      true,
    );
    expect(inviteRegisterSchema.safeParse({ ...base, phone: '' }).success).toBe(true);
    expect(inviteRegisterSchema.safeParse(base).success).toBe(true);
  });

  it('rejects a phone without a country code', () => {
    expect(inviteRegisterSchema.safeParse({ ...base, phone: '501234567' }).success).toBe(false);
  });

  it('rejects an unknown timezone', () => {
    expect(inviteRegisterSchema.safeParse({ ...base, timezone: 'Mars/Base' }).success).toBe(false);
  });
});

describe('Google profile step', () => {
  const pendingToken = 'x'.repeat(40);

  it('needs an Indian mobile for agencies', () => {
    const result = googleCompleteSchema.safeParse({
      mode: 'agency',
      pendingToken,
      name: 'Asha',
      agencyName: 'Asha Studio',
      phone: '+447911123456',
      consent: true,
    });
    expect(result.success).toBe(false);
  });

  it('makes the phone optional for invited users', () => {
    const result = googleCompleteSchema.safeParse({
      mode: 'invite',
      pendingToken,
      inviteToken: 'y'.repeat(43),
      name: 'John',
      timezone: 'Europe/London',
      consent: true,
    });
    expect(result.success).toBe(true);
  });
});

describe('other schemas', () => {
  it('invite needs a known role', () => {
    expect(createInviteSchema.safeParse({ email: 'a@b.co', role: 'client_owner' }).success).toBe(
      true,
    );
    expect(createInviteSchema.safeParse({ email: 'a@b.co', role: 'superuser' }).success).toBe(
      false,
    );
  });

  it('project update must change something', () => {
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
    expect(updateProjectSchema.safeParse({ budgetStatus: null }).success).toBe(true);
  });

  it('job payloads are validated', () => {
    expect(() =>
      parseJobPayload('email.send', {
        template: 'verify_email',
        to: 'not-an-email',
        data: { name: 'A', url: 'http://localhost:5173/x' },
      }),
    ).toThrow();
    const ok = parseJobPayload('email.send', {
      template: 'verify_email',
      to: 'a@b.co',
      data: { name: 'A', url: 'http://localhost:5173/verify-email?token=abc' },
    });
    expect(ok.template).toBe('verify_email');
  });
});

describe('password rule', () => {
  it('checks each rule', () => {
    expect(
      checkPassword('abc')
        .filter((rule) => rule.ok)
        .map((rule) => rule.id),
    ).toEqual(['lower']);
    expect(isStrongPassword('Str0ngPassword')).toBe(true);
    expect(isStrongPassword('alllowercase1')).toBe(false);
  });
});
