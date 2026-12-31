/**
 * Le même message part avec la même charge, qu'il soit envoyé par le socket ou par REST (#26466).
 *
 * `message-new-producer-parity.test.ts` gardait les CLÉS, avec une liste d'écarts admis : un transfert envoyé par REST
 * arrivait sans son origine, une mention sans son nom, un lien sans son suivi, jusqu'au rechargement. Ici chaque
 * émission est comparée telle qu'elle voyage : salles, exclus et charge entière.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { getIoState } from './helpers/message-new-parity-mocks';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { CONVERSATION_ID, makeAttachmentRow, makeContractMessage, makePrisma, makeTranslationService, seedParticipantsAlways } from './helpers/message-new-parity-fixtures';
import type * as MentionModule from '../../services/MentionService';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';

type Emission = { readonly rooms: readonly string[]; readonly except: readonly string[]; readonly payload: Record<string, unknown> };

/** Deux champs restent à REST seul : l'enveloppe brute et l'alias du texte, que le socket ne porte pas (en-tête de `_broadcastNewMessage`). */
const REST_ONLY = ['metadata', 'originalContent'];
const SOURCE = { id: 'msg-forwarded-source', content: 'le message d’origine', senderId: 'auteur-participant', messageType: 'text',
  createdAt: new Date('2026-08-20T10:00:00.000Z'), metadata: { location: { latitude: 4.05, longitude: 9.7 } },
  sender: { id: 'auteur-participant', userId: 'auteur-userId', displayName: 'Origine', avatar: null, type: 'user' }, attachments: [] };
const SOURCE_CONVERSATION = { id: 'conv-forwarded-source', title: 'Le groupe source', identifier: 'source', type: 'group', avatar: null };

const plain = { content: 'bonjour', isEncrypted: false, encryptionMode: null, encryptedContent: null, encryptionMetadata: null, isViewOnce: false,
  maxViewOnceCount: null, forwardedFromId: null, forwardedFromConversationId: null, storyReplyToId: null };
const quoted = (more: Record<string, unknown> = {}) => ({
  id: 'msg-cite-000000000', conversationId: CONVERSATION_ID, senderId: 'peer-participantId', content: 'on se voit où ?', originalLanguage: 'fr', messageType: 'text',
  createdAt: new Date('2026-08-22T09:59:00.000Z'), updatedAt: new Date('2026-08-22T09:59:30.000Z'), isEdited: true, deletedAt: null, isViewOnce: false, isBlurred: false,
  isEncrypted: false, effectFlags: 0, metadata: { location: { latitude: 4.05, longitude: 9.7 } }, translations: { en: { text: 'where do we meet?', translationModel: 'basic' } },
  attachments: [], replyToId: 'msg-cite-par-le-cite',
  sender: { id: 'peer-participantId', userId: 'peer-userId', displayName: 'Bob', nickname: 'Bobby', avatar: null, type: 'user',
    user: { id: 'peer-userId', username: 'bob', displayName: 'Bob', firstName: 'Bob', lastName: 'Li', avatar: null } }, ...more });

const MESSAGES: Readonly<Record<string, Record<string, unknown>>> = {
  'un message chiffré qui porte chaque famille du contrat': {},
  'un message simple': plain,
  'un message qui nomme quelqu’un': { ...plain, content: 'viens @bob', validatedMentions: ['bob'] },
  'un message avec un lien suivi': { ...plain, content: 'https://meeshy.me/a', metadata: { trackingLinks: [{ url: 'https://meeshy.me/a', token: 'abc' }] } },
  'un lieu partagé': { ...plain, metadata: { location: { latitude: 4.05, longitude: 9.7, name: 'Douala' } } },
  'une position en direct': { ...plain, metadata: { location: { latitude: 4.05, longitude: 9.7 }, liveLocation: { durationMinutes: 15, startedAt: '2026-08-22T10:00:00.000Z', expiresAt: '2026-08-22T10:15:00.000Z' } } },
  'un transfert': { ...plain, forwardedFromId: SOURCE.id, forwardedFromConversationId: SOURCE_CONVERSATION.id, attachments: [makeAttachmentRow({ isForwarded: true })] },
  'une réponse': { ...plain, replyToId: 'msg-cite-000000000', replyTo: quoted() },
  'une réponse à un message chiffré de bout en bout': {
    ...plain, replyToId: 'msg-cite-000000000', replyTo: quoted({ content: '', isEncrypted: true, encryptionMode: 'e2ee', encryptedContent: 'Y2l0w6k=', encryptionMetadata: { iv: 'aXY=' } }) },
  'une réponse à un message dont l’auteur est parti': { ...plain, replyToId: 'msg-cite-000000000', replyTo: quoted({ sender: null }) },
  'une réponse à une story': { ...plain, storyReplyToId: 'post-999999999999',
    metadata: { postReplyTo: { id: 'post-999999999999', type: 'STORY', authorId: 'auteur-userId', authorName: 'Origine', content: 'ma story' } } },
};

