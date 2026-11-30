import type { ConnectedSessions } from '../services/auth/session-eviction';
import { SOCKET_SESSION_ID } from './disconnectSession';

type TaggedSocket = { readonly data?: Record<string, unknown> };

export type ConnectedSessionsIO = { in(room: string): { fetchSockets(): Promise<readonly TaggedSocket[]> } };

const UNKNOWN: ConnectedSessions = { kind: 'unknown' };

const CLUSTER_READ_DEADLINE_MS = 1_000;

const withinDeadline = <T>(read: Promise<T>, deadlineMs: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deadlineMs);
  });
  return Promise.race([read, deadline]).finally(() => clearTimeout(timer));
};

const sessionOf = (socket: TaggedSocket): string | null => {
  const sessionId = socket.data?.[SOCKET_SESSION_ID];
  return typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null;
};

export async function connectedSessionsOf(
  io: ConnectedSessionsIO | null | undefined,
  userId: string,
  options: { readonly deadlineMs?: number } = {},
): Promise<ConnectedSessions> {
  if (!io) return UNKNOWN;
  try {
    const sockets = await withinDeadline(io.in(`user:${userId}`).fetchSockets(), options.deadlineMs ?? CLUSTER_READ_DEADLINE_MS);
    if (sockets === null) return UNKNOWN;
    const sessions = sockets.map(sessionOf);
    if (sessions.some((sessionId) => sessionId === null)) return UNKNOWN;
    return { kind: 'known', ids: new Set(sessions.filter((sessionId): sessionId is string => sessionId !== null)) };
  } catch {
    return UNKNOWN;
  }
}
