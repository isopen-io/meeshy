/**
 * #26042 — l'audience d'un message exclut quiconque l'a en `UserMessageDeletion`, pour TOUTE sortie : la ligne d'un
 * Bring fantôme naît masquée à la personne qui a bloqué, et aucun geste de son auteur (modifier, retirer, épingler,
 * réagir, traduire, mentionner) ne doit la lui faire parvenir.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { broadcastMessageMutation } from '../broadcastMessageMutation';
import { broadcastReactionMutation } from '../broadcastReactionMutation';
import { broadcastAttachmentDeleted } from '../broadcastAttachmentDeleted';
import { emitMessageDeletedToAudience } from '../emitMessageDeletedToAudience';
import { emitConversationActivityUpdate } from '../emitConversationActivityUpdate';
import { messageReadership } from '../editedAudience';
import { enqueueForOfflineParticipants } from '../offlineParticipantQueue';

const CONV = '507f1f77bcf86cd799439011';
const MSG = '507f1f77bcf86cd799439022';
const AUTHOR = { id: 'p-a', userId: 'u-a', isActive: true, bannedAt: null, joinedAt: new Date(0), user: null };
const BLOCKER = { id: 'p-b', userId: 'u-b', isActive: true, bannedAt: null, joinedAt: new Date(0), user: null };
const FRIEND = { id: 'p-c', userId: 'u-c', isActive: true, bannedAt: null, joinedAt: new Date(0), user: null };

type Emission = { readonly rooms: readonly string[]; readonly except: readonly string[]; readonly event: string; readonly payload: unknown };

function monde(opts: { masked?: readonly string[]; maskReadFails?: boolean; scanFails?: boolean } = {}) {
  const emissions: Emission[] = [];
  const queued: Array<Record<string, unknown>> = [];
  const target = (rooms: readonly string[], except: readonly string[]) => ({
    to: (more: string | string[]) => target([...rooms, ...[more].flat()], except),
    except: (out: string | string[]) => target(rooms, [...except, ...[out].flat()]),
    emit: (event: string, payload: unknown) => { emissions.push({ rooms, except, event, payload }); },
  });
  const io = { to: (rooms: string | string[]) => target([rooms].flat(), []) };
  const masked = opts.masked ?? ['u-b'];
  const prisma = {
    message: {
      findUnique: jest.fn(async () => {
        return { id: MSG, conversationId: CONV, createdAt: new Date('2026-12-23T10:00:00Z'), deletedAt: null, expiresAt: null, viewOnceBurnedAt: null, attachments: [], userDeletions: masked.map((userId) => ({ userId })) };
      }),
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
    },
    participant: {
      findMany: jest.fn(async (args: { where?: { OR?: unknown; AND?: unknown[] } }) => {
        if (opts.scanFails) throw new Error('db');
        return args.where?.AND?.length ? [] : [AUTHOR, BLOCKER, FRIEND];
      }),
    },
    conversationShareLink: { findMany: jest.fn(async () => []) },
    userMessageDeletion: { findMany: jest.fn(async () => { if (opts.maskReadFails) throw new Error('db'); return masked.map((userId) => ({ userId, messageId: MSG })); }) },
    userConversationPreferences: { findMany: jest.fn(async () => []) },
    messageStatusEntry: { findMany: jest.fn(async () => []) },
    conversation: { findUnique: jest.fn(async () => ({ lastReactionId: 'r1', activeCallId: null, lastMessageAt: new Date(), lastActivityAt: new Date() })) },
    reaction: { findUnique: jest.fn(async () => ({
      id: 'r1', emoji: '❤️', createdAt: new Date(), participantId: 'p-a', participant: { ...AUTHOR, displayName: 'A' },
      message: { id: MSG, senderId: 'p-a', createdAt: new Date(), deletedAt: null, content: 'SECRET', originalLanguage: 'fr', translations: null, sender: { userId: 'u-a' } },
    })) },
    callSession: { findUnique: jest.fn(async () => null) },
  };
  const manager = {
    getIO: () => io,
    enqueueOfflineMessageMutation: jest.fn(async (params: Record<string, unknown>) => { queued.push(params); }),
    enqueueOfflineReactionMutation: jest.fn(async () => undefined),
    emitUnreadCountsToRecipients: jest.fn(async () => undefined),
  };
  /** Les personnes que l'événement atteint : par leur room, ou par la room du fil qu'elles ont ouverte. */
  const reached = (event: string, userId: string): boolean =>
    emissions.some((e) => e.event === event && !e.except.includes(ROOMS.user(userId))
      && (e.rooms.includes(ROOMS.user(userId)) || e.rooms.includes(ROOMS.conversation(CONV))));
  return { prisma: prisma as never, manager: manager as never, io: io as never, emissions, queued, reached };
}

const mutate = (m: ReturnType<typeof monde>, eventType: string) =>
  broadcastMessageMutation({
    prisma: m.prisma, manager: m.manager, conversationId: CONV, actorUserId: 'u-a', messageId: MSG, eventType, atRest: false, authorId: 'p-a',
    payload: { id: MSG, messageId: MSG, conversationId: CONV, content: 'TEXTE LIBRE', deletedAt: '2026-12-23T10:00:00Z' },
  } as never);

