/**
 * `message:capture-detected` (#9617) — le transport socket. Il refuse ce qui
 * n'est pas authentifié, mal formé ou hors participation, sans rien écrire ;
 * il remet le reste au jugement partagé et rend son accusé.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { CLIENT_EVENTS, RATE_LIMIT_REFUSAL_MESSAGE } from '@meeshy/shared/types/socketio-events';
import type { ContentCaptureAck } from '@meeshy/shared/types/content-capture';

import { handleContentCapture, listenContentCapture, type ContentCaptureHandlerDeps } from '../ContentCaptureHandler';
import type { SocketUser } from '../../utils/socket-helpers';
import type { MeeshySocket } from '../../typed-socket';
import { limiterSpendPortFrom } from '../../../__tests__/helpers/socket-rate-limiter-double';

const CONV = '507f1f77bcf86cd799439011';
const PARTICIPANT = '507f1f77bcf86cd7994390a1';
const USER = '507f1f77bcf86cd7994390c1';
const SENDER = '507f1f77bcf86cd7994390af';
const SENDER_USER = '507f1f77bcf86cd7994390cf';
const FLAME = '507f1f77bcf86cd799439031';
const NOW = new Date('2026-10-07T12:00:00.000Z');

const socketUser: SocketUser = {
  id: USER,
  socketId: 'socket-1',
  isAnonymous: false,
  language: 'fr',
  resolvedLanguages: ['fr'],
  userId: USER,
};

/** Une ligne d'audience, telle que `captureNoticeAudience` la projette. */
const audienceRow = (id: string, userId: string) => ({
  id,
  userId,
  role: 'member',
  joinedAt: new Date('2026-01-01T00:00:00.000Z'),
  shareLinkId: null,
  historyVisibleFrom: null,
  permissions: null,
  anonymousSession: null,
  user: { role: 'USER' },
});

function harness(overrides: { authenticated?: boolean; member?: boolean; allowed?: boolean; closed?: boolean } = {}) {
  const created: Record<string, unknown>[] = [];
  const broadcasts: unknown[] = [];
  const deliveries: { recipients: readonly { id: string }[]; unreadRecipients: readonly { id: string }[] }[] = [];
  const prisma = {
    conversation: {
      findUnique: async () => ({ id: CONV, identifier: 'mon-groupe', isActive: true, closedAt: overrides.closed ? NOW : null }),
      update: async () => ({}),
    },
    participant: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if (overrides.member === false) return null;
        if (where.userId === USER && where.conversationId === CONV) return { id: PARTICIPANT, displayName: 'Alice', nickname: null };
        if (where.id === PARTICIPANT && where.conversationId === CONV) {
          return { id: PARTICIPANT, userId: USER, displayName: 'Alice', nickname: null, user: { username: 'alice' } };
        }
        return null;
      },
      // #23478 — l'audience de l'avis lit la TABLE. Un double qui ne porte que
      // `findFirst` faisait jeter cette lecture, le `catch` rendait `[]`, et
      // l'avis était « remis » à PERSONNE sous un témoin vert — il n'assertait
      // que le nombre d'appels à `deliver`, jamais les destinataires.
      findMany: async () => [audienceRow(PARTICIPANT, USER), audienceRow(SENDER, SENDER_USER)],
    },
    message: {
      findMany: async () => [
        {
          id: FLAME,
          conversationId: CONV,
          createdAt: new Date('2026-10-07T11:58:00Z'),
          deletedAt: null,
          senderId: SENDER,
          isViewOnce: false,
          isBlurred: false,
          effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL,
          ephemeralDuration: 60,
          expiresAt: null,
          attachments: [],
        },
      ],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { ...data, id: 'sys-1', createdAt: NOW };
        created.push(row);
        return row;
      },
    },
    messageStatusEntry: {
      // #23409 — l'entrée d'écran est relevée en UNE lecture pour la
      // déclaration entière. Un double qui ne porte que `findFirst` rend une
      // preuve VIDE, donc un ack de SUCCÈS à zéro avis : c'est ce que ce double
      // a fait pendant la première rédaction du lot.
      findMany: async ({ where }: { where: { messageId: { in: readonly string[] } } }) =>
        where.messageId.in.map((messageId) => ({ messageId, readAt: NOW, viewedOnceAt: null, ephemeralExpiresAt: null })),
    },
    // Le masquage personnel et les retraits de vue : vides, mais LUS — sans
    // eux, leur lecture tombe et l'audience se réduit aux deux intéressés par
    // un chemin d'erreur, ce que le témoin ci-dessous ne distinguerait pas.
    userConversationPreferences: { findMany: async () => [] },
    userMessageDeletion: { findMany: async () => [] },
  } as unknown as PrismaClient;

  const keys = new Set<string>();
  const deps: ContentCaptureHandlerDeps = {
    prisma,
    socketToUser: new Map(overrides.authenticated === false ? [] : [['socket-1', USER]]),
    connectedUsers: new Map([[USER, socketUser]]),
    deliver: async ({ message, recipients, unreadRecipients }) => {
      broadcasts.push(message);
      deliveries.push({ recipients, unreadRecipients });
    },
    dedup: {
      setnx: async (key) => (keys.has(key) ? false : (keys.add(key), true)),
      del: async (key) => {
        keys.delete(key);
      },
      get: async () => null,
      set: async () => undefined,
    },
    limiter: {
      checkLimit: async () => overrides.allowed ?? true,
      // #23402 — la déclaration passe désormais par `spend` : le verdict se
      // pilote sur les DEUX, sans quoi le témoin de refus deviendrait inerte.
      ...limiterSpendPortFrom({ allowed: () => overrides.allowed ?? true }),
    },
    // #23409 — la forme ENSEMBLISTE : `readerMayReadMessages` rend l'ensemble
    // des identifiants lisibles, jamais un booléen.
    mayRead: async (_prisma, { messages }) => new Set(messages.map((message) => message.id)),
    now: () => NOW,
  };
  return { deps, created, broadcasts, deliveries };
}