/** Ce que chaque message fait arriver. Les deux chemins composent au même endroit : un champ perdu des deux côtés resterait égal. */
const ARRIVES: Readonly<Record<string, Record<string, unknown>>> = {
  'un message qui nomme quelqu’un': { mentionedUsers: [expect.objectContaining({ userId: 'peer-userId', username: 'bob' })] },
  'un message avec un lien suivi': { trackingLinks: [{ url: 'https://meeshy.me/a', token: 'abc' }] },
  'un lieu partagé': { location: expect.objectContaining({ latitude: 4.05, longitude: 9.7, name: 'Douala' }), locationKind: 'fixed' },
  'une position en direct': { location: expect.objectContaining({ latitude: 4.05 }), locationKind: 'live' },
  'un transfert': {
    forwardedFrom: expect.objectContaining({ id: SOURCE.id, content: 'le message d’origine', location: expect.objectContaining({ latitude: 4.05 }) }),
    forwardedFromConversation: expect.objectContaining({ title: 'Le groupe source' }) },
  'une réponse': { replyTo: expect.objectContaining({ id: 'msg-cite-000000000', content: 'on se voit où ?', location: expect.objectContaining({ latitude: 4.05 }),
    sender: expect.objectContaining({ displayName: 'Bobby', username: 'bob' }) }) },
  'une réponse à une story': { postReplyTo: expect.objectContaining({ id: 'post-999999999999', authorName: 'Origine' }) },
};

describe('message:new part avec la même charge par les deux chemins d’envoi', () => {
  let manager: any;
  let prisma: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    clearPrivacyPreferencesCache();
    prisma = makePrisma();
    seedParticipantsAlways(prisma);
    prisma.message.findUnique.mockImplementation(async ({ where }: any) => (where.id === SOURCE.id ? SOURCE : null));
    prisma.conversation.findUnique.mockImplementation(async ({ where }: any) => (where.id === SOURCE_CONVERSATION.id ? SOURCE_CONVERSATION : null));
    prisma.userPreference = { findMany: jest.fn(async () => []) };
    prisma.userPreferences = { findMany: jest.fn(async () => []) };
    jest.spyOn(jest.requireMock<typeof MentionModule>('../../services/MentionService'), 'resolveMentionedUsers').mockImplementation(async (_prisma, texts) =>
      (texts.some((text) => text?.includes('@bob')) ? [{ userId: 'peer-userId', username: 'bob', displayName: 'Bob', avatar: null }] : []) as never);
    manager = new MeeshySocketIOManager({} as any, prisma, makeTranslationService() as any);
    await manager.initialize();
  });

  const emitted = async (send: () => Promise<void>): Promise<readonly Emission[]> => {
    const sent: Array<Emission & { readonly event: string }> = [];
    const operator = (rooms: readonly string[], except: readonly string[]): any => ({
      to: (room: string | string[]) => operator([...rooms, room].flat(), except),
      except: (room: string | string[]) => operator(rooms, [...except, room].flat()),
      emit: (event: string, payload: Record<string, unknown>) => sent.push({ event, rooms, except: [...except].sort(), payload: JSON.parse(JSON.stringify(payload)) }),
    });
    (getIoState().to as any).mockImplementation((room: string | string[]) => operator([room].flat(), []));
    await send();
    return sent.filter(({ event }) => event === SERVER_EVENTS.MESSAGE_NEW).map(({ rooms, except, payload }) => ({ rooms, except, payload }));
  };
  const bySocket = (message: unknown) => emitted(() => manager.messageHandler.broadcastNewMessage(message, CONVERSATION_ID));
  const byRest = (message: unknown) => emitted(() => manager.broadcastMessage(message, CONVERSATION_ID));
  const common = (emissions: readonly Emission[]) => emissions.map((emission) => ({
    ...emission, payload: Object.fromEntries(Object.entries(emission.payload).filter(([key]) => !REST_ONLY.includes(key))) }));

  it.each(Object.entries(MESSAGES))('%s', async (name, more) => {
    const message = makeContractMessage(more);

    const socket = await bySocket(message);
    const rest = await byRest(message);

    expect(socket.length).toBeGreaterThan(0);
    socket.forEach(({ payload }) => expect(payload).toMatchObject(ARRIVES[name] ?? { content: message.content }));
    expect(common(rest)).toEqual(socket);
  });

  it.each([
    ['l’auteur du transfert', 'sender-userId'],
    ['un lecteur', 'peer-userId'],
  ])('un transfert, quand %s a retiré la provenance', async (_name, refusing) => {
    prisma.userPreferences.findMany.mockImplementation(async () => [{ userId: refusing, privacy: { showForwardSource: false } }]);
    const message = makeContractMessage(MESSAGES['un transfert']);

    const socket = await bySocket(message);
    clearPrivacyPreferencesCache();
    const rest = await byRest(message);

    expect(common(rest)).toEqual(socket);
    const toReader = rest.filter(({ rooms, except }) => rooms.includes('user:peer-userId') || (rooms.includes(`conversation:${CONVERSATION_ID}`) && !except.includes('user:peer-userId')));
    expect(toReader.length).toBeGreaterThan(0);
    expect(JSON.stringify(toReader)).not.toContain('Le groupe source');
  });
});
