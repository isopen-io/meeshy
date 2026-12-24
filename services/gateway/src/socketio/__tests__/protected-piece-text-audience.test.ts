/**
 * Le texte d'un vocal protégé ne part qu'aux lecteurs qui l'ont ouvert (#21818).
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

// Ses doubles se posent AVANT le chargement du manager.
import { getIoState } from './helpers/message-new-parity-mocks';
import { matchesMongoWhere } from '../../__tests__/helpers/mongo-where';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makePrisma, makeTranslationService } from './helpers/message-new-parity-fixtures';

const CONV = 'cccccccccccccccccccccccc';
const MSG = 'dddddddddddddddddddddddd';
const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };

const member = (name: string) => ({
  id: `p-${name}`, userId: `u-${name}`, isActive: true, conversationId: CONV, role: 'member', joinedAt: new Date(0),
  shareLinkId: null, historyVisibleFrom: null, permissions: null, anonymousSession: null, user: { role: 'USER' },
});
const MEMBERS = ['author', 'opener', 'waiting'].map(member);

const UPDATED = SERVER_EVENTS.MESSAGE_ATTACHMENT_UPDATED;
const EVENTS = [
  ['transcription', SERVER_EVENTS.TRANSCRIPTION_READY, '_handleTranscriptionReady', { transcription: { id: 't', text: 'un texte', language: 'fr', segments: [] } }],
  ['traduction', SERVER_EVENTS.AUDIO_TRANSLATION_READY, '_handleAudioTranslationReady', { language: 'en', translatedAudio: { transcription: 'a text', url: 'https://cdn/en.mp3' } }],
] as const;

type Emission = { readonly rooms: readonly string[]; readonly event: string };
const FAILURE = { error: 'panne' };
const TEXT_ONLY = { language: 'en', translatedAudio: { transcription: 'a text', url: '' } };

const payloads: unknown[] = [];

const runHandler = async (handler: string, payload: object, carrier: Record<string, unknown>, opened: readonly string[] = [], failing = false): Promise<readonly Emission[]> => {
  const sent: Emission[] = [];
  const roomsOf = (room: string | readonly string[]) => (typeof room === 'string' ? [room] : [...room]);
  const chain = (rooms: readonly string[]): any => ({
    to: (room: string | string[]) => chain([...rooms, ...roomsOf(room)]),
    except: (room: string | string[]) => chain(rooms.filter((known) => !roomsOf(room).includes(known))),
    emit: (name: string, data: unknown) => { sent.push({ rooms, event: name }); payloads.push(data); },
  });
  getIoState().to.mockImplementation(((room: string | string[]) => chain(roomsOf(room))) as never);

  const prisma = makePrisma() as any;
  const message = { ...PLAIN, id: MSG, conversationId: CONV, senderId: 'p-author', createdAt: new Date(), expiresAt: null, deletedAt: null, ephemeralDuration: null, ...carrier };
  prisma.message.findUnique = jest.fn(async () => ({ ...message, attachments: [PLAIN] }));
  prisma.messageAttachment.findUnique = jest.fn(async () => ({ ...PLAIN, id: 'a', messageId: MSG, mimeType: 'audio/mp4', fileUrl: '/f/a.m4a', transcription: { text: 'un texte' }, translations: { en: { type: 'audio', transcription: 'a text' } }, message }));
  prisma.participant.findMany = jest.fn(async ({ where }: any) => MEMBERS.filter((row) => matchesMongoWhere(row, where)));
  prisma.conversationShareLink = { findMany: jest.fn(async () => []) };
  prisma.attachmentStatusEntry = {
    findMany: jest.fn(async () => {
      if (failing) throw new Error('injoignable');
      return opened.map((participantId) => ({ participantId }));
    }),
  };
  prisma.messageStatusEntry = { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) };
  const manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
  await manager.initialize();
  sent.length = 0;
  payloads.length = 0;
  await (manager as any)[handler]({ taskId: 't', messageId: MSG, attachmentId: 'a', ...payload });
  return sent;
};

beforeEach(() => {
  jest.clearAllMocks();
  getIoState().sockets.sockets.clear();
  getIoState().sockets.adapter.rooms.clear();
});

const toReaders = (names: readonly string[]) => names.map((name) => ({ event: UPDATED, rooms: [ROOMS.user(`u-${name}`)] }));

describe.each(EVENTS)('la %s d’un vocal', (_name, event, handler, payload) => {
  const run = (...world: [Record<string, unknown>, (readonly string[])?, boolean?]) => runHandler(handler, payload, ...world);

  it('ordinaire part à la conversation', async () => {
    const sent = (await run({})).filter((emission) => emission.event === event);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.rooms).toContain(ROOMS.conversation(CONV));
  });

  it('flouté ne part qu’à son auteur et à qui l’a ouvert', async () => {
    await expect(run({ isBlurred: true }, ['p-opener'])).resolves.toEqual([
      { event, rooms: [ROOMS.user('u-author'), ROOMS.user('u-opener')] },
      ...toReaders(['author', 'opener']),
    ]);
    expect(payloads.at(-1)).toMatchObject({ attachmentId: 'a', attachment: { transcription: { text: 'un texte' }, translations: { en: { transcription: 'a text' } } } });
  });

  it('éphémère pas encore ouvert ne part qu’à son auteur', async () => {
    await expect(run({ expiresAt: new Date(Date.now() + 60_000) })).resolves.toEqual([{ event, rooms: [ROOMS.user('u-author')] }, ...toReaders(['author'])]);
  });

  it.each([
    ['de bout en bout', { encryptionMode: 'e2ee', isEncrypted: true }],
    ['supprimé', { deletedAt: new Date() }],
  ])('%s ne part à personne', async (_nature, carrier) => {
    await expect(run({ isBlurred: true, ...carrier }, ['p-opener'])).resolves.toEqual([]);
  });

  it('flouté ne part à personne quand les ouvertures sont illisibles', async () => {
    await expect(run({ isBlurred: true }, ['p-opener'], true)).resolves.toEqual([]);
  });
});

describe('une traduction sans piste audio', () => {
  it('flouté : arrive à qui l’a ouvert, par la pièce enrichie', async () => {
    await expect(runHandler('_handleAudioTranslationReady', TEXT_ONLY, { isBlurred: true }, ['p-opener'])).resolves.toEqual(toReaders(['author', 'opener']));
  });
});

describe.each([
  ['transcription', '_handleTranscriptionFailed', SERVER_EVENTS.TRANSCRIPTION_FAILED],
  ['traduction', '_handleAudioTranslationFailed', SERVER_EVENTS.AUDIO_TRANSLATION_FAILED],
] as const)('l’échec d’une %s', (_name, handler, event) => {
  it('ordinaire s’annonce à la conversation, avec sa cause', async () => {
    const sent = await runHandler(handler, { ...FAILURE, errorCode: 'E' }, {});
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event, rooms: expect.arrayContaining([ROOMS.conversation(CONV)]) });
    expect(payloads).toEqual([{ taskId: 't', messageId: MSG, attachmentId: 'a', conversationId: CONV, error: 'panne', errorCode: 'E' }]);
  });

  it('d’un vocal flouté ne s’annonce qu’à qui l’a ouvert', async () => {
    await expect(runHandler(handler, FAILURE, { isBlurred: true }, ['p-opener'])).resolves.toEqual([
      { event, rooms: [ROOMS.user('u-author'), ROOMS.user('u-opener')] },
    ]);
  });
});
