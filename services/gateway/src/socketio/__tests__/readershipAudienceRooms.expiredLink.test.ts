/**
 * #20868 — **la branche de ROOM d'une édition sert du CONTENU, donc elle passe
 * par l'audience ADMISE, et non VIVANTE.**
 *
 * #20824 a élargi `message:edited` de `conversation:<id>` aux rooms personnelles
 * des participants vivants. La décision est juste ; ce qui a été élargi ne
 * l'était pas tout à fait. `loadLiveAudience` lit `PARTICIPATION_VIVANTE` —
 * actif, jamais banni — qui **ne regarde pas l'échéance d'un lien de partage** :
 * `withoutExpiredShareLinks` ne vit que sur le chemin `readers` de
 * `translationReaders`. Les DEUX branches de la même loi divergeaient donc, et
 * c'est la branche NOMINALE qui était la plus permissive.
 *
 * ─── La borne qui n'existe pas ───────────────────────────────────────────────
 *
 * L'écart avait d'abord été documenté comme borné à cinq minutes pour un
 * invité. Les trois termes sont faux, et c'est ce qui rend ce lot nécessaire
 * plutôt que cosmétique :
 *
 * - `link-admission.ts` pose `shareLinkId` sur une ligne `type: 'user'` — un
 *   INSCRIT entre par lien ;
 * - `AuthHandler._authenticateJWTUser` **`dispose()`** le minuteur de lien, que
 *   seule la porte ANONYME arme ⇒ pour cet inscrit, la fenêtre est la SESSION
 *   ENTIÈRE ;
 * - `messageReadAccess.readingLawOf` **refuse la requête** sans rien révoquer,
 *   et `shareLinkActiveGuestsWhere` porte `type: 'anonymous'`.
 *
 * Le texte édité partait donc, en direct et sans borne, vers un lecteur à qui
 * `GET …/messages` refuse ce même message par cette exacte loi.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { readershipAudienceRooms } from '../readershipAudienceRooms';
import { LIVE_AUDIENCE_SCAN_CAP } from '../conversationAudienceRooms';
import { liveParticipantTable, type LiveParticipantTableHooks } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';

const CONV = '507f1f77bcf86cd799439011';
const ROOM = ROOMS.conversation(CONV);

const LINK_ECHU = 'lnk-echu';
const LINK_OUVERT = 'lnk-ouvert';

/** Les quatre formes que la loi doit distinguer. */
const participants = (): MongoDocument[] => [
  { id: 'p-hote', userId: 'u-hote', conversationId: CONV, isActive: true, shareLinkId: null },
  // L'INSCRIT entré par un lien ÉCHU — le cas que la borne fausse couvrait.
  { id: 'p-inscrit', userId: 'u-inscrit', conversationId: CONV, isActive: true, shareLinkId: LINK_ECHU },
  // Un invité SANS compte, même lien échu : sa room est `user:<Participant.id>`.
  { id: 'p-invite', userId: null, conversationId: CONV, isActive: true, shareLinkId: LINK_ECHU },
  // Entré par un lien encore OUVERT : il reste servi.
  { id: 'p-ouvert', userId: 'u-ouvert', conversationId: CONV, isActive: true, shareLinkId: LINK_OUVERT },
];

const sansLien = (): MongoDocument[] => [
  { id: 'p-hote', userId: 'u-hote', conversationId: CONV, isActive: true, shareLinkId: null },
  { id: 'p-pair', userId: 'u-pair', conversationId: CONV, isActive: true, shareLinkId: null },
];

const prismaOf = (
  rows: MongoDocument[],
  hooks?: LiveParticipantTableHooks,
  links: ReadonlyArray<{ id: string; expiresAt: Date | null }> = [
    { id: LINK_ECHU, expiresAt: new Date('2026-01-01T00:00:00.000Z') },
    { id: LINK_OUVERT, expiresAt: null },
  ],
) => ({
  participant: liveParticipantTable(rows, hooks),
  conversationShareLink: { findMany: jest.fn(async () => links) },
});

/**
 * #20855 — la composition rend DEUX moitiés : l'adresse, et les lecteurs à
 * TAIRE. Ce helper n'en lit qu'une ; l'autre a son propre helper ci-dessous,
 * parce que rétrécir la liste des rooms ne ferme pas la room de conversation,
 * qui est toujours amorcée.
 */
