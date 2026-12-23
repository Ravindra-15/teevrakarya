import type { ServerToClientEvents } from '@teevrakarya/shared';
import type { Logger } from 'pino';
import { RealtimeEvent, type IRealtimeEvent } from '../models/realtime-event.model';
import type { EventName, EventPayload, Realtime } from './types';

/**
 * Live updates from outside the API process. The worker writes events to a MongoDB outbox;
 * the API watches it with a change stream and forwards each one to Socket.io, so a screenshot
 * read by the worker still updates the author's screen. (When API and worker share a process,
 * the worker uses the API's realtime directly.)
 */

/** Only these may be relayed: plain "something changed" signals that carry IDs. */
const RELAYED_EVENTS = new Set<EventName>([
  'request.changed',
  'comment.changed',
  'meeting.changed',
  'feedback.changed',
  'notification.created',
]);

/** Worker side: events go to the outbox collection. Access changes stay API-only. */
export function createOutboxRealtime(logger: Logger): Realtime {
  const write = (doc: Omit<IRealtimeEvent, 'createdAt'>) => {
    RealtimeEvent.create(doc).catch((error: unknown) =>
      logger.warn({ err: error, event: doc.event }, 'Could not queue a live update'),
    );
  };
  const apiOnly = (name: string) => () => {
    logger.warn(`${name} can only be called inside the API process`);
  };
  return {
    toProject: (projectId, audience, event, payload) =>
      write({
        target: 'project',
        targetId: projectId,
        audience,
        event,
        payload: { ...payload },
      }),
    toUser: (userId, event, payload) =>
      write({ target: 'user', targetId: userId, audience: null, event, payload: { ...payload } }),
    revokeProject: apiOnly('revokeProject'),
    refreshProject: apiOnly('refreshProject'),
    disconnectUser: apiOnly('disconnectUser'),
    disconnectSession: apiOnly('disconnectSession'),
  };
}

function isRelayed(event: string): event is EventName {
  return RELAYED_EVENTS.has(event as EventName);
}

type AnyPayload = EventPayload<keyof ServerToClientEvents>;

/** Forwards one outbox event. Exported for tests. */
export function relayOutboxEvent(realtime: Realtime, doc: IRealtimeEvent): boolean {
  if (!isRelayed(doc.event)) return false;
  const payload = doc.payload as unknown as AnyPayload;
  if (doc.target === 'project') {
    realtime.toProject(doc.targetId, doc.audience === 'all' ? 'all' : 'team', doc.event, payload);
  } else {
    realtime.toUser(doc.targetId, doc.event, payload);
  }
  return true;
}

/** API side: watches the outbox and forwards new events. Returns a function that stops it. */
export function startOutboxRelay(realtime: Realtime, logger: Logger): () => Promise<void> {
  let stream: ReturnType<typeof RealtimeEvent.watch> | null = null;
  let retry: NodeJS.Timeout | null = null;
  let stopped = false;

  const open = () => {
    if (stopped) return;
    const current = RealtimeEvent.watch([{ $match: { operationType: 'insert' } }]);
    stream = current;
    current.on('change', (change: { fullDocument?: IRealtimeEvent }) => {
      if (change.fullDocument) relayOutboxEvent(realtime, change.fullDocument);
    });
    current.on('error', (error: unknown) => {
      logger.warn({ err: error }, 'Live update relay stopped; reconnecting in 5 seconds');
      void current.close().catch(() => undefined);
      if (stream === current) stream = null;
      if (!stopped) {
        retry = setTimeout(open, 5_000);
        retry.unref();
      }
    });
  };
  open();

  return async () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    await stream?.close().catch(() => undefined);
  };
}
