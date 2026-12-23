import { Schema, model, type HydratedDocument } from 'mongoose';
import type { AccountType } from '@teevrakarya/shared';

export interface IUser {
  name: string;
  email: string;
  emailVerifiedAt: Date | null;
  passwordHash: string | null;
  googleId: string | null;
  /** E.164. Required (Indian) for agency accounts, optional for invited people. */
  phoneE164: string | null;
  /** ISO country code. "IN" for agency accounts. */
  country: string | null;
  /** IANA timezone used for display. Times are stored in UTC. */
  timezone: string;
  /** "agency" if they created a workspace (India rules apply), "invited" otherwise. */
  accountType: AccountType;
  /** Notification emails on or off (in-app notifications are always on). */
  emailNotifications: boolean;
  consentAt: Date;
  consentVersion: string;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  /** Set when the account is deleted; personal fields are wiped at the same time. */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    emailVerifiedAt: { type: Date, default: null },
    passwordHash: { type: String, default: null },
    googleId: { type: String, default: null },
    phoneE164: { type: String, default: null },
    country: { type: String, default: null },
    timezone: { type: String, required: true, default: 'Asia/Kolkata' },
    accountType: { type: String, enum: ['agency', 'invited'], required: true },
    emailNotifications: { type: Boolean, default: true },
    consentAt: { type: Date, required: true },
    consentVersion: { type: String, required: true },
    failedLoginCount: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      // Defence in depth: even an accidental res.json(user) never leaks secrets.
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.passwordHash;
        delete ret.googleId;
        return ret;
      },
    },
  },
);

userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
);

export type UserDoc = HydratedDocument<IUser>;
export const User = model<IUser>('User', userSchema);
