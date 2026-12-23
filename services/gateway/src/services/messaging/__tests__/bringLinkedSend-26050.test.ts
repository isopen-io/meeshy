/**
 * #26050 — le vrai `MessagingService` : ce qu'un message qui nomme un Bring écrit, diffuse, notifie, et ce que sa réponse
 * laisse voir. Banc : `e2ee-send-harness.ts`.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach } from '@jest/globals';
import type { MessageRequest } from '@meeshy/shared/types';
import { LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';

jest.mock('../../message-translation/MessageTranslationService', () => ({
  MessageTranslationService: jest.fn().mockImplementation(() => ({ handleNewMessage: jest.fn() })),
}));
jest.mock('../../ConversationStatsService', () => ({ conversationStatsService: { updateOnNewMessage: jest.fn() } }));
jest.mock('../../ConversationMessageStatsService', () => ({
  ...(jest.requireActual('../../ConversationMessageStatsService') as object),
  conversationMessageStatsService: { onNewMessage: jest.fn(async () => undefined) },
}));
jest.mock('../../TrackingLinkService', () => ({
  TrackingLinkService: jest.fn().mockImplementation(() => ({
    findExistingTrackingLink: jest.fn(async () => null),
    createTrackingLink: jest.fn(async () => ({ token: 'abc123' })),
    processExplicitLinksInContent: jest.fn(async ({ content }: { content: string }) => ({ processedContent: content, trackingLinks: [] })),
    collectContentTrackingLinks: jest.fn(async () => []),
  })),
}));
jest.mock('../../MentionService', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../MentionService'),
  MentionService: jest.fn().mockImplementation(() => ({
    extractMentions: jest.fn().mockReturnValue([]),
    extractMentionsWithParticipants: jest.fn().mockReturnValue([]),
    resolveUsernames: jest.fn(async () => new Map()),
    validateMentionPermissions: jest.fn(async () => ({ isValid: true, validUserIds: [], invalidUsernames: [], errors: [] })),
    createMentions: jest.fn(async () => undefined),
  })),
}));
jest.mock('../../MessageReadStatusService', () => ({
  MessageReadStatusService: jest.fn().mockImplementation(() => ({ markMessagesAsRead: jest.fn(async () => undefined), getUnreadCount: jest.fn(async () => 0) })),
}));
const mockCache: { store: unknown } = { store: null };
jest.mock('../../CacheStore', () => ({
  ...(jest.requireActual('../../CacheStore') as Record<string, unknown>),
  getCacheStore: () => mockCache.store,
}));
jest.mock('../../bring/bringLaw', () => ({
  ...(jest.requireActual('../../bring/bringLaw') as Record<string, unknown>),
  judge: jest.fn(async () => ({ ok: true })),
  receptionPrefs: jest.fn(async () => ({ showPreview: true })),
}));
jest.mock('../../../utils/logger', () => ({ logger: { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { maskedReadersOf } from '../../../socketio/maskedReaders';
import { memCache } from '../../../__tests__/helpers/bring-world';
import { rememberLinkable } from '../../bring/bringSendLink';
import { createSendHarness, ALICE, ALICE_PARTICIPANT, ALICE_SESSION, BOB, CONVERSATION } from './e2ee-send-harness';

const BRING = '0123456789abcdef01234567';
const cid = (n: number) => `cid_00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
const sealed = (extra: object, n = 1) => ({
  conversationId: CONVERSATION, content: '', clientMessageId: cid(n), ...extra,
  encryptedPayload: {
    ciphertext: LIBSIGNAL_PROTOCOL, mode: 'e2ee', protocol: LIBSIGNAL_PROTOCOL, senderDeviceId: 1, regimeEpoch: 0,
    relay: {
      protocol: LIBSIGNAL_PROTOCOL, senderDeviceId: 1, sessionId: ALICE_SESSION, unapprovedOwnDevices: [],
      envelopes: [{ userId: BOB, deviceId: 1, registrationId: 222, type: 3, body: Buffer.from('opaque').toString('base64') }],
    },
  },
}) as unknown as MessageRequest;

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function scene({ from = ALICE, to = BOB, blocked = false, unheard = false } = {}) {
  const cache = memCache();
  mockCache.store = cache;
  await rememberLinkable(cache, { bringId: BRING, fromUserId: from, toUserId: to, ...(unheard ? { unheard: true as const } : {}) });
  const notes: Record<string, unknown>[] = [];
  const others: string[] = [];
  const notifications = new Proxy({}, {
    get: (_target, key) => key === 'createNotification'
      ? async (note: Record<string, unknown>) => { notes.push(note); return {}; }
      : async () => { others.push(String(key)); return []; },
  });
  const h = createSendHarness({
    encryptionMode: 'e2ee', blocked, notifications,
    envelopeCreateMany: async (args, write) => {
      if ((args as { data: unknown[] }).data.length === 0) throw new Error('an array of documents must be non-empty');
      return write(args);
    },
  });
  const send = async (request: MessageRequest) => {
    const response = await h.service.handleMessage(request, ALICE_PARTICIPANT);
    await settle();
    return response;
  };
  return { ...h, cache, notes, others, send };
}

const shared = (writes: readonly unknown[]) => (writes as { delegate: string; op: string }[]).filter(({ delegate, op }) => delegate === 'conversation' && op.startsWith('update'));
const ownClock = (writes: readonly unknown[]) => (writes as { delegate: string }[]).filter(({ delegate }) => delegate === 'ownConversationClock');

describe('#26050 — chiffré de bout en bout', () => {
  beforeEach(() => jest.clearAllMocks());

  it('la bulle de départ porte l’indicateur sans phrase, et ne notifie personne', async () => {
    const s = await scene();
    expect((await s.send(sealed({ bringSent: BRING }))).success).toBe(true);
    expect(s.messages[0].metadata).toEqual({ kind: 'bring', bringId: BRING, direction: 'sent' });
    expect(s.messages[0].userDeletions).toBeUndefined();
    expect(s.store.collections.MessageEnvelope.rows).toHaveLength(1);
    expect(shared(s.writes)).not.toEqual([]);
    expect([s.notes, s.others]).toEqual([[], []]);
  });

  it('la réponse : une seule notification, sans contenu, qui ouvre la conversation', async () => {
    const s = await scene({ from: BOB, to: ALICE });
    await s.send(sealed({ bringReplyTo: BRING }));
    expect(s.messages[0].metadata).toEqual({ kind: 'bring', bringId: BRING, direction: 'reply' });
    expect(s.notes).toHaveLength(1);
    expect(s.notes[0]).toMatchObject({ userId: BOB, type: 'wellbeing_answered', context: { conversationId: CONVERSATION }, metadata: { action: 'view_conversation', bringId: BRING } });
    expect(s.notes[0].metadata).not.toHaveProperty('reply');
    expect(s.notes[0].metadata).not.toHaveProperty('answer');
    expect(s.others).toEqual([]);
  });

  it('un message qui nomme un Bring inconnu part comme un message ordinaire', async () => {
    const s = await scene();
    expect((await s.send(sealed({ bringReplyTo: 'f'.repeat(24) }))).success).toBe(true);
    expect(s.messages[0].metadata ?? {}).not.toHaveProperty('kind');
    expect(s.notes).toEqual([]);
  });

  it('un client ne pose ni l’indicateur ni l’admission lui-même', async () => {
    const s = await scene();
    const forged = { bringId: BRING, direction: 'sent', fromUserId: ALICE, toUserId: BOB, hiddenFrom: BOB };
    await s.send(sealed({ bringLink: forged, metadata: { kind: 'bring', bringId: BRING, direction: 'reply', phrase: 'ok' } }));
    expect(s.messages[0].metadata ?? {}).not.toHaveProperty('kind');
    expect(s.messages[0].userDeletions).toBeUndefined();
  });
});

describe('#26050 — un blocage ne se devine pas', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([['bloqué', { blocked: true }], ['tenu dans le silence', { blocked: true, unheard: true }]])(
    '%s : la ligne naît masquée, rien ne part vers l’autre, rien ne bouge chez lui', async (_name, options) => {
      const s = await scene(options);
      const response = await s.send(sealed({ bringSent: BRING }));
      expect(response.success).toBe(true);
      expect(s.messages[0].userDeletions).toMatchObject({ create: { userId: BOB } });
      expect(s.store.collections.MessageEnvelope.rows).toEqual([]);
      expect(s.emitted).toEqual([]);
      expect(shared(s.writes)).toEqual([]);
      expect(ownClock(s.writes)).toHaveLength(1);
      expect([s.notes, s.others]).toEqual([[], []]);
      expect([...maskedReadersOf(response.data)]).toEqual([BOB]);
    });

  it('Bring seul coupé, sans blocage : le message arrive et se notifie comme un autre, l’expéditeur ne voit aucune différence', async () => {
    const heard = await scene();
    const visible = await heard.send(sealed({ bringSent: BRING }));
    const cut = await scene({ unheard: true });
    const response = await cut.send(sealed({ bringSent: BRING }));
    expect(cut.messages[0].userDeletions).toBeUndefined();
    expect(cut.store.collections.MessageEnvelope.rows).toHaveLength(1);
    expect(shared(cut.writes)).not.toEqual([]);
    expect(heard.others).toEqual([]);
    expect(cut.others).toEqual(['createMessageNotification']);
    const seen = ({ data }: { data?: unknown }) => { const served = JSON.parse(JSON.stringify(data)); return [Object.keys(served).sort(), served.metadata]; };
    expect(seen(response)).toEqual(seen(visible));
  });

  it('la réponse a les mêmes champs que celle d’une bulle visible', async () => {
    const visible = await (await scene()).send(sealed({ bringSent: BRING }));
    const masked = await (await scene({ blocked: true, unheard: true })).send(sealed({ bringSent: BRING }));
    const fields = (response: { data?: unknown }) => Object.keys(JSON.parse(JSON.stringify(response.data))).filter((key) => key !== 'userDeletions').sort();
    expect(fields(masked)).toEqual(fields(visible));
    expect(JSON.parse(JSON.stringify(masked.data)).metadata).toEqual(JSON.parse(JSON.stringify(visible.data)).metadata);
  });

  it('un second message sous blocage est refusé par le service, sans rien écrire', async () => {
    const s = await scene({ blocked: true });
    await s.send(sealed({ bringSent: BRING }, 1));
    const second = await s.send(sealed({ bringSent: BRING }, 2));
    expect(second).toMatchObject({ success: false, code: 'USER_BLOCKED' });
    expect(s.messages).toHaveLength(1);
  });
});
