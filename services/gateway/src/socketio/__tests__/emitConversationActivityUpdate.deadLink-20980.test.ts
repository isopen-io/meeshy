/**
 * #20980 — l'extrait de `lastReaction` porte le TEXTE d'un message vers une room
 * PERSONNELLE, et cette lecture-ci n'interrogeait que `PARTICIPATION_VIVANTE`.
 *
 * C'est la famille de #20897 / #20909 sur l'émetteur que leurs énumérations
 * n'ont pas compté : on ne le trouve pas en cherchant « qui sert un APERÇU de
 * message ? », parce qu'il sert un extrait de RÉACTION — même charge, même room
 * personnelle, même texte, autre mot.
 *
 * Son jumeau `emitConversationPreviewUpdate` interroge la porte ; celui-ci ne la
 * citait pas une seule fois.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { emitConversationActivityUpdate } from '../emitConversationActivityUpdate';

type Emitted = { room: string; payload: Record<string, unknown> };

const makeIo = (sink: Emitted[]) => ({
  to: (room: string) => ({
    emit: (_event: string, payload: Record<string, unknown>) => {
      sink.push({ room, payload });
    },
  }),
});

const NOW_ISH = new Date('2026-11-29T12:00:00Z');
const REACTION_AT = new Date('2026-11-29T11:00:00Z');
const JOINED = new Date('2026-01-01T00:00:00Z');
const LINK = 'lll1';

const reactionRow = () => ({
  id: 'r1',
  emoji: '❤️',
  createdAt: REACTION_AT,
  participantId: 'p-alice',
  participant: { id: 'p-alice', userId: 'u-alice', displayName: 'Alice', user: null },
  message: {
    id: 'm1',
    senderId: 'p-alice',
    createdAt: new Date('2026-11-29T10:00:00Z'),
    deletedAt: null,
    content: 'Le code du coffre est 4521',
    originalLanguage: 'fr',
    translations: {},
    sender: { userId: 'u-alice' },
  },
});

/** Un membre ORDINAIRE : aucun lien d'entrée. */
const MEMBER = { id: 'p-member', userId: 'u-member', joinedAt: JOINED, shareLinkId: null, user: { systemLanguage: 'fr', role: 'USER' } };

/** Un porteur SANS COMPTE entré par le lien — la population que les trois morts d'après admission visent. */
const GUEST = { id: 'p-guest', userId: null, joinedAt: JOINED, shareLinkId: LINK, user: null };

const makePrisma = (participants: readonly unknown[], links: readonly unknown[]) => ({
  conversation: {
    findUnique: jest.fn(async () => ({
      lastReactionId: 'r1',
      activeCallId: null,
      lastMessageAt: new Date('2026-11-29T10:30:00Z'),
      lastActivityAt: REACTION_AT,
    })),
  },
  reaction: { findUnique: jest.fn(async () => reactionRow()) },
  callSession: { findUnique: jest.fn(async () => null) },
  participant: { findMany: jest.fn(async () => participants) },
  message: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => null) },
  conversationShareLink: { findMany: jest.fn(async () => links) },
  // #20986 — les deux tables du masquage PERSONNEL du message réagi. Vides :
  // aucun lecteur n'a retiré ce message de sa vue, donc l'extrait leur est
  // servi. Un double qui ne les modélise pas rend `unknown`, et l'extrait se
  // TAIT (fail-closed) — c'est la garde qui parle, pas une régression.
  userMessageDeletion: { findMany: jest.fn(async () => [] as Array<{ userId: string }>) },
  userConversationPreferences: { findMany: jest.fn(async () => [] as Array<{ userId: string }>) },
});

const push = async (prisma: unknown, sink: Emitted[]) =>
  emitConversationActivityUpdate(prisma as never, makeIo(sink) as never, {
    conversationId: 'ccccccccccccccccccccccc1',
    updatedByUserId: 'u-alice',
    reaction: true,
  });

/** Les quatre morts d'un lien, telles que la loi partagée les lit. */
const DEATHS: ReadonlyArray<readonly [string, Record<string, unknown> | null]> = [
  ['ÉCHU', { id: LINK, expiresAt: new Date(NOW_ISH.getTime() - 60_000), isActive: true, guestRevocationPendingAt: null }],
  ['FERMÉ par un hôte ou un admin', { id: LINK, expiresAt: null, isActive: false, guestRevocationPendingAt: null }],
  ['SUPPRIMÉ (plus aucune ligne)', null],
  ['en RÉVOCATION différée', { id: LINK, expiresAt: null, isActive: true, guestRevocationPendingAt: new Date(NOW_ISH.getTime() - 60_000) }],
];

describe("#20980 — l'extrait de réaction interroge la porte des liens de partage", () => {
  for (const [mort, link] of DEATHS) {
    it(`n'adresse pas un porteur de lien ${mort}`, async () => {
      const emitted: Emitted[] = [];
      await push(makePrisma([MEMBER, GUEST], link === null ? [] : [link]), emitted);

      // Le membre ordinaire est servi ; le porteur du lien mort ne l'est pas.
      expect(emitted.map((e) => e.room)).toEqual(['user:u-member']);
      expect(emitted.find((e) => e.room === 'user:p-guest')).toBeUndefined();
      // Et ce témoin exerce bien un chemin où le TEXTE voyage : sans cette
      // seconde assertion, un lot qui cesserait de servir l'extrait à TOUT LE
      // MONDE le rendrait vert pour la mauvaise raison.
      expect(JSON.stringify(emitted.find((e) => e.room === 'user:u-member'))).toContain('coffre');
    });
  }

  it('sert les DEUX quand le lien VIT — la porte ne ferme pas ce qui est ouvert', async () => {
    const emitted: Emitted[] = [];
    await push(
      makePrisma([MEMBER, GUEST], [{ id: LINK, expiresAt: null, isActive: true, guestRevocationPendingAt: null }]),
      emitted,
    );

    expect(emitted.map((e) => e.room).sort()).toEqual(['user:p-guest', 'user:u-member']);
  });

  it("n'ouvre AUCUNE lecture de liens quand personne n'est entré par lien", async () => {
    const prisma = makePrisma([MEMBER], []);
    const emitted: Emitted[] = [];

    await push(prisma, emitted);

    // La propriété qui rend la porte gratuite sur une conversation ordinaire —
    // c'est elle, et non une mesure de latence, qui justifie « coût nul ».
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
    expect(emitted.map((e) => e.room)).toEqual(['user:u-member']);
  });
});
