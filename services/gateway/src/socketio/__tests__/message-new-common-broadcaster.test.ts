/**
 * Le diffuseur commun (`newMessage/broadcastNewMessage.ts`, #26576) dans trois situations que la parité des deux
 * chemins ne regarde pas : le filtre par langue allumé, et une lecture des participants qui tombe.
 *
 * Le filtre, la composition et la mise en forme des traductions sont les VRAIS : ce que le harnais en double est
 * rétabli ici.
 *
 * @jest-environment node
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import {
  makeTranslationService,
  makePrisma,
  makeContractMessage,
  seedParticipantsAlways,
  CONVERSATION_ID,
} from './helpers/message-new-parity-fixtures';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { transformTranslationsToArray } from '../../utils/translation-transformer';
import { filterMessagePayloadForLanguages } from '../utils/message-payload-filter';

type Play = (manager: any, message: unknown) => Promise<void>;
const PATHS: ReadonlyArray<readonly [string, Play]> = [
  ['WebSocket', (manager, message) => manager.messageHandler.broadcastNewMessage(message, CONVERSATION_ID)],
  ['REST', (manager, message) => manager.broadcastMessage(message, CONVERSATION_ID)],
];

const plainMessage = (overrides: Record<string, unknown> = {}) =>
  makeContractMessage({
    content: 'Bonjour',
    isEncrypted: false,
    encryptionMode: null,
    encryptedContent: null,
    encryptionMetadata: null,
    isViewOnce: false,
    maxViewOnceCount: null,
    forwardedFromId: null,
    forwardedFromConversationId: null,
    storyReplyToId: null,
    ...overrides,
  });

describe.each(PATHS)('le diffuseur commun, par le chemin %s', (_path, play) => {
  let manager: any;
  let prisma: any;
  let io: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    io = getIoState();
    io.sockets.sockets.clear();
    io.sockets.adapter.rooms.clear();
    jest.mocked(transformTranslationsToArray).mockImplementation(
      jest.requireActual<typeof import('../../utils/translation-transformer')>('../../utils/translation-transformer')
        .transformTranslationsToArray);
    jest.mocked(filterMessagePayloadForLanguages).mockImplementation(
      jest.requireActual<typeof import('../utils/message-payload-filter')>('../utils/message-payload-filter')
        .filterMessagePayloadForLanguages);
    prisma = makePrisma();
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
  });

  afterEach(() => {
    delete process.env.SOCKET_LANG_FILTER;
  });

  /** Chaque émission avec les adresses qui l'ont portée : `to(…)` précède toujours son `emit`. */
  const emitted = (event: string): Array<{ rooms: string[]; payload: any }> =>
    (io.toEmit.mock.calls as any[]).flatMap((call, index) => {
      if (call[0] !== event) return [];
      const order = io.toEmit.mock.invocationCallOrder[index];
      const last = (io.to.mock.invocationCallOrder as number[]).filter((at) => at < order).length - 1;
      return [{ rooms: [(io.to.mock.calls as any[])[last][0]].flat(), payload: call[1] }];
    });

  it('donne à chaque lecteur les traductions de SES langues, celles d’un invité `pt-BR` comprises', async () => {
    process.env.SOCKET_LANG_FILTER = 'true';
    io.sockets.adapter.rooms.set(ROOMS.conversation(CONVERSATION_ID), new Set(['s-inscrit', 's-invité']));
    manager.socketToUser.set('s-inscrit', 'peer-userId');
    manager.socketToUser.set('s-invité', 'guest-participantId');
    manager.connectedUsers.set('peer-userId', {
      id: 'peer-userId', socketId: 's-inscrit', isAnonymous: false, language: 'fr', resolvedLanguages: ['en'],
    });
    manager.connectedUsers.set('guest-participantId', {
      id: 'guest-participantId', socketId: 's-invité', isAnonymous: true, language: 'pt-BR',
    });
    const translations = Object.fromEntries(['en', 'pt', 'de'].map((language) =>
      [language, { text: `[${language}]`, translationModel: 'basic', createdAt: new Date('2026-08-22T10:00:01.000Z') }]));

    await play(manager, plainMessage({ translations }));

    const languagesFor = (socketId: string) =>
      emitted(SERVER_EVENTS.MESSAGE_NEW)
        .filter(({ rooms }) => rooms.includes(socketId))
        .map(({ payload }) => payload.translations.map((t: { targetLanguage: string }) => t.targetLanguage));
    expect(languagesFor('s-inscrit')).toEqual([['en']]);
    expect(languagesFor('s-invité')).toEqual([['pt']]);
  });

  it('relit les participants quand la lecture faite avant une réponse est tombée : la liste remonte quand même', async () => {
    seedParticipantsAlways(prisma);
    prisma.participant.findMany.mockRejectedValueOnce(new Error('lecture perdue'));

    await play(manager, plainMessage({
      replyToId: 'msg-cité',
      replyTo: { id: 'msg-cité', content: 'avant', senderId: 'peer-participantId', createdAt: new Date('2026-08-22T09:00:00.000Z') },
    }));

    expect(emitted(SERVER_EVENTS.CONVERSATION_UPDATED).flatMap(({ rooms }) => rooms))
      .toEqual(expect.arrayContaining([ROOMS.user('peer-userId')]));
  });

  it('n’envoie pas de pastille à qui a le message masqué, même par la requête de secours', async () => {
    prisma.userMessageDeletion.findMany.mockResolvedValue([{ userId: 'peer-userId' }]);
    prisma.participant.findMany.mockImplementation(async (args: any) => {
      if (args?.select?.user) throw new Error('lecture perdue');
      return [
        { id: 'sender-participantId', userId: 'sender-userId', joinedAt: new Date('2026-01-01') },
        { id: 'peer-participantId', userId: 'peer-userId', joinedAt: new Date('2026-01-01') },
        { id: 'other-participantId', userId: 'other-userId', joinedAt: new Date('2026-01-01') },
      ];
    });

    await play(manager, plainMessage({ userDeletions: [{ userId: 'peer-userId' }] }));

    const rooms = emitted(SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED).flatMap((emission) => emission.rooms);
    expect(rooms).toContain(ROOMS.user('other-userId'));
    expect(rooms).not.toContain(ROOMS.user('peer-userId'));
  });
});
