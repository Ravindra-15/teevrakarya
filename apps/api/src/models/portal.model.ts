import {
  RELEASE_NOTE_STATUSES,
  REQUEST_TYPES,
  type ReleaseNoteStatus,
  type RequestType,
} from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export interface IReleaseNoteItem {
  requestId: Types.ObjectId;
  key: string;
  type: RequestType;
  /** The client-friendly line (starts as the request title). */
  line: string;
}

/**
 * Client-friendly release notes (Phase 7). Built only from requests clients can see (never internal
 * tasks, code or money). Drafts are for project managers; published notes are read-only for everyone.
 */
export interface IReleaseNote {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  title: string;
  intro: string;
  /** Calendar dates, YYYY-MM-DD, in the project manager's timezone when it was built. */
  from: string;
  to: string;
  status: ReleaseNoteStatus;
  items: IReleaseNoteItem[];
  source: 'template' | 'ai';
  polishing: boolean;
  polishError: string | null;
  createdBy: Types.ObjectId;
  publishedBy: Types.ObjectId | null;
  publishedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const itemSchema = new Schema<IReleaseNoteItem>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'Request', required: true },
    key: { type: String, required: true },
    type: { type: String, enum: REQUEST_TYPES, required: true },
    line: { type: String, required: true, maxlength: 200 },
  },
  { _id: false },
);

const releaseNoteSchema = new Schema<IReleaseNote>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    title: { type: String, required: true, maxlength: 120 },
    intro: { type: String, default: '', maxlength: 1_000 },
    from: { type: String, required: true },
    to: { type: String, required: true },
    status: { type: String, enum: RELEASE_NOTE_STATUSES, default: 'draft' },
    items: { type: [itemSchema], default: [] },
    source: { type: String, enum: ['template', 'ai'], default: 'template' },
    polishing: { type: Boolean, default: false },
    polishError: { type: String, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    publishedAt: { type: Date, default: null },
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);

releaseNoteSchema.index({ projectId: 1, status: 1, publishedAt: -1 });
releaseNoteSchema.index({ projectId: 1, createdAt: -1 });

export type ReleaseNoteDoc = HydratedDocument<IReleaseNote>;
export const ReleaseNote = model<IReleaseNote>('ReleaseNote', releaseNoteSchema);
