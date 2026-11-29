/**
 * #20897 — **un lecteur NOMMÉ dont le lien d'entrée est ÉCHU ne reçoit rien**,
 * et la loi interrogée est celle que cinq autres sites partagent.
 *
 * Le défaut que ces témoins gèlent : les quatre sites de `mention:created`
 * passaient la loi du PLANCHER (`messageReadership`), qui rend
 * `{ kind: 'room' }` dès que personne n'est sous plancher — le cas NOMINAL — et
 * ce verdict n'a jamais regardé le lien d'entrée. `blockedReaderKeys` rendait
 * donc l'ensemble VIDE, et le texte partait vers la room personnelle du
 * mentionné, la seule qui lui reste.
 *
 * **La mutation que ces témoins nomment** : rendre `namedReadersWithheld` à la
 * seule loi du plancher
 * (`return { kind: 'withheld', keys: blockedReaderKeys(readership) }`).
 *
 * ─── Pourquoi « ÉCHU » et non « les quatre morts » ──────────────────────────
 *
 * Un lecteur NOMMÉ l'est par son `User.id` : **il a donc un compte, par
 * construction du canal.** Or la loi n'applique les trois morts d'APRÈS
 * admission — lien fermé, ligne disparue, révocation différée — qu'aux
 * porteurs SANS COMPTE (décision #20896/#20909, qui vit DANS la loi). Sur ce
 * canal, la seule mort qui écarte est l'ÉCHÉANCE.
 *
 * Ce n'est pas une limite du lot : c'est la portée exacte de la décision
 * produit, et elle est ASSERTÉE plutôt que supposée (§ « la population »
 * ci-dessous). L'écrire franchement évite la faute du constat C5 de l'audit de
 * #20906 — un lot qui « se croyait neutre » sur la population et décidait
 * davantage.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { namedReadersWithheld } from '../namedReaderAdmission';

const CONV = '507f1f77bcf86cd799439011';
const LIEN = 'lnk-1';

const DANS_UNE_HEURE = new Date('2026-11-29T13:00:00.000Z');
const MAINTENANT = new Date('2026-11-29T12:00:00.000Z');
const IL_Y_A_UNE_HEURE = new Date('2026-11-29T11:00:00.000Z');

/** Une ligne de participation d'INSCRIT entrée par un lien. */
const entreParLien = (userId: string, shareLinkId: string | null = LIEN) => ({
  userId,
  shareLinkId,
  joinedAt: IL_Y_A_UNE_HEURE,
  anonymousSession: null,
});

const lien = (overrides: Record<string, unknown> = {}) => ({
  id: LIEN,
  isActive: true,
  expiresAt: DANS_UNE_HEURE,
  guestRevocationPendingAt: null,
  ...overrides,
});

type Row = Record<string, unknown>;

function prismaDouble(options: {
  readonly participants: readonly Row[];
  readonly links?: readonly Row[];
  readonly participantThrows?: boolean;
}) {
  const findManyParticipant = jest.fn(async (args: { where?: Row; select?: Row }) => {
    if (options.participantThrows) throw new Error('participant read down');
    const wanted = (args.where?.userId as { in?: string[] } | undefined)?.in ?? [];
    return options.participants.filter((row) => wanted.includes(row.userId as string));
  });
  const findManyLink = jest.fn(async (_args: { where?: Row; select?: Row }) => options.links ?? []);
  return {
    prisma: {
      participant: { findMany: findManyParticipant } as never,
      conversationShareLink: { findMany: findManyLink } as never,
    },
    findManyParticipant,
    findManyLink,
  };
}

const ROOM = { kind: 'room' } as const;

const withheldKeys = (verdict: Awaited<ReturnType<typeof namedReadersWithheld>>): ReadonlySet<string> => {
  if (verdict.kind !== 'withheld') throw new Error(`verdict attendu « withheld », reçu « ${verdict.kind} »`);
  return verdict.keys;
};

