/**
 * **#20721, SECOND VOLET — LE CONTENU D'UN FIL EST CELUI QU'IL PORTE, PAS
 * SEULEMENT CELUI QU'IL NOMME.**
 *
 * Le premier volet a fait lire à la porte « réagir à un commentaire » les deux
 * auteurs que le fil NOMME : celui du commentaire et celui du post. Sur une
 * REPUBLICATION SIMPLE, cela ne suffit pas, et l'audit adversarial du lot l'a
 * mesuré : le fil d'une republication est le sien (#9584) et son audience de
 * LECTURE exige AUSSI la racine (`isRepostRootOpen` → `canUserConsumePost`, qui
 * lit le blocage depuis #20717). L'auteur de la RACINE n'entrait dans aucune des
 * deux lectures du chemin d'AJOUT :
 *
 * > Alice publie. Bob republie. Alice bloque Carol.
 * > `canUserConsumeThread` **refuse** · `canUserInteractWithThread` ∧
 * > `threadContentAuthorsSeparatedFrom` **admettent**.
 *
 * C'est-à-dire **exactement l'asymétrie que le porteur a abrogée le
 * 2026-12-03**, survivante un cran plus loin dans le lot qui la fermait.
 *
 * > Un correctif qui ferme une porte sur le contenu qu'un objet NOMME laisse
 * > ouvert le contenu qu'il PORTE. La question à poser au prédicat n'est pas
 * > « quels auteurs ce fil cite-t-il ? » mais « de qui est le contenu qu'on
 * > touche ? » — et un repost, une citation, une copie d'éphémère répondent
 * > autrement que le champ `authorId`.
 *
 * La loi appelée est `isBlockedWithContentAuthors` (#14242, #14247), celle que
 * les portes de republication, de citation et de partage emploient déjà : elle
 * lit l'auteur du post, ceux de sa source et de sa racine, et l'auteur
 * d'ORIGINE d'un contenu copié (`snapshotAuthorId`, qui survit au détachement de
 * la source éphémère). **Jamais une quatrième réécriture** de la règle —
 * `postVisibility.ts` écrit que le dépôt l'a déjà payée trois fois.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { threadContentAuthorsSeparatedFrom } from '../separatedCommentAuthors';

const ALICE = '507f1f77bcf86cd799430001';
const BOB = '507f1f77bcf86cd799430002';
const DAVE = '507f1f77bcf86cd799430003';
const CAROL = '507f1f77bcf86cd799430004';

const ROOT_ID = '507f1f77bcf86cd799430011';
const REPOST_ID = '507f1f77bcf86cd799430012';

type Ligne = {
  readonly id: string;
  readonly authorId: string;
  readonly repostOfId: string | null;
  readonly originalRepostOfId: string | null;
  readonly snapshotAuthorId: string | null;
};

const racine = (over: Partial<Ligne> = {}): Ligne => ({
  id: ROOT_ID, authorId: ALICE, repostOfId: null, originalRepostOfId: null, snapshotAuthorId: null, ...over,
});

const republication = (over: Partial<Ligne> = {}): Ligne => ({
  id: REPOST_ID, authorId: BOB, repostOfId: ROOT_ID, originalRepostOfId: null, snapshotAuthorId: null, ...over,
});

/**
 * Le fil de la republication : son commentaire est de Dave, son post est celui
 * de Bob. La tranche porte les TROIS champs que `loadCommentPostAcl` sélectionne
 * et qui disent si ce fil porte le contenu d'un autre — les omettre ferait de ce
 * harnais un monde où aucune republication n'existe.
 */
const filDe = (post: Ligne) => ({
  postId: post.id,
  authorId: DAVE,
  post: {
    id: post.id,
    authorId: post.authorId,
    visibility: PostVisibility.PUBLIC,
    visibilityUserIds: [] as string[],
    repostOfId: post.repostOfId,
    originalRepostOfId: post.originalRepostOfId,
    snapshotAuthorId: post.snapshotAuthorId,
  },
});

/**
 * `blocages` est posé PAR PAIRE et PAR SENS : un double à valeur fixe ne
 * distinguerait pas « la porte lit l'auteur du post » de « la porte lit l'auteur
 * de la racine », les deux rendant le même verdict sur un post ordinaire.
 */
