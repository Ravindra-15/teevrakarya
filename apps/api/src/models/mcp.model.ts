import { MCP_SCOPES, type McpScope } from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * A personal access token for the MCP server. Only the SHA-256 hash of the token is stored; the
 * token itself is shown once. It acts as its owner, never with more rights.
 */
export interface IMcpToken {
  userId: Types.ObjectId;
  name: string;
  tokenHash: string;
  /** The first characters, to recognise it in the list. */
  hint: string;
  scope: McpScope;
  /** Empty: every project the owner is in. */
  projectIds: Types.ObjectId[];
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const mcpTokenSchema = new Schema<IMcpToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, maxlength: 60 },
    tokenHash: { type: String, required: true, unique: true },
    hint: { type: String, required: true },
    scope: { type: String, enum: MCP_SCOPES, required: true },
    projectIds: { type: [Schema.Types.ObjectId], ref: 'Project', default: [] },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
  },
  { timestamps: true },
);

mcpTokenSchema.index({ userId: 1, createdAt: -1 });

export type McpTokenDoc = HydratedDocument<IMcpToken>;
export const McpToken = model<IMcpToken>('McpToken', mcpTokenSchema);

/** Every call made with a token ("via MCP"), kept 90 days so the owner can see what it did. */
export interface IMcpCall {
  tokenId: Types.ObjectId;
  userId: Types.ObjectId;
  method: string;
  path: string;
  status: number;
  at: Date;
}

const mcpCallSchema = new Schema<IMcpCall>({
  tokenId: { type: Schema.Types.ObjectId, ref: 'McpToken', required: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  method: { type: String, required: true },
  path: { type: String, required: true, maxlength: 300 },
  status: { type: Number, required: true },
  at: { type: Date, required: true },
});

mcpCallSchema.index({ tokenId: 1, at: -1 });
mcpCallSchema.index({ at: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export type McpCallDoc = HydratedDocument<IMcpCall>;
export const McpCall = model<IMcpCall>('McpCall', mcpCallSchema);
