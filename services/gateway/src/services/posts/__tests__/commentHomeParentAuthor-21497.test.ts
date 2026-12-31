/**
 * **#21497 — RÉPONDRE SOUS LE COMMENTAIRE D'UN AUTEUR QUI VOUS A BLOQUÉ.**
 *
 * `admitCommentHome` lisait les auteurs du POST — l'original et la
 * republication traversée — et **jamais l'auteur du commentaire PARENT**. Pire :
 * sur un post ordinaire (`!through`), le parent n'était pas lu DU TOUT.
 *
 * Bob commente sous la publication PUBLIQUE d'Alice. Bob bloque Carol. La liste
 * TAIT le commentaire de Bob à Carol depuis #20205. Carol répondait quand même
 * dessous : la ligne s'écrivait, le `replyCount` de Bob montait, et la réponse
 * s'affichait sous son commentaire pour tous les autres lecteurs.
 *
 * ─── CE QUE CE LOT DIT DE #20721 ──────────────────────────────────────────
 *
 * #20721 a fermé les portes qui **NOMMENT** le commentaire — réagir, liker,
 * traduire, lister ses réponses. Celle-ci le **DÉSIGNE** sans le nommer : son
 * argument est un `parentId`, et elle n'appelle aucun des verdicts dont on avait
 * énuméré les appelants.
 *
 * > L'énumération des appelants d'un verdict trouve les portes qui l'appellent.
 * > Elle ne peut pas trouver celles qui ne l'appellent pas. La question qui les
 * > attrape est **« quels sont tous les gestes dont ce commentaire est
 * > l'ARGUMENT ? »**.
 *
 * ─── ET LA FORME DU REFUS EST LA MOITIÉ DE LA RÈGLE ───────────────────────
 *
 * Le refus est `PARENT_NOT_FOUND`, mot pour mot ce que lève
 * `PostCommentService` pour un `parentId` inexistant. Un refus d'une autre
 * forme — `NOT_FOUND`, qui rend « post introuvable » — distinguerait les deux
 * mondes et serait l'oracle d'existence d'#21496, une porte plus loin.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { admitCommentHome } from '../commentHome';

const CAROL = '507f1f77bcf86cd799421497';
const BOB = '507f1f77bcf86cd799421498';
const ALICE = '507f1f77bcf86cd799421499';
const POST_ID = '507f1f77bcf86cd79942149a';
const PARENT_ID = '507f1f77bcf86cd79942149b';

/** La publication d'Alice, ordinaire : pas de republication traversée. */
const CIBLE = {
  id: POST_ID,
  authorId: ALICE,
  type: 'POST',
  visibility: 'PUBLIC',
  visibilityUserIds: [] as string[],
  expiresAt: null,
  communityId: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  commentsDisabled: false,
} as any;

type Blocage = 'aucun' | 'le-parent-a-bloque' | 'le-repondeur-a-bloque-le-parent' | 'l-auteur-du-post-a-bloque' | 'panne';

const PAIRES: Readonly<Record<string, readonly [string, string]>> = {
  'le-parent-a-bloque': [BOB, CAROL],
  'le-repondeur-a-bloque-le-parent': [CAROL, BOB],
  'l-auteur-du-post-a-bloque': [ALICE, CAROL],
};

function fauxPrisma(blocage: Blocage, parent: { authorId: string } | null = { authorId: BOB }) {
  const lectures = { parent: 0 };
  return {
    lectures,
    prisma: {
      // La première garde (#14278) relit le post par la loi des auteurs
      // portés : même ligne que `CIBLE`, sans source ni copie.
      post: {
        findFirst: jest.fn<any>(async ({ where }: any) =>
          where?.id === POST_ID
            ? { authorId: ALICE, repostOfId: null, originalRepostOfId: null, snapshotAuthorId: null }
            : null,
        ),
        findMany: jest.fn<any>(async () => []),
      },
      postComment: {
        findFirst: jest.fn<any>(async () => {
          lectures.parent += 1;
          return parent === null ? null : { postId: POST_ID, authorId: parent.authorId };
        }),
      },
      user: {
        findFirst: jest.fn<any>(async ({ where }: any) => {
          if (blocage === 'panne') throw new Error('mongo indisponible');
          const attendu = PAIRES[blocage];
          const clauses = (where?.OR ?? []) as ReadonlyArray<any>;
          return clauses.some((c) => attendu && c?.id === attendu[0] && c?.blockedUserIds?.has === attendu[1]) ? { id: 'x' } : null;
        }),
      },
    } as any,
  };
}

