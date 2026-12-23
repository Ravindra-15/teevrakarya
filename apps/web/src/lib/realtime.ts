import type { ClientToServerEvents, ServerToClientEvents } from '@teevrakarya/shared';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api';

export type RealtimeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: RealtimeSocket | null = null;
let refreshing = false;

/**
 * One live connection per tab. It authenticates with the in-memory access token (never a cookie),
 * and when that token has expired it refreshes the session once and reconnects.
 */
export function getSocket(): RealtimeSocket {
  if (socket) return socket;
  const created: RealtimeSocket = io(import.meta.env.VITE_SOCKET_URL || undefined, {
    path: '/socket.io',
    autoConnect: false,
    transports: ['websocket', 'polling'],
    reconnectionDelayMax: 10_000,
    auth: (callback) => callback({ token: getAccessToken() ?? '' }),
  });
  created.on('connect_error', (error) => {
    if (error.message !== 'unauthorized' || refreshing) return;
    refreshing = true;
    void refreshSession()
      .then((session) => {
        if (session) created.connect();
      })
      .finally(() => {
        refreshing = false;
      });
  });
  socket = created;
  return created;
}

export function connectRealtime(): void {
  const live = getSocket();
  if (!live.connected) live.connect();
}

export function disconnectRealtime(): void {
  socket?.disconnect();
}
