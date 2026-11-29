/**
 * #20897, moitié MENTIONS — QUI, parmi des personnes NOMMÉES, a le droit de
 * recevoir le TEXTE.
 *
 * Les deux puits d'une mention — `mention:created` (socket, room PERSONNELLE)
 * et la notification push + e-mail (`notifyNewlyMentioned`) — appliquaient des
 * jeux de gardes DIFFÉRENTS sur la même charge. Ce témoin garde la loi qu'ils
 * partagent désormais, et surtout les deux dimensions qui manquaient :
 *
 * - la **mort du lien d'entrée** (#20896) : aucun des deux ne l'interrogeait ;
 * - la **demande de message en attente** (#14107, #17074) : le socket ne
 *   l'avait qu'à UN de ses quatre transports.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import {
  MENTION_RECIPIENT_SCAN_CAP,
  loadMentionRecipientRows,
  withheldMentionRecipients,
  type MentionRecipientRow,
} from '../mentionRecipients';

const NOW = new Date('2026-11-29T10:00:00.000Z');
const PAST = new Date('2026-11-28T10:00:00.000Z');

type LinkRow = {
  id: string;
  expiresAt?: Date | null;
  isActive?: boolean | null;
  guestRevocationPendingAt?: Date | null;
};

const linkPrisma = (links: readonly LinkRow[]) => ({
  conversationShareLink: {
    findMany: jest.fn(async (_args: { where: unknown; select: unknown }) =>
      links.map((link) => ({
        expiresAt: null,
        isActive: true,
        guestRevocationPendingAt: null,
        ...link,
      })),
    ),
  },
});

const failingLinkPrisma = () => ({
  conversationShareLink: {
    findMany: jest.fn(async (_args: { where: unknown; select: unknown }): Promise<readonly LinkRow[]> => {
      throw new Error('share link read down');
    }),
  },
});

/** Un INSCRIT entré par lien : `userId` posé, `shareLinkId` posé pour toujours. */
const member = (id: string, shareLinkId: string | null): MentionRecipientRow => ({
  id,
  userId: `u-${id}`,
  shareLinkId,
});

describe('withheldMentionRecipients', () => {
  it('retient un inscrit entré par un lien ÉCHU — le scénario mesuré par l’audit de #20855', async () => {
    const rows = [member('p-alice', null), member('p-bob', 'l-expired')];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-expired', expiresAt: PAST }]),
      rows,
      NOW,
    );

    expect([...withheld]).toEqual(['u-p-bob']);
  });

  it('ne retient PAS un inscrit dont le lien est seulement FERMÉ — décision #20896 (2), gelée ici', async () => {
    const rows = [member('p-bob', 'l-closed')];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-closed', isActive: false }]),
      rows,
      NOW,
    );

    expect([...withheld]).toEqual([]);
  });

  it('ne retient personne quand aucun participant n’est entré par un lien', async () => {
    const prisma = linkPrisma([]);
    const withheld = await withheldMentionRecipients(prisma, [member('p-alice', null)], NOW);

    expect([...withheld]).toEqual([]);
    expect(prisma.conversationShareLink.findMany).not.toHaveBeenCalled();
  });

  it('retient le destinataire d’une DEMANDE de message en attente — la garde que trois transports sur quatre avaient perdue', async () => {
    const rows: readonly MentionRecipientRow[] = [
      { ...member('p-bob', null), messageRequestAt: PAST },
      member('p-alice', null),
    ];

    const withheld = await withheldMentionRecipients(linkPrisma([]), rows, NOW);

    expect([...withheld]).toEqual(['u-p-bob']);
  });

  it('cumule les deux morts sur deux personnes distinctes', async () => {
    const rows: readonly MentionRecipientRow[] = [
      member('p-expired', 'l-expired'),
      { ...member('p-pending', null), messageRequestAt: PAST },
      member('p-ok', null),
    ];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-expired', expiresAt: PAST }]),
      rows,
      NOW,
    );

    expect([...withheld].sort()).toEqual(['u-p-expired', 'u-p-pending']);
  });

  /**
   * Un `@` désigne un `User.id` : une participation SANS compte n'est jamais
   * NOMMÉE, donc elle n'a aucun `User.id` à retenir. Le témoin existe parce que
   * la loi du lien, elle, retire ces porteurs sur les QUATRE morts — et parce
   * qu'un `userId` nul poussé dans l'ensemble en ferait une clé `"null"` que
   * personne ne compare jamais, donc une garde silencieusement inerte.
   */
  it('ne met aucune clé dans l’ensemble pour une participation SANS compte, même sous un lien mort', async () => {
    const rows: readonly MentionRecipientRow[] = [{ id: 'p-guest', userId: null, shareLinkId: 'l-closed' }];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-closed', isActive: false }]),
      rows,
      NOW,
    );

    expect([...withheld]).toEqual([]);
  });

  /**
   * La porte échoue en montrant MOINS : `withoutDeadShareLinks` ne garde, sur
   * une lecture de liens tombée, que les participants dont AUCUN lien ne
   * décidait. Ce témoin prouve que la loi des mentions hérite de cet arbitrage
   * au lieu de le réinventer.
   */
  it('retient tout porteur de lien quand la lecture des liens tombe', async () => {
    const rows = [member('p-alice', null), member('p-bob', 'l-any')];

    const withheld = await withheldMentionRecipients(failingLinkPrisma(), rows, NOW);

    expect([...withheld]).toEqual(['u-p-bob']);
  });
});

