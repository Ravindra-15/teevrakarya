import { Schema, model, type HydratedDocument } from 'mongoose';

/**
 * Outbox for live events raised outside the API process (the worker). The API watches this
 * collection with a change stream and passes each event to Socket.io. Events carry IDs only
 * and expire after an hour.
 */
export interface IRealtimeEvent {
  target: 'project' | 'user';
  /** Project id or user id. */
  targetId: string;
  audience: 'all' | 'team' | null;
  event: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}

const realtimeEventSchema = new Schema<IRealtimeEvent>(
  {
    target: { type: String, enum: ['project', 'user'], required: true },
    targetId: { type: String, required: true },
    audience: { type: String, enum: ['all', 'team', null], default: null },
    event: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

realtimeEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 });

export type RealtimeEventDoc = HydratedDocument<IRealtimeEvent>;
export const RealtimeEvent = model<IRealtimeEvent>('RealtimeEvent', realtimeEventSchema);
