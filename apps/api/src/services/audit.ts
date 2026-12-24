import type { ClientSession, Types } from 'mongoose';
import { AuditEvent, SecurityEvent } from '../models/events.model';
import type { RequestMeta } from './types';

type Id = string | Types.ObjectId;

export interface AuditEntry {
  actorId: Id | null;
  action: string;
  targetType: string;
  targetId?: Id | null;
  workspaceId?: Id | null;
  projectId?: Id | null;
  /** The actor's project role, for project events. */
  actorRole?: string | null;
  /** True for events about internal tasks or team-only comments. Clients never see these. */
  teamOnly?: boolean;
  targetLabel?: string | null;
  /** Never put secrets (hashes, tokens) or private text in before/after. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  meta: RequestMeta;
}

/** Appends one entry to the audit log, inside the caller's transaction when one is given. */
export async function recordAudit(entry: AuditEntry, session?: ClientSession): Promise<void> {
  await new AuditEvent({
    actorId: entry.actorId ?? null,
    actorRole: entry.actorRole ?? null,
    teamOnly: entry.teamOnly ?? false,
    via: entry.meta.via,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ? String(entry.targetId) : null,
    targetLabel: entry.targetLabel ?? null,
    workspaceId: entry.workspaceId ?? null,
    projectId: entry.projectId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.meta.ip,
    at: new Date(),
  }).save({ session });
}

export type SecurityEventType =
  | 'login.locked'
  | 'refresh.reuse_detected'
  | 'invite.email_mismatch'
  | 'google.token_invalid'
  | 'password.reset'
  | 'password.changed'
  | 'sessions.revoked_all'
  | 'account.deleted'
  | 'github.webhook_signature_invalid'
  | 'github.state_mismatch'
  | 'github.installation_mismatch'
  | 'mcp_token.created'
  | 'mcp_token.revoked'
  | 'mcp_token.invalid';

/** Security log, kept for DPDP breach logging and investigations. */
export async function logSecurityEvent(
  type: SecurityEventType,
  input: { userId?: Id | null; meta?: RequestMeta; details?: Record<string, unknown> } = {},
): Promise<void> {
  await SecurityEvent.create({
    type,
    userId: input.userId ?? null,
    ip: input.meta?.ip ?? null,
    userAgent: input.meta?.userAgent ?? null,
    details: input.details ?? null,
    at: new Date(),
  });
}
