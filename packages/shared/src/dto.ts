import type {
  CodeLinkKind,
  CodeLinkSource,
  CodeLinkState,
  ImportStatus,
  RepoProgress,
} from './code';
import type {
  AiProviderName,
  DraftSource,
  DraftStatus,
  FallbackReason,
  FeedbackStatus,
  OcrStatus,
} from './intake';
import type { BudgetStatus, ProjectPermission } from './permissions';
import type { CommentVisibility, RequestPriority, RequestStatus, RequestType } from './requests';
import type { AttachmentDto } from './portal';
import type { ProjectRole, WorkspaceRole } from './roles';
import type { SensitiveReason } from './sensitive';

/** Response shapes the API sends. Dates are ISO strings (UTC). */

export type AccountType = 'agency' | 'invited';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phone: string | null;
  country: string | null;
  timezone: string;
  accountType: AccountType;
  hasPassword: boolean;
  hasGoogle: boolean;
  /** Notification emails on or off. In-app notifications are always on. */
  emailNotifications: boolean;
  consentAt: string;
  consentVersion: string;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  user: UserDto;
}

export type GoogleSignInResponse =
  | ({ status: 'signed_in' } & AuthResponse)
  | {
      status: 'needs_profile';
      pendingToken: string;
      mode: 'agency' | 'invite';
      profile: { name: string; email: string };
    };

export interface WorkspaceSummaryDto {
  id: string;
  name: string;
  role: WorkspaceRole;
  isOwner: boolean;
  createdAt: string;
}

export interface WorkspaceMemberDto {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
  isYou: boolean;
}

export interface ProjectDto {
  id: string;
  name: string;
  description: string;
  keyPrefix: string;
  workspace: { id: string; name: string };
  role: ProjectRole;
  /** "workspace_admin" when access comes from being a workspace owner or admin. */
  access: 'member' | 'workspace_admin';
  permissions: ProjectPermission[];
  invitableRoles: ProjectRole[];
  /** Present only for roles allowed to see commercial data (PM, client owner). */
  budgetStatus?: BudgetStatus | null;
  createdAt: string;
}

export interface ProjectMemberDto {
  userId: string;
  name: string;
  /** Only sent to team roles. */
  email?: string;
  role: ProjectRole;
  source: 'member' | 'workspace_admin';
  joinedAt: string;
  isYou: boolean;
  canManage: boolean;
  /** Developers only, for team viewers: repositories they are limited to (empty = all). */
  repoIds?: string[];
}

export interface InviteDto {
  id: string;
  email: string;
  role: ProjectRole;
  invitedBy: { id: string; name: string } | null;
  createdAt: string;
  expiresAt: string;
  canManage: boolean;
}

export interface InvitePreviewDto {
  workspaceName: string;
  projectName: string;
  invitedByName: string;
  role: ProjectRole;
  emailMasked: string;
  accountExists: boolean;
  expiresAt: string;
}

export interface AcceptInviteResponse {
  projectId: string;
}

export interface PersonRef {
  id: string;
  name: string;
}

export interface MeetingDto {
  id: string;
  title: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  requestCount: number;
  createdAt: string;
}

export interface RequestEstimate {
  hours: number | null;
  amountInr: number | null;
}

export interface RequestDto {
  id: string;
  key: string;
  number: number;
  title: string;
  description: string;
  type: RequestType;
  priority: RequestPriority;
  status: RequestStatus;
  /** Team-only task. Never sent to clients. */
  internal: boolean;
  assignees: PersonRef[];
  /** Calendar date, YYYY-MM-DD. */
  dueDate: string | null;
  meeting: { id: string; title: string; date: string } | null;
  createdBy: PersonRef | null;
  createdByRole: ProjectRole;
  needsConfirmation: boolean;
  confirmedAt: string | null;
  approvedAt: string | null;
  doneAt: string | null;
  acceptedAt: string | null;
  reopenCount: number;
  /** Checks a tester can verify ("done when ..."). */
  doneWhen: string[];
  /** Priority suggested by the client or AI when the request came from feedback. */
  suggestedPriority: RequestPriority | null;
  /** The feedback this request was created from (opening it still needs access to it). */
  feedbackId: string | null;
  /** Linked code at a glance (counts only, so clients can see it too). */
  code: RequestCodeSummary;
  rank: number;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Comments this viewer can read. */
  commentCount: number;
  /** Commercial: only for the project manager and the client owner. */
  isPaidChange?: boolean;
  estimate?: RequestEstimate | null;
  /** For team members without commercial access: a paid change shows only this flag. */
  approvedChange?: boolean;
  /** What this viewer may do. The UI uses it; the server checks every action again. */
  can: {
    edit: boolean;
    assign: boolean;
    setPriority: boolean;
    confirm: boolean;
    archive: boolean;
    editCommercial: boolean;
    commentShared: boolean;
    commentTeam: boolean;
    moveTo: RequestStatus[];
  };
}

