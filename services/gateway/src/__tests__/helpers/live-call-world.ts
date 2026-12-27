import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { Server as SocketIOServer } from 'socket.io';
import { io as connectClient, type Socket as ClientSocket } from 'socket.io-client';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CallService } from '../../services/CallService';
import { CallEventsHandler } from '../../socketio/CallEventsHandler';
import { realPrisma, startReplicaSet } from './mongod-suite';

/**
 * Des appels vrais de bout en bout (#26465) : MongoDB, serveur Socket.IO,
 * `CallService`, `CallEventsHandler` et clients réels. Rien n'est doublé ; une
 * suite glisse sa panne sur `callService` ou branche son service de push.
 * À lancer sous `describeWithMongod`.
 */
export type Person = { readonly userId: string; readonly participantId: string };
export type Phone = { readonly client: ClientSocket; readonly heard: string[] };

const PERMISSIONS = {
  canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true,
  canSendAudios: true, canSendLocations: true, canSendLinks: true
};

export const until = async (probe: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 400; i += 1) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('condition jamais atteinte');
};

export async function startLiveCallWorld(database: string) {
  const replicaSet = await startReplicaSet();
  const prisma: PrismaClient = realPrisma(replicaSet.url(database));
  const callService = new CallService(prisma);
  const handler = new CallEventsHandler(prisma, callService);
  const http = createServer();
  const io = new SocketIOServer(http);
  const socketToUser = new Map<string, string>();
  const phones: ClientSocket[] = [];

  io.on('connection', async (socket) => {
    const { userId, callId } = socket.handshake.auth as { userId: string; callId?: string };
    socketToUser.set(socket.id, userId);
    await socket.join(ROOMS.user(userId));
    if (callId) await socket.join(ROOMS.call(callId));
    handler.setupCallEvents(socket as never, io as never, (id) => socketToUser.get(id));
    socket.emit('ready');
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

  /** Un téléphone branché ; avec `callId`, déjà dans la salle de l'appel. */
  const connect = async (userId: string, callId?: string): Promise<Phone> => {
    const client = connectClient(url, { transports: ['websocket'], forceNew: true, auth: { userId, callId } });
    phones.push(client);
    const heard: string[] = [];
    client.onAny((event: string) => { heard.push(event); });
    await until(() => heard.includes('ready'));
    return { client, heard };
  };

  const people = async (type: 'direct' | 'group', count: number) => {
    const conversation = await prisma.conversation.create({ data: { identifier: `c-${Date.now()}-${Math.random()}`, type } });
    const members: readonly Person[] = await Promise.all(Array.from({ length: count }, async (_, index) => {
      const username = `u-${index}-${conversation.id}`;
      const user = await prisma.user.create({ data: { username, firstName: 'A', lastName: 'B', email: `${username}@example.test`, password: 'x' } });
      const participant = await prisma.participant.create({
        data: { conversationId: conversation.id, userId: user.id, type: 'user', displayName: username, role: 'member', language: 'fr', isActive: true, permissions: PERMISSIONS }
      });
      return { userId: user.id, participantId: participant.id };
    }));
    return { conversationId: conversation.id, members };
  };

  /** Un appel de `count` personnes où les `joined` premières sont entrées, chacune un téléphone dans la salle. */
  const inCall = async (type: 'direct' | 'group', count: number, joined: number) => {
    const { conversationId, members } = await people(type, count);
    const caller = members[0]!;
    const call = await callService.initiateCall({ conversationId, initiatorId: caller.userId, participantId: caller.participantId, type: 'audio' });
    for (const member of members.slice(1, joined)) {
      await callService.joinCall({ callId: call.id, userId: member.userId, participantId: member.participantId, settings: {} });
    }
    const seated = await Promise.all(members.slice(0, joined).map((member) => connect(member.userId, call.id)));
    return { callId: call.id, conversationId, members, seated };
  };

  /** Ce que la base dit de l'appel : son statut, et qui y est encore. */
  const written = async (callId: string) => {
    const row = await prisma.callSession.findUniqueOrThrow({ where: { id: callId }, include: { participants: true } });
    return { status: row.status as string, live: row.participants.filter((p) => !p.leftAt).map((p) => p.participantId).sort() };
  };

  const stop = async (): Promise<void> => {
    phones.forEach((client) => client.disconnect());
    await new Promise<void>((resolve) => io.close(() => resolve()));
    handler.destroy();
    callService.destroy();
    await prisma.$disconnect();
    await replicaSet.stop();
  };

  return { prisma, callService, handler, io, connect, people, inCall, written, stop };
}

export type LiveCallWorld = Awaited<ReturnType<typeof startLiveCallWorld>>;
