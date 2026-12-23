import {
  CODE_LINK_KINDS,
  CODE_LINK_SOURCES,
  CODE_LINK_STATES,
  IMPORT_STATUSES,
  type CodeLinkKind,
  type CodeLinkSource,
  type CodeLinkState,
  type ImportStatus,
} from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/** A GitHub App installation (a GitHub user or organisation) linked to a workspace. */
export interface IGithubInstallation {
  installationId: number;
  workspaceId: Types.ObjectId;
  accountLogin: string;
  accountId: number;
  accountType: 'User' | 'Organization';
  linkedBy: Types.ObjectId;
  suspendedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const githubInstallationSchema = new Schema<IGithubInstallation>(
  {
    installationId: { type: Number, required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    accountLogin: { type: String, required: true },
    accountId: { type: Number, required: true },
    accountType: { type: String, enum: ['User', 'Organization'], required: true },
    linkedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    suspendedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
githubInstallationSchema.index({ installationId: 1, workspaceId: 1 }, { unique: true });
githubInstallationSchema.index({ workspaceId: 1 });

export type GithubInstallationDoc = HydratedDocument<IGithubInstallation>;
export const GithubInstallation = model<IGithubInstallation>(
  'GithubInstallation',
  githubInstallationSchema,
);

/** One-time state for the install flow, bound to a person and a project (10 minutes). */
export interface IGithubState {
  tokenHash: string;
  userId: Types.ObjectId;
  projectId: Types.ObjectId;
  expiresAt: Date;
  usedAt: Date | null;
}

const githubStateSchema = new Schema<IGithubState>({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
});
githubStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const GithubState = model<IGithubState>('GithubState', githubStateSchema);

/**
 * A GitHub repository connected to a project. Matched by GitHub's numeric id, so renames and
 * transfers keep working. Disconnected repositories keep their links, read-only.
 */
export interface IRepository {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  installationId: number;
  githubRepoId: number;
  fullName: string;
  label: string;
  htmlUrl: string;
  private: boolean;
  techTags: string[];
  defaultBranch: string;
  doneBranch: string;
  lastSeenCommitSha: string | null;
  lastEventAt: Date | null;
  importStatus: ImportStatus;
  importedAt: Date | null;
  importSummary: { commits: number; pullRequests: number; linked: number } | null;
  connectedBy: Types.ObjectId;
  connectedAt: Date;
  disconnectedAt: Date | null;
  disconnectedBy: Types.ObjectId | null;
  disconnectReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const repositorySchema = new Schema<IRepository>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    installationId: { type: Number, required: true },
    githubRepoId: { type: Number, required: true },
    fullName: { type: String, required: true },
    label: { type: String, required: true, maxlength: 40 },
    htmlUrl: { type: String, required: true },
    private: { type: Boolean, default: true },
    techTags: { type: [String], default: [] },
    defaultBranch: { type: String, required: true },
    doneBranch: { type: String, required: true },
    lastSeenCommitSha: { type: String, default: null },
    lastEventAt: { type: Date, default: null },
    importStatus: { type: String, enum: IMPORT_STATUSES, default: 'pending' },
    importedAt: { type: Date, default: null },
    importSummary: { type: Schema.Types.Mixed, default: null },
    connectedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    connectedAt: { type: Date, required: true },
    disconnectedAt: { type: Date, default: null },
    disconnectedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    disconnectReason: { type: String, default: null },
  },
  { timestamps: true },
);
// One active connection per GitHub repository, so "TK-12" in a commit is never ambiguous.
repositorySchema.index(
  { githubRepoId: 1 },
  { unique: true, partialFilterExpression: { disconnectedAt: null } },
);
repositorySchema.index({ projectId: 1, disconnectedAt: 1 });

export type RepositoryDoc = HydratedDocument<IRepository>;
export const Repository = model<IRepository>('Repository', repositorySchema);

/** A commit seen on a connected repository. Author emails are never stored. */
export interface ICommit {
  repositoryId: Types.ObjectId;
  projectId: Types.ObjectId;
  sha: string;
  message: string;
  authorName: string | null;
  authorLogin: string | null;
  committedAt: Date;
  url: string;
  branches: string[];
  /** Changed paths from push events (for the feature map later), at most 100. */
  files: string[];
  requestNumbers: number[];
  removedAt: Date | null;
  /** Vector for AI matching (select: false). */
  embedding?: number[];
  embeddingModel: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const commitSchema = new Schema<ICommit>(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    sha: { type: String, required: true },
    message: { type: String, default: '', maxlength: 2_000 },
    authorName: { type: String, default: null },
    authorLogin: { type: String, default: null },
    committedAt: { type: Date, required: true },
    url: { type: String, required: true },
    branches: { type: [String], default: [] },
    files: { type: [String], default: [] },
    requestNumbers: { type: [Number], default: [] },
    removedAt: { type: Date, default: null },
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: { type: String, default: null },
  },
  { timestamps: true },
);
commitSchema.index({ repositoryId: 1, sha: 1 }, { unique: true });
commitSchema.index({ projectId: 1, committedAt: -1 });

export type CommitDoc = HydratedDocument<ICommit>;
export const Commit = model<ICommit>('Commit', commitSchema);

/** A pull request on a connected repository. */
export interface IPullRequest {
  repositoryId: Types.ObjectId;
  projectId: Types.ObjectId;
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  baseBranch: string;
  headBranch: string;
  authorLogin: string | null;
  url: string;
  requestNumbers: number[];
  mergedAt: Date | null;
  closedAt: Date | null;
  githubUpdatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pullRequestSchema = new Schema<IPullRequest>(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    number: { type: Number, required: true },
    title: { type: String, default: '', maxlength: 500 },
    state: { type: String, enum: ['open', 'closed', 'merged'], required: true },
    draft: { type: Boolean, default: false },
    baseBranch: { type: String, required: true },
    headBranch: { type: String, required: true },
    authorLogin: { type: String, default: null },
    url: { type: String, required: true },
    requestNumbers: { type: [Number], default: [] },
    mergedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    githubUpdatedAt: { type: Date, required: true },
  },
  { timestamps: true },
);
pullRequestSchema.index({ repositoryId: 1, number: 1 }, { unique: true });

export type PullRequestDoc = HydratedDocument<IPullRequest>;
export const PullRequest = model<IPullRequest>('PullRequest', pullRequestSchema);

/** A commit or pull request linked to a request. */
export interface ICodeLink {
  projectId: Types.ObjectId;
  requestId: Types.ObjectId;
  repositoryId: Types.ObjectId;
  kind: CodeLinkKind;
  /** Commit SHA, or the pull request number as text. */
  ref: string;
  state: CodeLinkState;
  source: CodeLinkSource;
  title: string;
  url: string;
  author: string | null;
  occurredAt: Date;
  /** Pull requests: the branch they target, to tell merges into the done branch apart. */
  baseBranch: string | null;
  /** null when linked automatically. */
  linkedBy: Types.ObjectId | null;
  /** Suggestions: similarity between the commit and the request (0–1). */
  score: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const codeLinkSchema = new Schema<ICodeLink>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    requestId: { type: Schema.Types.ObjectId, ref: 'Request', required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true },
    kind: { type: String, enum: CODE_LINK_KINDS, required: true },
    ref: { type: String, required: true },
    state: { type: String, enum: CODE_LINK_STATES, required: true },
    source: { type: String, enum: CODE_LINK_SOURCES, required: true },
    title: { type: String, default: '', maxlength: 500 },
    url: { type: String, required: true },
    author: { type: String, default: null },
    occurredAt: { type: Date, required: true },
    baseBranch: { type: String, default: null },
    linkedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    score: { type: Number, default: null },
  },
  { timestamps: true },
);
codeLinkSchema.index({ requestId: 1, repositoryId: 1, kind: 1, ref: 1 }, { unique: true });
codeLinkSchema.index({ repositoryId: 1, kind: 1, ref: 1 });
codeLinkSchema.index({ projectId: 1, requestId: 1 });
codeLinkSchema.index({ projectId: 1, state: 1 });

export type CodeLinkDoc = HydratedDocument<ICodeLink>;
export const CodeLink = model<ICodeLink>('CodeLink', codeLinkSchema);

/**
 * Every webhook delivery, stored before it is processed (dedupe by GitHub's delivery id).
 * The payload is cleared once processed; records expire after 90 days.
 */
export interface IWebhookDelivery {
  deliveryId: string;
  event: string;
  action: string | null;
  installationId: number | null;
  githubRepoId: number | null;
  payload: unknown;
  status: 'queued' | 'processed' | 'ignored' | 'failed';
  error: string | null;
  receivedAt: Date;
  processedAt: Date | null;
}

const webhookDeliverySchema = new Schema<IWebhookDelivery>({
  deliveryId: { type: String, required: true, unique: true },
  event: { type: String, required: true },
  action: { type: String, default: null },
  installationId: { type: Number, default: null },
  githubRepoId: { type: Number, default: null },
  payload: { type: Schema.Types.Mixed, default: null },
  status: {
    type: String,
    enum: ['queued', 'processed', 'ignored', 'failed'],
    default: 'queued',
  },
  error: { type: String, default: null },
  receivedAt: { type: Date, required: true },
  processedAt: { type: Date, default: null },
});
webhookDeliverySchema.index({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export type WebhookDeliveryDoc = HydratedDocument<IWebhookDelivery>;
export const WebhookDelivery = model<IWebhookDelivery>('WebhookDelivery', webhookDeliverySchema);