export interface CommentDto {
  id: string;
  requestId: string;
  /** Set on replies: the top-level comment they answer. */
  parentId: string | null;
  body: string;
  visibility: CommentVisibility;
  /** People mentioned in the text (only those who can read it). */
  mentions: PersonRef[];
  attachments: AttachmentDto[];
  /** The author may still add screenshots (their own comment, within the hour, under the limit). */
  canAttach: boolean;
  author: (PersonRef & { role: ProjectRole | null }) | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface HistoryEventDto {
  id: string;
  action: string;
  actor: PersonRef | null;
  actorRole: ProjectRole | null;
  via: string;
  targetType: string;
  targetLabel: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  at: string;
}

export interface HistoryPage {
  events: HistoryEventDto[];
  /** Pass as `before` to load older events; null when there are no more. */
  nextBefore: string | null;
  /** Which slice of history this role sees. */
  scope: 'all' | 'code_and_own' | 'own' | 'client';
}

export interface FeedbackDraftDto {
  id: string;
  title: string;
  description: string;
  type: RequestType;
  /** Suggested priority; only a project manager's choice becomes the request's priority. */
  priority: RequestPriority;
  doneWhen: string[];
  status: DraftStatus;
  /** Set once the draft became a request. */
  requestKey: string | null;
  /** An existing request that looks the same (only ones the author can see). */
  duplicateOf: { key: string; title: string } | null;
}

export interface FeedbackUploadDto {
  id: string;
  name: string;
  width: number;
  height: number;
  bytes: number;
  /** Short-lived signed link to the image. */
  url: string;
  ocrStatus: OcrStatus;
  /** Project managers only: the file looked like an invoice or bank document. */
  held: boolean;
  heldReasons: SensitiveReason[];
}

export interface FeedbackSummaryDto {
  id: string;
  projectId: string;
  author: PersonRef | null;
  authorRole: ProjectRole;
  meeting: { id: string; title: string; date: string } | null;
  status: FeedbackStatus;
  /** The start of the notes. */
  excerpt: string;
  /** Screenshots this viewer can see. */
  uploadCount: number;
  draftCounts: Record<DraftStatus, number>;
  createdAt: string;
  processedAt: string | null;
}

export interface FeedbackDto extends FeedbackSummaryDto {
  notes: string;
  /** Card numbers, bank account numbers, IFSC codes or PANs removed from the notes. */
  redactions: number;
  source: DraftSource | null;
  fallbackReason: FallbackReason | null;
  aiProvider: AiProviderName | null;
  uploads: FeedbackUploadDto[];
  /** Screenshots held back for the project manager (not shown to this viewer). */
  heldBackCount: number;
  drafts: FeedbackDraftDto[];
  can: {
    /** Turn drafts into requests (the author only). */
    convert: boolean;
    /** The project manager's choice of priority is used as is. */
    setPriority: boolean;
    delete: boolean;
    /** Release or delete held-back screenshots. */
    moderate: boolean;
  };
}

// ---- Code tracking (Phase 5) ----

export interface RequestCodeSummary {
  commits: number;
  pullRequests: number;
  /** The furthest any needed repository has got. */
  progress: 'none' | 'working' | 'in_review' | 'merged';
}

export interface GithubInstallationDto {
  installationId: number;
  account: string;
  accountType: 'User' | 'Organization';
  linkedAt: string;
  suspended: boolean;
}

export interface GithubSetupDto {
  /** false when this server has no GitHub App configured. */
  configured: boolean;
  installations: GithubInstallationDto[];
  /** This person may connect GitHub and repositories (PM, tech lead). */
  canConnect: boolean;
}

export interface AvailableRepoDto {
  installationId: number;
  githubRepoId: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  htmlUrl: string;
  /** Already connected here, to another project, or free. */
  connectedTo: 'this' | 'other' | null;
}

export interface RepositoryDto {
  id: string;
  fullName: string;
  label: string;
  htmlUrl: string;
  private: boolean;
  techTags: string[];
  defaultBranch: string;
  /** Pull requests merged into this branch count as done. */
  doneBranch: string;
  connectedAt: string;
  connectedBy: PersonRef | null;
  disconnectedAt: string | null;
  lastEventAt: string | null;
  importStatus: ImportStatus;
  importedAt: string | null;
  importSummary: { commits: number; pullRequests: number; linked: number } | null;
  can: { manage: boolean };
}

export interface CommitDto {
  sha: string;
  shortSha: string;
  /** First line of the message. */
  title: string;
  authorName: string | null;
  authorLogin: string | null;
  committedAt: string;
  url: string;
  repository: { id: string; label: string };
  requestKeys: string[];
  removed: boolean;
}

export interface CodeLinkDto {
  id: string;
  kind: CodeLinkKind;
  state: CodeLinkState;
  source: CodeLinkSource;
  repository: { id: string; label: string; fullName: string };
  /** Commit SHA or pull request number. */
  ref: string;
  shortRef: string;
  title: string;
  url: string;
  author: string | null;
  occurredAt: string;
  linkedBy: PersonRef | null;
  canUnlink: boolean;
  /** Suggestions only: how close the match is (0 to 1). */
  score: number | null;
}

export interface RepoProgressDto {
  repositoryId: string;
  label: string;
  progress: RepoProgress;
  /** auto: needed because code is linked; yes: a lead added it; no: a lead marked it not needed. */
  needed: 'auto' | 'yes' | 'no';
  disconnected: boolean;
}

export interface RequestCodeDto {
  progress: RepoProgressDto[];
  counts: { commits: number; pullRequests: number };
  /** null for roles that see a summary only (clients). */
  links: CodeLinkDto[] | null;
  /** Commits AI matching thinks belong here, waiting for a person (team only). */
  suggestions: CodeLinkDto[] | null;
  /** Repositories a lead can add as needed. */
  repositories: { id: string; label: string }[];
  can: { link: boolean; setNeeds: boolean };
}

/** A pending suggestion on the Code tab: which commit, for which request. */
export interface CodeSuggestionDto {
  link: CodeLinkDto;
  request: { key: string; title: string; status: RequestStatus };
  canDecide: boolean;
}