const composed = (prisma: unknown, onError = jest.fn()) =>
  readershipAudienceRooms({
    prisma: prisma as never,
    conversationId: CONV,
    roomBranchServes: true,
    // Ce fichier n'exerce que la porte des LIENS : le lectorat n'y tait
    // personne, et le dire explicitement est ce qui rend l'union observable.
    readerBlocked: new Set<string>(),
    onError,
  });

const audience = async (prisma: unknown, onError = jest.fn()): Promise<string[]> => {
  const { rooms } = await composed(prisma, onError);
  return Array.isArray(rooms) ? [...rooms] : [rooms];
};

/** Les clés que la composition demande de TAIRE — l'autre moitié (#20855). */
const taire = async (prisma: unknown, onError = jest.fn()): Promise<string[]> =>
  [...(await composed(prisma, onError)).blocked];

describe('#20868 — un lien ÉCHU ne reçoit pas le texte édité', () => {
  it("n’adresse pas l’INSCRIT dont le lien d’entrée est échu", async () => {
    expect(await audience(prismaOf(participants()))).not.toContain('user:u-inscrit');
  });

  it("n’adresse pas l’invité SANS compte dont le lien d’entrée est échu", async () => {
    expect(await audience(prismaOf(participants()))).not.toContain('user:p-invite');
  });

  it("adresse l’hôte et le porteur d’un lien encore OUVERT", async () => {
    expect(await audience(prismaOf(participants()))).toEqual(
      expect.arrayContaining([ROOM, 'user:u-hote', 'user:u-ouvert']),
    );
  });

  /**
   * #20855 — l'autre moitié, et celle qui ferme le cas DOMINANT.
   *
   * L'adresse porte TOUJOURS la room de conversation, dont la jonction ne
   * regarde pas les liens : un invité au lien échu qui a le fil OUVERT la
   * recevait. Sa clé doit donc être TUE, ce que l'appelant verse dans `blocked`
   * (⇒ `except`) et dans `excludedQueueKeys` (la file vit 48 h).
   */
  it("demande de TAIRE la clé de l’inscrit et de l’invité au lien échu (#20855)", async () => {
    const tus = await taire(prismaOf(participants()));

    expect(tus).toContain('u-inscrit');
    expect(tus).toContain('p-invite');
    // Et personne d'autre : un porteur de lien OUVERT reste servi.
    expect(tus).not.toContain('u-ouvert');
    expect(tus).not.toContain('u-hote');
  });

  /**
   * L'argument de coût de ce choix, et il se mesure : sans porteur de lien, la
   * loi partagée rend ses participants tels quels **sans ouvrir de requête**.
   * Une conversation ordinaire paie donc exactement ce qu'elle payait.
   */
  it('ne lit AUCUN lien quand personne n’est entré par lien', async () => {
    const prisma = prismaOf(sansLien());

    const rooms = await audience(prisma);

    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
    expect(rooms).toEqual(expect.arrayContaining([ROOM, 'user:u-hote', 'user:u-pair']));
  });

  it('une lecture des liens qui LÈVE écarte TOUT porteur de lien (fail-closed)', async () => {
    const prisma = prismaOf(participants());
    prisma.conversationShareLink.findMany = jest.fn(async () => {
      throw new Error('conversationShareLink.findMany down');
    }) as never;

    const rooms = await audience(prisma);

    expect(rooms).toEqual(expect.arrayContaining([ROOM, 'user:u-hote']));
    expect(rooms).not.toContain('user:u-inscrit');
    expect(rooms).not.toContain('user:u-ouvert');
  });

  it('garde la borne de balayage de l’audience vivante', async () => {
    const prisma = prismaOf(participants());

    await audience(prisma);

    expect(prisma.participant.lastArgs()).toMatchObject({ take: LIVE_AUDIENCE_SCAN_CAP + 1 });
  });

  /**
   * La PARESSE de #20824 n'est pas retournée par ce lot : un plan par lecteur
   * gouverne, donc l'audience n'est pas lue du tout — et surtout aucun lien ne
   * l'est.
   */
  it('ne lit RIEN quand un plan par lecteur gouverne la remise', async () => {
    const prisma = prismaOf(participants());

    await readershipAudienceRooms({
      prisma: prisma as never,
      conversationId: CONV,
      roomBranchServes: false,
      onError: jest.fn(),
    });

    expect(prisma.participant.reads()).toBe(0);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });
});