describe('namedReadersWithheld — l’ÉCHÉANCE d’un lien atteint enfin un lecteur NOMMÉ', () => {
  it('écarte le nommé dont le lien est ÉCHU, alors que le plancher ne restreint rien', async () => {
    const { prisma } = prismaDouble({
      participants: [entreParLien('u-bob')],
      links: [lien({ expiresAt: IL_Y_A_UNE_HEURE })],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set(['u-bob']));
  });

  it('garde le nommé dont le lien VIT — la garde retire un lecteur, pas le canal', async () => {
    const { prisma, findManyLink } = prismaDouble({
      participants: [entreParLien('u-bob'), entreParLien('u-carol')],
      links: [lien()],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob', 'u-carol'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set());
    expect(findManyLink).toHaveBeenCalledTimes(1);
  });

  it('garde le nommé entré par AUCUN lien, et ne lit alors aucun lien', async () => {
    const { prisma, findManyLink } = prismaDouble({
      participants: [entreParLien('u-bob', null)],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set());
    // Coût NUL sans porteur de lien : la propriété de la loi, exercée ici parce
    // que c'est elle qui rend ce lot gratuit sur le cas nominal.
    expect(findManyLink).not.toHaveBeenCalled();
  });

  it('garde le nommé dont la ligne de lien a DISPARU, et celui dont le lien est FERMÉ', async () => {
    // LA POPULATION, assertée et non supposée. Les trois morts d'après
    // admission ne visent que les porteurs SANS COMPTE (#20896/#20909) ; un
    // lecteur nommé a un compte. Ce témoin n'est pas une concession : il GÈLE
    // la portée de la décision produit, et il tomberait si un lot futur
    // l'élargissait aux inscrits sans passer par #20896 (2).
    const { prisma } = prismaDouble({
      participants: [entreParLien('u-ferme'), entreParLien('u-disparu', 'lnk-absent')],
      links: [lien({ isActive: false })],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-ferme', 'u-disparu'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set());
  });
});

describe('namedReadersWithheld — les deux lois, et l’ignorance qui n’est pas un ensemble vide', () => {
  it('cumule le plancher et le lien, sans qu’aucune des deux ne masque l’autre', async () => {
    const { prisma } = prismaDouble({
      participants: [entreParLien('u-bob'), entreParLien('u-carol', null)],
      links: [lien({ expiresAt: IL_Y_A_UNE_HEURE })],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob', 'u-carol', 'u-dave'],
      readership: { kind: 'readers', rooms: ['user:u-bob'], excludedQueueKeys: new Set(['u-dave']) },
      now: MAINTENANT,
    });

    // `u-dave` par le PLANCHER, `u-bob` par le LIEN, `u-carol` servi.
    expect(withheldKeys(verdict)).toEqual(new Set(['u-dave', 'u-bob']));
  });

  it('relaie `unknown` du plancher sans ouvrir aucune lecture', async () => {
    const { prisma, findManyParticipant } = prismaDouble({ participants: [entreParLien('u-bob')] });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: { kind: 'unknown' },
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ kind: 'unknown' });
    expect(findManyParticipant).not.toHaveBeenCalled();
  });

  it('rend `unknown`, JAMAIS un ensemble vide, quand la lecture des nommés tombe', async () => {
    const { prisma } = prismaDouble({ participants: [], participantThrows: true });
    const onError = jest.fn();

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
      onError,
    });

    expect(verdict).toEqual({ kind: 'unknown' });
    // La panne est NOMMÉE chez l'appelant, qui a le contexte pour la journaliser.
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('n’ouvre aucune lecture quand le plancher a déjà écarté tous les nommés', async () => {
    const { prisma, findManyParticipant } = prismaDouble({ participants: [entreParLien('u-bob')] });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: { kind: 'readers', rooms: [], excludedQueueKeys: new Set(['u-bob']) },
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set(['u-bob']));
    expect(findManyParticipant).not.toHaveBeenCalled();
  });

  it('n’ouvre aucune lecture quand rien n’est nommé', async () => {
    const { prisma, findManyParticipant } = prismaDouble({ participants: [] });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: [],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set());
    expect(findManyParticipant).not.toHaveBeenCalled();
  });
});

describe('namedReadersWithheld — la PROJECTION que la porte exige', () => {
  /**
   * Un champ non projeté vaut `undefined`, donc le repli de session ne se
   * déclenche jamais, donc une ligne dont l'id de lien ne vit que sur la
   * SESSION est « sans lien » — admise, les quatre morts comprises (#20906 C1).
   * Un double Prisma rendant ce qu'on lui dit quel que soit son `select`, seul
   * un témoin de REQUÊTE peut voir cette absence.
   */
  it('demande les colonnes du lien, repli de session COMPRIS', async () => {
    const { prisma, findManyParticipant } = prismaDouble({ participants: [entreParLien('u-bob')] });

    await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(findManyParticipant).toHaveBeenCalledWith({
      where: { conversationId: CONV, userId: { in: ['u-bob'] } },
      select: {
        userId: true,
        shareLinkId: true,
        joinedAt: true,
        anonymousSession: { select: { shareLinkId: true } },
      },
    });
  });

  it('écarte le nommé dont l’id de lien ÉCHU ne vit que sur sa SESSION', async () => {
    const { prisma } = prismaDouble({
      participants: [{ userId: 'u-bob', shareLinkId: null, joinedAt: IL_Y_A_UNE_HEURE, anonymousSession: { shareLinkId: LIEN } }],
      links: [lien({ expiresAt: IL_Y_A_UNE_HEURE })],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set(['u-bob']));
  });

  /**
   * La clause ne porte PAS `PARTICIPATION_VIVANTE`, et c'est une POLARITÉ :
   * filtrée, une ligne bannie serait « sans ligne », donc « sans lien », donc
   * ADMISE. Le témoin tomberait si quelqu'un ajoutait la clause en croyant
   * resserrer.
   */
  it('ne filtre pas l’appartenance vivante — une ligne bannie reste JUGEABLE sur son lien', async () => {
    const { prisma, findManyParticipant } = prismaDouble({
      participants: [{ ...entreParLien('u-bob'), isActive: false, bannedAt: IL_Y_A_UNE_HEURE }],
      links: [lien({ expiresAt: IL_Y_A_UNE_HEURE })],
    });

    const verdict = await namedReadersWithheld({
      prisma,
      conversationId: CONV,
      userIds: ['u-bob'],
      readership: ROOM,
      now: MAINTENANT,
    });

    expect(withheldKeys(verdict)).toEqual(new Set(['u-bob']));
    const [[args]] = findManyParticipant.mock.calls as unknown as [[{ where: Row }]];
    expect(args.where).toEqual({ conversationId: CONV, userId: { in: ['u-bob'] } });
  });
});
