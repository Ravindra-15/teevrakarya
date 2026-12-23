import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export type EmailTokenPurpose = 'verify_email' | 'reset_password';

/** Single-use links sent by email. Only the hash is stored. */
export interface IEmailToken {
  userId: Types.ObjectId;
  purpose: EmailTokenPurpose;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}

const emailTokenSchema = new Schema<IEmailToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    purpose: { type: String, enum: ['verify_email', 'reset_password'], required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

emailTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type EmailTokenDoc = HydratedDocument<IEmailToken>;
export const EmailToken = model<IEmailToken>('EmailToken', emailTokenSchema);