/**
 * La loi du lien juge des LIGNES ; la question porte sur une PERSONNE. Le
 * schéma autorise plusieurs participations d'un même `User.id` dans une
 * conversation (clé unique `(conversationId, userId, sessionTokenHash)`), donc
 * les deux sens doivent être écrits — et le mauvais des deux serait un
 * fail-closed sur le chemin nominal.
 */
describe('withheldMentionRecipients — une personne, plusieurs participations', () => {
  it('admet dès qu’UNE ligne admet, même si une autre porte un lien ÉCHU', async () => {
    const rows: readonly MentionRecipientRow[] = [
      { id: 'p-bob-link', userId: 'u-bob', shareLinkId: 'l-expired' },
      { id: 'p-bob-member', userId: 'u-bob', shareLinkId: null },
    ];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-expired', expiresAt: PAST }]),
      rows,
      NOW,
    );

    expect([...withheld]).toEqual([]);
  });

  it('retient quand AUCUNE de ses lignes n’admet', async () => {
    const rows: readonly MentionRecipientRow[] = [
      { id: 'p-bob-link', userId: 'u-bob', shareLinkId: 'l-expired' },
      { id: 'p-bob-other', userId: 'u-bob', shareLinkId: 'l-expired-2' },
    ];

    const withheld = await withheldMentionRecipients(
      linkPrisma([{ id: 'l-expired', expiresAt: PAST }, { id: 'l-expired-2', expiresAt: PAST }]),
      rows,
      NOW,
    );

    expect([...withheld]).toEqual(['u-bob']);
  });
});

/**
 * La lecture passe par le site UNIQUE de la borne (`scanLiveParticipants`), donc
 * elle hérite de sa sonde et de son verdict de complétude. Les deux issues non
 * nominales doivent rendre `null` — « je n'ai rien prouvé » — et jamais une
 * liste vide, qui se lirait « personne n'est retenu ».
 */
describe('loadMentionRecipientRows', () => {
  const rowsOf = (count: number) =>
    Array.from({ length: count }, (_unused, index) => ({ id: `p-${index}`, userId: `u-${index}` }));

  it('rend `null` sur une lecture TRONQUÉE — une troncature pourrait faire disparaître la ligne au lien mort', async () => {
    const prisma = {
      participant: {
        findMany: jest.fn(async (_args: { where: unknown; select: unknown; take?: number }) =>
          rowsOf(MENTION_RECIPIENT_SCAN_CAP + 1),
        ),
      },
    };

    const rows = await loadMentionRecipientRows(prisma as never, 'c-1', ['u-0']);

    expect(rows).toBeNull();
  });

  it('rend `null` sur une lecture TOMBÉE, et nomme la panne chez l’appelant', async () => {
    const errors: unknown[] = [];
    const prisma = {
      participant: {
        findMany: jest.fn(async (_args: { where: unknown; select: unknown; take?: number }): Promise<readonly unknown[]> => {
          throw new Error('participant read down');
        }),
      },
    };

    const rows = await loadMentionRecipientRows(prisma as never, 'c-1', ['u-0'], (error) => errors.push(error));

    expect(rows).toBeNull();
    expect(errors).toHaveLength(1);
  });

  it('ne lit RIEN quand il n’y a aucun nommé', async () => {
    const prisma = { participant: { findMany: jest.fn(async (_args: { where: unknown }) => []) } };

    const rows = await loadMentionRecipientRows(prisma as never, 'c-1', []);

    expect(rows).toEqual([]);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });
});
