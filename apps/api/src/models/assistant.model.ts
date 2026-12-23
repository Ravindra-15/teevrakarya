import {
  ANSWER_KINDS,
  ANSWER_SOURCES,
  ANSWER_STATUSES,
  PROJECT_ROLES,
  type AnswerKind,
  type AnswerSource,
  type AnswerStatus,
  type ProjectRole,
} from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * A question to the assistant or a daily report, for one person. Kept 30 days; the person can
 * clear their history at any time, and it is part of their data export.
 */
export interface IAiAnswer {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  /** The role when asked (the answer uses the role at the time it is written). */
  role: ProjectRole;
  kind: AnswerKind;
  question: string;
  status: AnswerStatus;
  answer: string | null;
  sources: { key: string; title: string }[];
  source: AnswerSource | null;
  provider: string | null;
  model: string | null;
  error: string | null;
  readyAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const aiAnswerSchema = new Schema<IAiAnswer>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: PROJECT_ROLES, required: true },
    kind: { type: String, enum: ANSWER_KINDS, required: true },
    question: { type: String, required: true, maxlength: 500 },
    status: { type: String, enum: ANSWER_STATUSES, default: 'queued' },
    answer: { type: String, default: null, maxlength: 6_000 },
    sources: {
      type: [
        {
          key: { type: String, required: true },
          title: { type: String, required: true },
          _id: false,
        },
      ],
      default: [],
    },
    source: { type: String, enum: [...ANSWER_SOURCES, null], default: null },
    provider: { type: String, default: null },
    model: { type: String, default: null },
    error: { type: String, default: null },
    readyAt: { type: Date, default: null },
  },
  { timestamps: true },
);
aiAnswerSchema.index({ projectId: 1, userId: 1, createdAt: -1 });
aiAnswerSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export type AiAnswerDoc = HydratedDocument<IAiAnswer>;
export const AiAnswer = model<IAiAnswer>('AiAnswer', aiAnswerSchema);

/** Validated assistant replies, keyed by prompt version, model, role and the exact data given. */
export interface IReplyCache {
  key: string;
  reply: string;
  provider: string;
  model: string;
  createdAt: Date;
}

const replyCacheSchema = new Schema<IReplyCache>(
  {
    key: { type: String, required: true, unique: true },
    reply: { type: String, required: true, maxlength: 20_000 },
    provider: { type: String, required: true },
    model: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
replyCacheSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

export const ReplyCache = model<IReplyCache>('ReplyCache', replyCacheSchema);
