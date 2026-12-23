import {
  isTeamRole,
  type ClientToServerEvents,
  type JoinResult,
  type PresenceEvent,
  type ServerToClientEvents,
} from '@teevrakarya/shared';
import type { Server as HttpServer } from 'node:http';
import type { Logger } from 'pino';
import { Server, type BroadcastOperator } from 'socket.io';
import type { Env } from '../config/env';
import { verifyAccessToken } from '../lib/jwt';
import { getProjectAccess } from '../services/access';
import type { SessionService } from '../services/sessions';
import type { EventName, EventPayload, Realtime } from './types';

interface SocketData {
  userId: string;
  name: string;
  sessionId: string;
}

type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const room = {
  all: (projectId: string) => `project:${projectId}:all`,
  team: (projectId: string) => `project:${projectId}:team`,
  user: (userId: string) => `user:${userId}`,
  session: (sessionId: string) => `session:${sessionId}`,
};

/** Joining rooms is cheap but not free: a generous cap per connection stops floods. */
const MAX_JOINS_PER_CONNECTION = 300;

function emit<E extends EventName>(
  target: BroadcastOperator<ServerToClientEvents, SocketData>,
  event: E,
  payload: EventPayload<E>,
) {
  (target.emit as (name: string, data: unknown) => boolean)(event, payload);
}

/**
 * Live updates. A socket is accepted only with a valid access token and live session, and joins a
 * project's rooms only after the same access check as the REST API. Team members also join the
 * team room, which carries events about internal tasks and team-only comments.
 */
export function createSocketServer(deps: { env: Env; sessions: SessionService; logger: Logger }) {
  const io: IO = new Server({
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 100_000,
    cors: { origin: deps.env.CORS_ORIGINS, credentials: false },
  });

  // projectId → userId → { name, socket ids }
  const presence = new Map<string, Map<string, { name: string; sockets: Set<string> }>>();

  function presenceOf(projectId: string): PresenceEvent {
    const people = presence.get(projectId);
    return {
      projectId,
      people: people
        ? [...people.entries()].map(([id, person]) => ({ id, name: person.name }))
        : [],
    };
  }

  function publishPresence(projectId: string) {
    emit(io.to(room.all(projectId)), 'presence', presenceOf(projectId));
  }

  function addPresence(projectId: string, data: SocketData, socketId: string) {
    const people =
      presence.get(projectId) ?? new Map<string, { name: string; sockets: Set<string> }>();
    const person = people.get(data.userId) ?? { name: data.name, sockets: new Set<string>() };
    person.sockets.add(socketId);
    people.set(data.userId, person);
    presence.set(projectId, people);
    publishPresence(projectId);
  }

  function removePresence(projectId: string, userId: string, socketId?: string) {
    const people = presence.get(projectId);
    const person = people?.get(userId);
    if (!people || !person) return;
    if (socketId) person.sockets.delete(socketId);
    if (!socketId || person.sockets.size === 0) people.delete(userId);
    if (people.size === 0) presence.delete(projectId);
    publishPresence(projectId);
  }

  io.use((socket, next) => {
    const auth = socket.handshake.auth as Record<string, unknown>;
    const token = typeof auth.token === 'string' ? auth.token : '';
    verifyAccessToken(token, deps.env.JWT_ACCESS_SECRET)
      .then(async (claims) => {
        const user = await deps.sessions.validate(claims.sessionId, claims.userId);
        socket.data = { userId: user.id, name: user.name, sessionId: claims.sessionId };
        next();
      })
      .catch(() => next(new Error('unauthorized')));
  });

  io.on('connection', (socket) => {
    const { userId, sessionId } = socket.data;
    void socket.join([room.user(userId), room.session(sessionId)]);
    const joined = new Set<string>();
    let joins = 0;

    socket.on('project:join', (projectId, ack) => {
      const reply = typeof ack === 'function' ? ack : (_result: JoinResult) => undefined;
      joins += 1;
      if (joins > MAX_JOINS_PER_CONNECTION || typeof projectId !== 'string') {
        reply({ ok: false, error: 'Request refused.' });
        return;
      }
      void (async () => {
        try {
          await deps.sessions.validate(sessionId, userId);
          const access = await getProjectAccess(userId, projectId);
          const id = access.project.id;
          await socket.leave(room.team(id));
          await socket.join(room.all(id));
          if (isTeamRole(access.role)) await socket.join(room.team(id));
          joined.add(id);
          addPresence(id, socket.data, socket.id);
          reply({ ok: true, presence: presenceOf(id) });
        } catch {
          reply({ ok: false, error: 'Project not found.' });
        }
      })();
    });

    socket.on('project:leave', (projectId) => {
      if (typeof projectId !== 'string' || !joined.has(projectId)) return;
      joined.delete(projectId);
      void socket.leave(room.all(projectId));
      void socket.leave(room.team(projectId));
      removePresence(projectId, userId, socket.id);
    });

    socket.on('disconnect', () => {
      for (const projectId of joined) removePresence(projectId, userId, socket.id);
    });
  });

  const realtime: Realtime = {
    toProject: (projectId, audience, event, payload) => {
      emit(io.to(audience === 'team' ? room.team(projectId) : room.all(projectId)), event, payload);
    },
    toUser: (userId, event, payload) => {
      emit(io.to(room.user(userId)), event, payload);
    },
    revokeProject: (userId, projectId) => {
      io.in(room.user(userId)).socketsLeave([room.all(projectId), room.team(projectId)]);
      removePresence(projectId, userId);
      emit(io.to(room.user(userId)), 'access.revoked', { projectId });
    },
    refreshProject: (userId, projectId) => {
      io.in(room.user(userId)).socketsLeave([room.all(projectId), room.team(projectId)]);
      removePresence(projectId, userId);
      emit(io.to(room.user(userId)), 'access.changed', { projectId });
    },
    disconnectUser: (userId) => {
      io.in(room.user(userId)).disconnectSockets(true);
    },
    disconnectSession: (sessionId) => {
      io.in(room.session(sessionId)).disconnectSockets(true);
    },
  };

  /** Attaches to the HTTP server (the engine only exists after this). */
  function attach(server: HttpServer) {
    io.attach(server);
    io.engine.on('connection_error', (error: { message?: string }) => {
      deps.logger.debug({ reason: error.message }, 'Socket connection refused');
    });
  }

  return { io, realtime, attach };
}
