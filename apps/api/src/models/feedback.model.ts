import {
  AI_PROVIDERS,
  DRAFT_SOURCES,
  DRAFT_STATUSES,
  FALLBACK_REASONS,
  FEEDBACK_STATUSES,
  OCR_STATUSES,
  PROJECT_ROLES,
  REQUEST_PRIORITIES,
  REQUEST_TYPES,
  SENSITIVE_REASONS,
  type AiProviderName,
  type DraftFields,
  type DraftSource,
  type DraftStatus,
  type FallbackReason,
  type FeedbackStatus,
  type OcrStatus,
  type ProjectRole,
  type RequestPriority,
  type RequestType,
  type SensitiveReason,
} from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/** A draft request inside a feedback batch, waiting for its author to check it. */
export interface IDraft {
  _id: Types.ObjectId;
  title: string;
  description: string;
  type: RequestType;
  /** Suggested priority. Only a project manager's choice becomes the request's priority. */
  priority: RequestPriority;
  doneWhen: string[];
  status: DraftStatus;
  requestId: Types.ObjectId | null;
  requestKey: string | null;
  /** Snapshot of a similar request the author can see. */
  duplicateOf: { requestId: Types.ObjectId; key: string; title: string } | null;
}

/** One submission: notes (typed, pasted or spoken) plus screenshots, grouped by meeting. */
export interface IFeedback {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  meetingId: Types.ObjectId | null;
  authorId: Types.ObjectId;
  authorRole: ProjectRole;
  /** Notes with card numbers, bank account numbers, IFSC codes and PANs already removed. */
  notes: string;
  redactions: number;
  status: FeedbackStatus;
  source: DraftSource | null;
  fallbackReason: FallbackReason | null;
  aiProvider: AiProviderName | null;
  aiModel: string | null;
  drafts: Types.DocumentArray<IDraft>;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const duplicateSchema = new Schema(
  {
    requestId: { type: Schema.Types.ObjectId, ref: 'Request', required: true },
    key: { type: String, required: true },
    title: { type: String, required: true },
  },
  { _id: false },
);

const draftSchema = new Schema<IDraft>({
  title: { type: String, required: true, maxlength: 140 },
  description: { type: String, default: '', maxlength: 10_000 },
  type: { type: String, enum: REQUEST_TYPES, required: true },
  priority: { type: String, enum: REQUEST_PRIORITIES, default: 'medium' },
  doneWhen: { type: [String], default: [] },
  status: { type: String, enum: DRAFT_STATUSES, default: 'pending' },
  requestId: { type: Schema.Types.ObjectId, ref: 'Request', default: null },
  requestKey: { type: String, default: null },
  duplicateOf: { type: duplicateSchema, default: null },
});

const feedbackSchema = new Schema<IFeedback>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', default: null },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorRole: { type: String, enum: PROJECT_ROLES, required: true },
    notes: { type: String, default: '', maxlength: 20_000 },
    redactions: { type: Number, default: 0 },
    status: { type: String, enum: FEEDBACK_STATUSES, default: 'queued' },
    source: { type: String, enum: [...DRAFT_SOURCES, null], default: null },
    fallbackReason: { type: String, enum: [...FALLBACK_REASONS, null], default: null },
    aiProvider: { type: String, enum: [...AI_PROVIDERS, null], default: null },
    aiModel: { type: String, default: null },
    drafts: { type: [draftSchema], default: [] },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

feedbackSchema.index({ projectId: 1, createdAt: -1 });
feedbackSchema.index({ projectId: 1, authorId: 1, createdAt: -1 });

export type FeedbackDoc = HydratedDocument<IFeedback>;
export const Feedback = model<IFeedback>('Feedback', feedbackSchema);

/**
 * A screenshot sent with feedback, or attached to a comment (Phase 7). The bytes live in the file
 * store (MongoDB or Cloudinary), never on disk.
 */
export interface IUpload {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  /** Exactly one of feedbackId and commentId is set. */
  feedbackId: Types.ObjectId | null;
  commentId: Types.ObjectId | null;
  uploadedBy: Types.ObjectId;
  kind: 'screenshot' | 'attachment';
  /** Original file name, cleaned, for display only. */
  name: string;
  storage: 'database' | 'cloudinary';
  storageKey: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
  ocrStatus: OcrStatus;
  /** Text read from the image (financial details removed); never kept for flagged files. */
  ocrText: string | null;
  /** Looked like an invoice or bank document: project managers only. */
  flaggedSensitive: boolean;
  sensitiveReasons: SensitiveReason[];
  releasedBy: Types.ObjectId | null;
  releasedAt: Date | null;
  deletedAt: Date | null;
  deletedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const uploadSchema = new Schema<IUpload>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    feedbackId: { type: Schema.Types.ObjectId, ref: 'Feedback', default: null },
    commentId: { type: Schema.Types.ObjectId, ref: 'Comment', default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['screenshot', 'attachment'], default: 'screenshot' },
    name: { type: String, required: true, maxlength: 120 },
    storage: { type: String, enum: ['database', 'cloudinary'], required: true },
    storageKey: { type: String, required: true },
    mimeType: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    bytes: { type: Number, required: true },
    ocrStatus: { type: String, enum: OCR_STATUSES, default: 'pending' },
    ocrText: { type: String, default: null, maxlength: 20_000 },
    flaggedSensitive: { type: Boolean, default: false },
    sensitiveReasons: { type: [String], enum: SENSITIVE_REASONS, default: [] },
    releasedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    releasedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

uploadSchema.index({ feedbackId: 1, createdAt: 1 });
uploadSchema.index(
  { commentId: 1, createdAt: 1 },
  { partialFilterExpression: { kind: 'attachment' } },
);
uploadSchema.index({ projectId: 1 });

export type UploadDoc = HydratedDocument<IUpload>;
export const Upload = model<IUpload>('Upload', uploadSchema);

/** File bytes for the "database" storage driver (re-encoded images, a few hundred KB each). */
export interface IStoredFile {
  data: Buffer;
  mimeType: string;
  bytes: number;
  createdAt: Date;
}

const storedFileSchema = new Schema<IStoredFile>(
  {
    data: { type: Buffer, required: true },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

export const StoredFile = model<IStoredFile>('StoredFile', storedFileSchema);

/** Validated AI results, so the same input never costs a second free-tier call. */
export interface IAiCacheEntry {
  key: string;
  provider: string;
  model: string;
  drafts: DraftFields[];
  createdAt: Date;
}

const aiCacheSchema = new Schema<IAiCacheEntry>(
  {
    key: { type: String, required: true, unique: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    drafts: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

aiCacheSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const AiCacheEntry = model<IAiCacheEntry>('AiCacheEntry', aiCacheSchema);