describe('#21497 — la porte d’un commentaire lit l’auteur de son PARENT', () => {
  it.each<Exclude<Blocage, 'aucun' | 'l-auteur-du-post-a-bloque' | 'panne'>>(['le-parent-a-bloque', 'le-repondeur-a-bloque-le-parent'])(
    'refuse la réponse comme un PARENT INTROUVABLE : %s',
    async (blocage) => {
      const { prisma } = fauxPrisma(blocage);
      const admission = await admitCommentHome(prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
      expect(admission).toEqual({ refusal: 'PARENT_NOT_FOUND' });
    },
  );

  /**
   * FERMÉ sur l'échec : `isBlockedWithAny` rend `true` quand la lecture ne
   * conclut pas. Le refus est alors celui du POST — la première garde tombe
   * avant d'atteindre le parent — et c'est juste : on ne range pas un
   * commentaire sans savoir ce qui le sépare.
   */
  it('est FERMÉE sur l’échec de la lecture de blocage', async () => {
    const { prisma } = fauxPrisma('panne');
    const admission = await admitCommentHome(prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
    expect(admission.refusal).toBeDefined();
    expect(admission.home).toBeUndefined();
  });

  /** L'auteur du POST garde sa porte, et son refus garde SA forme — deux mondes distincts. */
  it('refuse par l’auteur du POST comme un POST introuvable, pas comme un parent', async () => {
    const { prisma } = fauxPrisma('l-auteur-du-post-a-bloque');
    const admission = await admitCommentHome(prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
    expect(admission).toEqual({ refusal: 'NOT_FOUND' });
  });

  /** Contrôle POSITIF : sans lui, une porte qui refuse tout passerait les témoins ci-dessus. */
  it('admet la réponse quand aucun blocage ne sépare du parent ni du post', async () => {
    const { prisma } = fauxPrisma('aucun');
    const admission = await admitCommentHome(prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
    expect(admission.refusal).toBeUndefined();
    expect(admission.home).toEqual({ id: POST_ID, authorId: ALICE, path: 'original' });
  });

  /**
   * UN PARENT ABSENT EST REFUSÉ ICI, SOUS LE MÊME VERDICT QU'UN PARENT BLOQUÉ.
   *
   * Ce témoin a d'abord été écrit à l'envers — « la loi laisse un parent absent
   * au verdict du service, sans le refuser elle-même », au motif que le dire
   * deux fois ferait diverger les deux verdicts. `dev` a tranché l'inverse dans
   * le même cycle, et sa version est la bonne : refuser ICI rend les DEUX
   * mondes indiscernables (`PARENT_NOT_FOUND` dans les deux cas), là où
   * déléguer laissait la loi rendre `undefined` — donc ADMETTRE — pour un
   * parent qui n'existe pas. C'est un oracle d'existence de moins, et la
   * frontière que l'ancienne rédaction voulait geler était la mauvaise.
   *
   * Conservé en l'état par #18654 : la correction de `dev` se garde, le lot s'y
   * adapte.
   */
  it('refuse un parent ABSENT comme un parent BLOQUÉ — aucun oracle d\'existence', async () => {
    const absent = await admitCommentHome(fauxPrisma('aucun', null).prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
    const bloque = await admitCommentHome(fauxPrisma('le-parent-a-bloque').prisma, CIBLE, { commenterId: CAROL, parentId: PARENT_ID });
    expect(absent).toEqual({ refusal: 'PARENT_NOT_FOUND' });
    expect(absent).toEqual(bloque);
  });

  /**
   * **UN COMMENTAIRE DE PREMIER NIVEAU NE PAIE RIEN** : sans `parentId`, aucune
   * lecture de parent. C'est le chemin le plus fréquent du fil, et le témoin le
   * mesure plutôt que de l'espérer.
   */
  it('ne lit AUCUN parent pour un commentaire de premier niveau', async () => {
    const { prisma, lectures } = fauxPrisma('aucun');
    const admission = await admitCommentHome(prisma, CIBLE, { commenterId: CAROL });
    expect(admission.refusal).toBeUndefined();
    expect(lectures.parent).toBe(0);
  });
});
