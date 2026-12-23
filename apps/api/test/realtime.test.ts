import type { AddressInfo } from 'node:net';
import type { ClientToServerEvents, JoinResult, ServerToClientEvents } from '@teevrakarya/shared';
import { io as connect, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../src/config/logger';
import { createApiServer, type ApiServer } from '../src/server';
import {
  API,
  createAgency,
  createTeam,
  createTestContext,
  makeEnv,
  type Actor,
  type Team,
  type TestContext,
} from './helpers';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let base: TestContext;
let ctx: TestContext;
let server: ApiServer;
let url: string;
const sockets: ClientSocket[] = [];

beforeAll(async () => {
  base = await createTestContext();
  const env = makeEnv();
  server = createApiServer({
    env,
    logger: createLogger(env),
    queue: base.queue,
    googleVerifier: null,
  });
  await server.listen(0, '127.0.0.1');
  url = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  // Same database and queue, but requests go through the server that owns the sockets.
  ctx = { ...base, app: server.app };
});

afterAll(async () => {
  for (const socket of sockets) socket.disconnect();
  await server.close();
  await base.close();
});

function open(token: string): ClientSocket {
  const socket: ClientSocket = connect(url, {
    path: '/socket.io',
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  return socket;
}

function connected(socket: ClientSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (error) => reject(error));
  });
}

function join(socket: ClientSocket, projectId: string): Promise<JoinResult> {
  return new Promise((resolve) => socket.emit('project:join', projectId, resolve));
}

function next<E extends keyof ServerToClientEvents>(
  socket: ClientSocket,
  event: E,
  timeoutMs = 3000,
) {
  return new Promise<Parameters<ServerToClientEvents[E]>[0]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No "${event}" event`)), timeoutMs);
    const handler = ((payload: Parameters<ServerToClientEvents[E]>[0]) => {
      clearTimeout(timer);
      resolve(payload);
    }) as ServerToClientEvents[E];
    socket.once(event, handler as never);
  });
}

/** Collects events of one kind, so a test can check that something did NOT arrive. */
function collect(socket: ClientSocket, event: 'request.changed'): { keys: string[] } {
  const seen = { keys: [] as string[] };
  socket.on(event, (payload) => seen.keys.push(payload.key));
  return seen;
}

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

async function liveSocket(actor: Actor | Team['owner'], projectId: string) {
  const socket = open(actor.token);
  await connected(socket);
  const joined = await join(socket, projectId);
  expect(joined.ok).toBe(true);
  return socket;
}

const createRequest = (actor: Actor, projectId: string, body: Record<string, unknown>) =>
  request(ctx.app)
    .post(`${API}/projects/${projectId}/requests`)
    .set('Authorization', `Bearer ${actor.token}`)
    .send({ type: 'feature', ...body });

describe('live updates over Socket.io', () => {
  it('refuses connections without a valid access token', async () => {
    const socket = open('not-a-token');
    await expect(connected(socket)).rejects.toThrow('unauthorized');
  });

  it('lets people join only projects they belong to', async () => {
    const team = await createTeam(ctx);
    const stranger = await createAgency(ctx);
    const socket = open(stranger.token);
    await connected(socket);
    expect(await join(socket, team.projectId)).toEqual({ ok: false, error: 'Project not found.' });
    expect(await join(socket, 'not-an-id')).toMatchObject({ ok: false });
  });

  it('sends internal-task events to the team only, and shows who is online', async () => {
    const team = await createTeam(ctx);
    const devSocket = await liveSocket(team.developer, team.projectId);
    const presence = next(devSocket, 'presence');
    const clientSocket = await liveSocket(team.client_owner, team.projectId);
    expect((await presence).people.map((person) => person.name).sort()).toEqual(
      [team.developer.user.name, team.client_owner.user.name].sort(),
    );
    const clientSeen = collect(clientSocket, 'request.changed');

    const devEvent = next(devSocket, 'request.changed');
    const task = await createRequest(team.tech_lead, team.projectId, {
      title: 'Internal: cache warmup',
      internal: true,
    }).expect(201);
    expect(await devEvent).toEqual({ projectId: team.projectId, key: task.body.request.key });
    await settle();
    expect(clientSeen.keys).not.toContain(task.body.request.key);

    const clientEvent = next(clientSocket, 'request.changed');
    const shared = await createRequest(team.project_manager, team.projectId, {
      title: 'Visible to the client',
    }).expect(201);
    expect(await clientEvent).toEqual({ projectId: team.projectId, key: shared.body.request.key });
  });

  it('a removed member stops receiving events at once', async () => {
    const team = await createTeam(ctx);
    const devSocket = await liveSocket(team.developer, team.projectId);
    const revoked = next(devSocket, 'access.revoked');
    await request(ctx.app)
      .delete(`${API}/projects/${team.projectId}/members/${team.developer.user.id}`)
      .set('Authorization', `Bearer ${team.project_manager.token}`)
      .expect(204);
    expect(await revoked).toEqual({ projectId: team.projectId });

    const seen = collect(devSocket, 'request.changed');
    await createRequest(team.project_manager, team.projectId, { title: 'After removal' }).expect(
      201,
    );
    await settle();
    expect(seen.keys).toHaveLength(0);
    expect(await join(devSocket, team.projectId)).toMatchObject({ ok: false });
  });

  it('notifications arrive live in the person’s own room', async () => {
    const team = await createTeam(ctx);
    const devSocket = open(team.developer.token);
    await connected(devSocket);
    const notified = next(devSocket, 'notification.created');
    await createRequest(team.tech_lead, team.projectId, {
      title: 'Assigned live',
      assigneeIds: [team.developer.user.id],
    }).expect(201);
    expect((await notified).title).toMatch(/^You were assigned TK-\d+$/);
  });

  it('signing out ends the live connection', async () => {
    const team = await createTeam(ctx);
    const socket = await liveSocket(team.client_member, team.projectId);
    const closed = new Promise<string>((resolve) =>
      socket.once('disconnect', (reason) => resolve(reason)),
    );
    await request(ctx.app)
      .post(`${API}/me/logout-all`)
      .set('Authorization', `Bearer ${team.client_member.token}`)
      .expect(204);
    expect(await closed).toBe('io server disconnect');
  });
});