describe('#26042 — aucun geste de l’auteur n’atteint qui a la ligne masquée', () => {
  it.each([
    ['edited', SERVER_EVENTS.MESSAGE_EDITED],
    ['deleted', SERVER_EVENTS.MESSAGE_DELETED],
    ['pinned', SERVER_EVENTS.MESSAGE_PINNED],
    ['unpinned', SERVER_EVENTS.MESSAGE_UNPINNED],
  ])('%s : l’auteur et les autres le reçoivent, pas lui', async (kind, event) => {
    const m = monde();
    await mutate(m, kind);
    expect([m.reached(event, 'u-a'), m.reached(event, 'u-c'), m.reached(event, 'u-b')]).toEqual([true, true, false]);
  });

  it('une modification ne l’attend pas non plus dans la file hors ligne', async () => {
    const m = monde();
    await mutate(m, 'edited');
    expect([...(m.queued[0].excludedQueueKeys as Set<string>)]).toEqual(['u-b']);
  });

  it('retrait par le socket, réaction, pièce retirée', async () => {
    const m = monde();
    await emitMessageDeletedToAudience({ io: m.io, prisma: m.prisma, conversationId: CONV, messageId: MSG, deletedAt: new Date(), onAudienceError: () => undefined, onEmitError: () => undefined } as never);
    await broadcastReactionMutation({ manager: m.manager, prisma: m.prisma, conversationId: CONV, actorParticipantId: 'p-a', eventType: 'reaction-added', messageId: MSG, emoji: '❤️', updatedByUserId: 'u-a', payload: { messageId: MSG } } as never);
    await broadcastAttachmentDeleted({ manager: m.manager, prisma: m.prisma, messageId: MSG, attachmentId: 'att', actorUserId: 'u-a' } as never);
    for (const event of [SERVER_EVENTS.MESSAGE_DELETED, SERVER_EVENTS.REACTION_ADDED, SERVER_EVENTS.ATTACHMENT_DELETED]) {
      expect([event, m.reached(event, 'u-a'), m.reached(event, 'u-b')]).toEqual([event, true, false]);
    }
  });

  it('une réaction ne touche pas sa ligne de liste : ni extrait, ni rang', async () => {
    const m = monde();
    await emitConversationActivityUpdate(m.prisma, m.io, { conversationId: CONV, updatedByUserId: 'u-a', reaction: true });
    expect([m.reached(SERVER_EVENTS.CONVERSATION_UPDATED, 'u-a'), m.reached(SERVER_EVENTS.CONVERSATION_UPDATED, 'u-b')]).toEqual([true, false]);
  });

  it('sans masque, l’adresse d’avant ne bouge pas : la room du fil et les rooms personnelles', async () => {
    const m = monde({ masked: [] });
    await mutate(m, 'pinned');
    expect(m.emissions.find((e) => e.event === SERVER_EVENTS.MESSAGE_PINNED)?.rooms).toEqual([ROOMS.conversation(CONV), ROOMS.user('u-a'), ROOMS.user('u-b'), ROOMS.user('u-c')]);
  });

  it('masque lu, participants illisibles : personne, jamais tout le serveur ni la room du fil', async () => {
    const m = monde({ scanFails: true });
    await mutate(m, 'pinned');
    const sent = m.emissions.filter((e) => e.event === SERVER_EVENTS.MESSAGE_PINNED);
    sent.forEach((e) => { expect(e.rooms.length).toBeGreaterThan(0); });
    expect(m.reached(SERVER_EVENTS.MESSAGE_PINNED, 'u-b')).toBe(false);
  });

  it('un masque illisible retient le CONTENU : ni direct, ni file', async () => {
    const m = monde({ maskReadFails: true });
    await mutate(m, 'edited');
    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.MESSAGE_EDITED)).toEqual([]);
    expect(m.queued).toEqual([]);
  });

  it('le lectorat, que lisent traduction, transcription, pièce jointe et mention, l’écarte', async () => {
    const m = monde();
    const readership = await messageReadership(m.prisma, CONV, MSG);
    expect(readership).toMatchObject({ kind: 'readers', rooms: [ROOMS.user('u-a'), ROOMS.user('u-c')] });
    expect(readership.kind === 'readers' && [...readership.excludedQueueKeys]).toEqual(['u-b']);
  });
});

describe('#26042 — la file hors ligne lit le masque elle-même', () => {
  const enqueue = async (eventType: string, extra: Record<string, unknown> = {}) => {
    const m = monde();
    const keys: string[] = [];
    await enqueueForOfflineParticipants(
      { deliveryQueue: { enqueue: async (key: string) => { keys.push(key); } }, prisma: m.prisma, connectedUsers: new Map() } as never,
      { conversationId: CONV, actorParticipantId: 'p-a', messageId: MSG, eventType, payload: {}, ...extra } as never,
    );
    return keys;
  };
  it.each(['new', 'edited', 'deleted', 'pinned', 'reaction-added'])('%s', async (eventType) => {
    expect(await enqueue(eventType)).toEqual(['u-c']);
  });
  it('même quand l’appelant fournit les participants', async () => {
    expect(await enqueue('new', { participants: [AUTHOR, BLOCKER, FRIEND] })).toEqual(['u-c']);
  });
});

describe('#26042 — la règle ne se contourne pas par un site neuf', () => {
  const SRC = join(__dirname, '..', '..');
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(join(dir, entry.name));
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [join(dir, entry.name)] : [];
  });
  const callersOf = (call: RegExp) => sources(SRC).filter((file) => call.test(readFileSync(file, 'utf8'))).map((file) => relative(SRC, file)).sort();

  it('chaque appel de `translationReaders` remet le masque', () => {
    const callers = callersOf(/await translationReaders\(/);
    expect(callers).toEqual(expect.arrayContaining(['socketio/editedAudience.ts']));
    expect(callersOf(/await translationReaders\([^;]*maskedReaders/)).toEqual(callers);
  });
});
