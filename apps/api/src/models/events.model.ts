import { Schema, model, type Types } from 'mongoose';

export type AuditVia = 'web' | 'mcp' | 'webhook' | 'system';

/**
 * Blocks every way of changing or deleting stored events, so the logs are append-only
 * through the application. (On Atlas, also give the app's database user insert-only
 * rights on these collections.)
 */
function makeAppendOnly(schema: Schema, label: string): void {
  const fail = () => {
    throw new Error(`${label} is append-only`);
  };
  schema.pre(
    /^(update|findOneAndUpdate|findOneAndReplace|findOneAndDelete|replaceOne|delete)/,
    fail,
  );
  schema.pre('save', function (this: { isNew: boolean }) {
    if (!this.isNew) fail();
  });
}

/** Who changed what, when, with the value before and after. */
export interface IAuditEvent {
  workspaceId: Types.ObjectId | null;
  projectId: Types.ObjectId | null;
  actorId: Types.ObjectId | null;
  /** The actor's project role at the time, so history can show "client actions" to client owners. */
  actorRole: string | null;
  /** About an internal task or a team-only comment: never shown to clients. */
  teamOnly: boolean;
  via: AuditVia;
  action: string;
  targetType: string;
  targetId: string | null;
  /** Human label such as "TK-12". */
  targetLabel: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string | null;
  at: Date;
}

const auditEventSchema = new Schema<IAuditEvent>({
  workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', default: null },
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  actorRole: { type: String, default: null },
  teamOnly: { type: Boolean, default: false },
  via: { type: String, enum: ['web', 'mcp', 'webhook', 'system'], required: true },
  action: { type: String, required: true },
  targetType: { type: String, required: true },
  targetId: { type: String, default: null },
  targetLabel: { type: String, default: null },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, default: null },
  ip: { type: String, default: null },
  at: { type: Date, required: true, default: () => new Date() },
});

auditEventSchema.index({ projectId: 1, at: -1 });
auditEventSchema.index({ workspaceId: 1, at: -1 });
auditEventSchema.index({ actorId: 1, at: -1 });
makeAppendOnly(auditEventSchema, 'The audit log');

export const AuditEvent = model<IAuditEvent>('AuditEvent', auditEventSchema);

/**
 * Security log (DPDP breach logging): lockouts, stolen refresh tokens,
 * forwarded invites, failed Google tokens, password resets, account deletions.
 */
export interface ISecurityEvent {
  type: string;
  userId: Types.ObjectId | null;
  ip: string | null;
  userAgent: string | null;
  details: Record<string, unknown> | null;
  at: Date;
}

const securityEventSchema = new Schema<ISecurityEvent>({
  type: { type: String, required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  ip: { type: String, default: null },
  userAgent: { type: String, default: null },
  details: { type: Schema.Types.Mixed, default: null },
  at: { type: Date, required: true, default: () => new Date() },
});

makeAppendOnly(securityEventSchema, 'The security log');

export const SecurityEvent = model<ISecurityEvent>('SecurityEvent', securityEventSchema);