const payload = (overrides: Record<string, unknown> = {}) => ({
  conversationId: 'mon-groupe',
  messageIds: [FLAME],
  kind: 'screenshot',
  captureId: 'capture-0001',
  ...overrides,
});

describe('handleContentCapture', () => {
  it('annonce la capture, résout l’identifiant lisible de la conversation et rend les messages annoncés', async () => {
    const h = harness();
    const ack = await handleContentCapture('socket-1', payload(), h.deps);
    expect(ack).toEqual({ success: true, data: { noticedMessageIds: [FLAME] } });
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({ conversationId: CONV, senderId: PARTICIPANT, messageType: 'system' });
    expect(h.broadcasts).toHaveLength(1);
  });

  it('porte l’avis à l’auteur du message capturé, et c’est à LUI que le non-lu compte (#23478)', async () => {
    const h = harness();
    await handleContentCapture('socket-1', payload(), h.deps);
    expect(h.deliveries).toHaveLength(1);
    expect(h.deliveries[0].recipients.map((r) => r.id).sort()).toEqual([PARTICIPANT, SENDER].sort());
    expect(h.deliveries[0].unreadRecipients.map((r) => r.id)).toEqual([SENDER]);
  });

  it('relaie la durée d’un enregistrement déclarée par le socket (#18830)', async () => {
    const h = harness();
    await handleContentCapture('socket-1', payload({ kind: 'recording', recordingSeconds: 42 }), h.deps);
    expect(h.created[0]).toMatchObject({ metadata: expect.objectContaining({ captureKind: 'recording', recordedSeconds: 42 }) });
  });

  it('refuse un socket non authentifié', async () => {
    const h = harness({ authenticated: false });
    expect(await handleContentCapture('socket-1', payload(), h.deps)).toMatchObject({ success: false, code: 'UNAUTHENTICATED' });
    expect(h.created).toHaveLength(0);
  });

  it('refuse une charge invalide', async () => {
    const h = harness();
    expect(await handleContentCapture('socket-1', payload({ kind: 'photo' }), h.deps)).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(await handleContentCapture('socket-1', undefined, h.deps)).toMatchObject({ success: false });
    expect(h.created).toHaveLength(0);
  });

  it('refuse un appelant qui n’est pas participant', async () => {
    const h = harness({ member: false });
    expect(await handleContentCapture('socket-1', payload(), h.deps)).toMatchObject({ success: false, code: 'NOT_A_PARTICIPANT' });
    expect(h.created).toHaveLength(0);
  });

  it('refuse dans une conversation close', async () => {
    const h = harness({ closed: true });
    expect(await handleContentCapture('socket-1', payload(), h.deps)).toMatchObject({ success: false, code: 'CONVERSATION_CLOSED' });
    expect(h.created).toHaveLength(0);
  });

  it('rend le refus de débit PARTAGÉ quand le budget est épuisé', async () => {
    const h = harness({ allowed: false });
    expect(await handleContentCapture('socket-1', payload(), h.deps)).toEqual({
      success: false,
      error: RATE_LIMIT_REFUSAL_MESSAGE,
      code: 'RATE_LIMITED',
    });
  });
});

describe('listenContentCapture', () => {
  it('écoute message:capture-detected et répond par l’accusé', async () => {
    const h = harness();
    const listeners = new Map<string, (data: unknown, callback?: (ack: ContentCaptureAck) => void) => void>();
    const socket = {
      id: 'socket-1',
      on: (event: string, listener: (data: unknown, callback?: (ack: ContentCaptureAck) => void) => void) => {
        listeners.set(event, listener);
      },
    } as unknown as MeeshySocket;

    listenContentCapture(socket, h.deps);
    const ack = await new Promise<ContentCaptureAck>((resolve) =>
      listeners.get(CLIENT_EVENTS.MESSAGE_CAPTURE_DETECTED)?.(payload(), resolve),
    );
    expect(ack).toEqual({ success: true, data: { noticedMessageIds: [FLAME] } });
  });
});
