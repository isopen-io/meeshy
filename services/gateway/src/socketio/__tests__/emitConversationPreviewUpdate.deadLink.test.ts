/**
 * #20897 — l'aperçu de liste porte le TEXTE du dernier message vers une room
 * PERSONNELLE, et il ne demandait pas si le lien d'entrée de ce lecteur admet
 * encore.
 *
 * `emitConversationPreviewUpdate` lit ses participants sous
 * `PARTICIPATION_VIVANTE` SEUL — actif, jamais banni — puis émet PAR LECTEUR
 * vers `participantUserRoomTargets(served)` une charge qui porte
 * `lastMessagePreview`. Mesuré par l'audit adversarial de #20855 (constat 3) :
 * sur une édition, la sortie réelle portait le texte d'après édition vers la
 * room d'un porteur de lien ÉCHU comme vers celle de l'expéditeur.
 *
 * C'est la leçon 275 du dépôt, dans sa forme la plus proche : la chaîne gardée
 * est partie, et l'objet VOISIN l'a emportée — ici écrit dans la même fonction,
 * quelques instructions sous les gardes que #20855 venait d'y poser.
 *
 * La loi est celle de #20896 (`shareLinkAdmission`), appliquée par la porte que
 * quatre autres sites partagent déjà, et sur CE site elle est PRÉCISE : le
 * `select` de l'aperçu porte déjà `shareLinkId`, `joinedAt` et le repli
 * `anonymousSession.shareLinkId` (via `HISTORY_FLOOR_PARTICIPANT_SELECT`), donc
 * la révocation en attente s'y compare à une date LUE.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { emitConversationPreviewUpdate } from '../emitConversationPreviewUpdate';

type Emitted = { room: string; payload: any };

/**
 * `emitConversationPreviewUpdate` lit l'horloge AMBIANTE — il ne reçoit pas de
 * `now`, et lui en ajouter un pour la testabilité changerait sa signature chez
 * tous ses appelants. Les dates de ce témoin sont donc ancrées sur le présent
 * RÉEL : une échéance posée dans un futur absolu passerait pour vivante, et
 * l'échéance est l'une des quatre morts que ce témoin garde. (Les trois autres
 * ne dépendent pas de l'horloge : fermeture et ligne disparue sont des faits, et
 * la révocation en attente compare deux dates entre elles.)
 */
const NOW = new Date();
const LINK = 'l-partage';

const makeIo = (sink: Emitted[]) => ({
  to: (room: string) => ({ emit: (_event: string, payload: unknown) => sink.push({ room, payload }) }),
});

type LinkRow = { expiresAt?: Date | null; isActive?: boolean | null; guestRevocationPendingAt?: Date | null };

/** Un porteur SANS COMPTE entré par lien, et deux membres pour la non-régression. */
const participants = () => [
  {
    id: 'p-guest',
    userId: null,
    shareLinkId: LINK,
    joinedAt: new Date(NOW.getTime() - 86_400_000),
    role: 'member',
    historyVisibleFrom: null,
    permissions: { canViewHistory: true },
    anonymousSession: null,
    user: null,
  },
  {
    id: 'p-member-link',
    userId: 'u-member-link',
    shareLinkId: LINK,
    joinedAt: new Date(NOW.getTime() - 86_400_000),
    role: 'member',
    historyVisibleFrom: null,
    permissions: { canViewHistory: true },
    anonymousSession: null,
    user: null,
  },
  {
    id: 'p-plain',
    userId: 'u-plain',
    shareLinkId: null,
    joinedAt: new Date(NOW.getTime() - 86_400_000),
    role: 'member',
    historyVisibleFrom: null,
    permissions: { canViewHistory: true },
    anonymousSession: null,
    user: null,
  },
];

const makePrisma = (link: LinkRow | null) => ({
  participant: { findMany: jest.fn(async () => participants()) },
  message: {
    findFirst: jest.fn(async () => ({
      id: 'msg-latest',
      content: 'le texte du dernier message',
      senderId: 'p-plain',
      createdAt: new Date(NOW.getTime() - 600_000),
    })),
  },
  userMessageDeletion: { findMany: jest.fn(async () => []) },
  userConversationPreferences: { findMany: jest.fn(async () => []) },
  conversationShareLink: {
    findMany: jest.fn(async (_args: { where: unknown; select: unknown }) =>
      link === null ? [] : [{ id: LINK, expiresAt: null, isActive: true, guestRevocationPendingAt: null, ...link }],
    ),
    findUnique: jest.fn(async (_args: unknown) => (link === null ? null : { allowViewHistory: true, ...link })),
  },
});

const roomsServed = async (link: LinkRow | null): Promise<string[]> => {
  const emitted: Emitted[] = [];
  await emitConversationPreviewUpdate(makePrisma(link) as never, makeIo(emitted) as never, 'conv-1', 'u-editor');
  return emitted.map((e) => e.room).sort();
};

describe('l’aperçu de liste et la mort du lien d’entrée (#20897)', () => {
  it('ne porte PLUS le texte sous un lien ÉCHU — et l’échéance vise les DEUX populations', async () => {
    // L'échéance est la seule des quatre morts qui retire aussi l'INSCRIT entré
    // par lien (#20896). Ce site n'avait AUCUNE porte : il servait les deux. Il
    // applique donc ici le régime déjà décidé pour tout chemin qui porte du
    // CONTENU, et ce n'est pas un régime neuf — c'est celui que les quatre
    // portes de lecture par route opposent déjà au même lecteur.
    expect(await roomsServed({ expiresAt: new Date(NOW.getTime() - 1) })).toEqual(['user:u-plain']);
  });

  it('ni vers celle d’un porteur sans compte dont le lien est FERMÉ', async () => {
    expect(await roomsServed({ isActive: false })).toEqual(['user:u-member-link', 'user:u-plain']);
  });

  it('ni vers celle d’un porteur sans compte dont la ligne de lien a DISPARU', async () => {
    expect(await roomsServed(null)).toEqual(['user:u-member-link', 'user:u-plain']);
  });

  it('ni vers celle d’un porteur sans compte entré AVANT une révocation en attente', async () => {
    expect(await roomsServed({ guestRevocationPendingAt: new Date(NOW.getTime() - 60_000) }))
      .toEqual(['user:u-member-link', 'user:u-plain']);
  });

  it('mais le sert sous un lien VIVANT — les trois lecteurs reçoivent leur aperçu', async () => {
    expect(await roomsServed({})).toEqual(['user:p-guest', 'user:u-member-link', 'user:u-plain']);
  });

  it('n’ouvre AUCUNE lecture de liens quand personne n’est entré par lien', async () => {
    const emitted: Emitted[] = [];
    const prisma = makePrisma({});
    prisma.participant.findMany = jest.fn(async () => [participants()[2]]) as never;
    await emitConversationPreviewUpdate(prisma as never, makeIo(emitted) as never, 'conv-1', 'u-editor');
    expect(emitted.map((e) => e.room)).toEqual(['user:u-plain']);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });
});
