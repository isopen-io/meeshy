/**
 * **LE CURSEUR DE LA LISTE SE RÉSOUT DANS LE SCOPE DU LECTEUR** (#6991).
 *
 * ## L'oracle
 *
 * `core-list.ts` résolvait le curseur par `findFirst({ where: { id:
 * beforeCursor } })` — **sans aucun scope participant**. N'importe quel
 * appelant authentifié pouvait donc soumettre l'identifiant d'une conversation
 * dont il n'est pas membre et LIRE LA RÉPONSE :
 *
 *   - l'id existe **et** porte un `lastMessageAt` ⇒ la page est filtrée, donc
 *     son contenu change ;
 *   - l'id n'existe pas, **ou** n'a jamais eu de message ⇒ aucun filtre n'est
 *     posé et la page 1 est resservie **en silence**.
 *
 * Deux états distinguables ⇒ une fuite d'existence et d'activité sur des
 * conversations tierces.
 *
 * ## Pourquoi ce défaut est pire qu'un oubli
 *
 * **La garde était écrite.** `messages-list.ts` la porte depuis #4177, et son
 * commentaire dit mot pour mot : « les deux curseurs de la même route doivent
 * se comporter pareil ici ». Le correctif a été appliqué à une route et pas à
 * sa jumelle, et personne ne l'a vu depuis.
 *
 * ## Ce que ce témoin exige
 *
 * Le témoin est **fail-closed** et couvre les DEUX branches que l'optionnel
 * `?.` confondait — id introuvable ET id trouvé sans `lastMessageAt` — parce
 * que c'est précisément cette confusion qui portait la fuite : au rang
 * nominal, la garde juste et la garde absente rendent le même verdict.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

import { resolveListCursor } from '../routes/conversations/list-cursor';
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';

const LECTEUR = 'u-lecteur';
const UNE_CONVERSATION = '68f3808baf186ffd9583b0fa';
const QUAND = new Date('2026-09-18T09:00:00.000Z');

/** Un Prisma où seul le LECTEUR participe : la conversation, elle, répond à qui la lit (#26456). */
type LigneCurseur = {
  lastMessageAt: Date | null;
  lastReactionAt?: Date | null;
  lastReactionTargetKey?: string | null;
  lastActivityAt?: Date | null;
};

const prismaQuiRespecteLeScope = (ligne: LigneCurseur | null) => {
  const participation = jest.fn(async (args: { where: Record<string, unknown> }) =>
    args.where.userId === LECTEUR && ligne !== null ? { id: 'p-lecteur' } : null);
  return { participant: { findFirst: participation }, conversation: { findFirst: jest.fn(async () => ligne) } } as never;
};

