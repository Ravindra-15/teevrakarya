import type { ServerToClientEvents } from '@teevrakarya/shared';

/** Who in the project receives an event: everyone, or the team only (never clients). */
export type Audience = 'all' | 'team';

export type EventName = keyof ServerToClientEvents;
export type EventPayload<E extends EventName> = Parameters<ServerToClientEvents[E]>[0];

/** How services publish live events. Payloads carry IDs only; browsers re-fetch through the API. */
export interface Realtime {
  toProject<E extends EventName>(
    projectId: string,
    audience: Audience,
    event: E,
    payload: EventPayload<E>,
  ): void;
  toUser<E extends EventName>(userId: string, event: E, payload: EventPayload<E>): void;
  /** Access ended: drop the user's sockets from the project's rooms right away. */
  revokeProject(userId: string, projectId: string): void;
  /** Role changed: drop the rooms and ask the browser to join again with the new role. */
  refreshProject(userId: string, projectId: string): void;
  /** Every session ended (sign out everywhere, password change, account deletion). */
  disconnectUser(userId: string): void;
  /** One session ended (sign out on this device). */
  disconnectSession(sessionId: string): void;
}

export interface RecordedEvent {
  kind: 'project' | 'user' | 'revoke' | 'refresh' | 'disconnectUser' | 'disconnectSession';
  target: string;
  audience?: Audience;
  event?: EventName;
  payload?: unknown;
}

/** Test double: remembers every call instead of talking to sockets. */
export function createRecordingRealtime(): { realtime: Realtime; events: RecordedEvent[] } {
  const events: RecordedEvent[] = [];
  return {
    events,
    realtime: {
      toProject: (projectId, audience, event, payload) => {
        events.push({ kind: 'project', target: projectId, audience, event, payload });
      },
      toUser: (userId, event, payload) => {
        events.push({ kind: 'user', target: userId, event, payload });
      },
      revokeProject: (userId, projectId) => {
        events.push({ kind: 'revoke', target: userId, payload: projectId });
      },
      refreshProject: (userId, projectId) => {
        events.push({ kind: 'refresh', target: userId, payload: projectId });
      },
      disconnectUser: (userId) => {
        events.push({ kind: 'disconnectUser', target: userId });
      },
      disconnectSession: (sessionId) => {
        events.push({ kind: 'disconnectSession', target: sessionId });
      },
    },
  };
}