function fauxPrisma(lignes: readonly Ligne[], blocages: ReadonlyArray<readonly [string, string]>, panne = false) {
  const lectures = { post: 0, blocage: 0 };
  return {
    lectures,
    prisma: {
      post: {
        findFirst: jest.fn<any>(async ({ where }: any) => {
          lectures.post += 1;
          if (panne) throw new Error('mongo indisponible');
          return lignes.find((l) => l.id === where.id) ?? null;
        }),
        findMany: jest.fn<any>(async ({ where }: any) => {
          lectures.post += 1;
          if (panne) throw new Error('mongo indisponible');
          const ids = (where?.id?.in ?? []) as readonly string[];
          return lignes.filter((l) => ids.includes(l.id));
        }),
      },
      user: {
        findFirst: jest.fn<any>(async ({ where }: any) => {
          lectures.blocage += 1;
          if (panne) throw new Error('mongo indisponible');
          const clauses = (where?.OR ?? []) as ReadonlyArray<any>;
          return clauses.some((c) => blocages.some(([qui, cible]) => c?.id === qui && c?.blockedUserIds?.has === cible))
            ? { id: 'x' }
            : null;
        }),
      },
    } as any,
  };
}

describe('#20721 bis — la porte d’AJOUT lit l’auteur de la RACINE d’une republication', () => {
  it('sépare quand l’auteur de la RACINE a bloqué le lecteur', async () => {
    const { prisma } = fauxPrisma([racine(), republication()], [[ALICE, CAROL]]);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(true);
  });

  it('sépare dans l’autre sens — le lecteur a bloqué l’auteur de la RACINE', async () => {
    const { prisma } = fauxPrisma([racine(), republication()], [[CAROL, ALICE]]);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(true);
  });

  /**
   * La racine NETTOYÉE : une story expirée que `ExpiredStoriesCleanupService` a
   * retirée laisse une republication dont la source n'existe plus, et
   * `snapshotAuthorId` est alors le SEUL champ qui nomme encore l'auteur
   * d'origine. C'est le cas où un contrôle écrit sur `repostOfId` ne verrait
   * plus personne.
   */
  it('sépare par `snapshotAuthorId` quand la racine a été nettoyée', async () => {
    const copie = republication({ repostOfId: null, snapshotAuthorId: ALICE });
    const { prisma } = fauxPrisma([copie], [[ALICE, CAROL]]);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(copie), CAROL)).toBe(true);
  });

  /** Une chaîne à deux niveaux : la racine est nommée par `originalRepostOfId`. */
  it('sépare sur une chaîne de republication à deux niveaux', async () => {
    const intermediaire = { id: '507f1f77bcf86cd799430013', authorId: BOB, repostOfId: ROOT_ID, originalRepostOfId: null, snapshotAuthorId: null };
    const feuille = { id: REPOST_ID, authorId: DAVE, repostOfId: intermediaire.id, originalRepostOfId: ROOT_ID, snapshotAuthorId: null };
    const { prisma } = fauxPrisma([racine(), intermediaire, feuille], [[ALICE, CAROL]]);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(feuille), CAROL)).toBe(true);
  });

  /** Contrôle POSITIF : sans lui, une porte qui refuse tout passerait les témoins ci-dessus. */
  it('ne sépare pas quand aucun auteur porté n’est en cause', async () => {
    const { prisma } = fauxPrisma([racine(), republication()], []);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(false);
  });

  it('sépare toujours par l’auteur du COMMENTAIRE, republication ou non', async () => {
    const { prisma } = fauxPrisma([racine(), republication()], [[DAVE, CAROL]]);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(true);
  });

  it('est FERMÉE sur l’échec de lecture', async () => {
    const { prisma } = fauxPrisma([racine(), republication()], [], true);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(true);
  });

  /**
   * Une publication INTROUVABLE répond « séparé » : c'est le fail-closed de
   * `isBlockedWithContentAuthors`, et il vaut mieux ici qu'un `false` qui
   * ouvrirait la porte sur un identifiant que rien ne décrit.
   */
  it('est FERMÉE quand la publication du fil est introuvable', async () => {
    const { prisma } = fauxPrisma([], []);
    expect(await threadContentAuthorsSeparatedFrom(prisma, filDe(republication()), CAROL)).toBe(true);
  });
});