describe('le curseur de GET /conversations', () => {
  it("sans curseur, ne pose aucune borne et n'interroge pas la base", async () => {
    const prisma = prismaQuiRespecteLeScope(null);

    expect(await resolveListCursor({ prisma, beforeCursor: undefined, userId: LECTEUR })).toEqual({ genre: 'absent' });
  });

  it('résout le curseur du lecteur en une borne', async () => {
    const prisma = prismaQuiRespecteLeScope({ lastMessageAt: QUAND });

    // L'identité de la ligne de bord voyage AVEC son rang depuis #19881 : c'est
    // elle qui départage deux conversations de rang identique à la frontière
    // d'une page, et elle n'est pas calculée — `beforeCursor` EST cet id, que
    // cette résolution vient d'autoriser dans le scope du lecteur.
    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR })).toEqual({
      genre: 'borne',
      rang: QUAND,
      id: UNE_CONVERSATION,
    });
  });

  it("#9026 — borne sur le RANG de la ligne : une activité (réaction, appel, épingle) a remonté la ligne curseur", async () => {
    const activite = new Date('2026-09-18T09:05:00.000Z');
    const prisma = prismaQuiRespecteLeScope({ lastMessageAt: QUAND, lastActivityAt: activite });

    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR })).toEqual({
      genre: 'borne',
      rang: activite,
      id: UNE_CONVERSATION,
    });
  });

  it("#9026 — une réaction écrite avant #9026 (colonnes #7592 seules) ne déplace plus la borne", async () => {
    const reaction = new Date('2026-09-18T09:05:00.000Z');
    const prisma = prismaQuiRespecteLeScope({ lastMessageAt: QUAND, lastReactionAt: reaction, lastReactionTargetKey: LECTEUR });

    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR })).toEqual({
      genre: 'borne',
      rang: QUAND,
      id: UNE_CONVERSATION,
    });
  });

  it("REFUSE un identifiant que le lecteur ne participe pas — il ne ressert JAMAIS la page 1", async () => {
    const prisma = prismaQuiRespecteLeScope({ lastMessageAt: QUAND });

    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: 'u-intrus' })).toEqual({ genre: 'refus' });
  });

  it("REFUSE un identifiant introuvable — la MÊME réponse qu'un identifiant hors scope, sinon les deux se distinguent", async () => {
    const prisma = prismaQuiRespecteLeScope(null);

    const introuvable = await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR });
    const horsScope = await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: 'u-intrus' });

    expect(introuvable).toEqual({ genre: 'refus' });
    expect(introuvable).toEqual(horsScope);
  });

  it("une conversation SANS message est la QUEUE du tri, pas une absence de borne — c'est la seconde branche que l'optionnel confondait", async () => {
    const prisma = prismaQuiRespecteLeScope({ lastMessageAt: null });

    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR })).toEqual({ genre: 'queue' });
  });

  it('interroge la base AVEC le scope participant, jamais sur le seul identifiant', async () => {
    // Le faux DÉCLARE son paramètre, sans quoi `mock.calls` est le tuple VIDE
    // `[]` et `calls[0][0]` ne compile pas (TS2493) — un témoin qui ne compile
    // pas sous Jest passe pourtant `tsc -p tsconfig.json`, qui n'inclut pas ce
    // dossier : les deux couvrent ici des ensembles DISJOINTS.
    const findFirst = jest.fn(async (_args: { where: Record<string, unknown> }) => ({ id: 'p-lecteur' }));
    const prisma = { participant: { findFirst }, conversation: { findFirst: async () => ({ lastMessageAt: QUAND }) } } as never;

    await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: LECTEUR });

    // Le `where` ENTIER, jamais champ par champ : c'est l'ABSENCE du scope qui
    // était le défaut, et une assertion par champ verdit sur un `where` auquel
    // il manque justement celui qu'on a oublié d'énumérer. Comparer l'objet
    // complet fait aussi rougir tout champ AJOUTÉ sans être voulu.
    const [premierAppel] = findFirst.mock.calls;
    // #20209 — la loi PAR SA CONSTANTE, jamais re-épelée ici : ce témoin gelait
    // `isActive: true` NU, et c'est exactement à cela qu'il servait — il est
    // tombé devant le lot qui resserre la clause, et a obligé à voir qu'un
    // membre EXCLU continuait de paginer la conversation dont il est banni.
    // Re-écrire la clause à la main en ferait une JUMELLE libre de diverger de
    // la loi.
    expect(premierAppel?.[0]?.where).toEqual({
      conversationId: UNE_CONVERSATION,
      userId: LECTEUR,
      ...PARTICIPATION_VIVANTE,
    });
  });

  it('ne lit RIEN de la conversation de qui n’y participe pas (#26456)', async () => {
    const conversation = { findFirst: jest.fn(async () => ({ lastMessageAt: QUAND })) };
    const prisma = { participant: { findFirst: async () => null }, conversation } as never;

    expect(await resolveListCursor({ prisma, beforeCursor: UNE_CONVERSATION, userId: 'u-intrus' })).toEqual({ genre: 'refus' });
    expect(conversation.findFirst).not.toHaveBeenCalled();
  });
});
