/**
 * **#20720 — LES CINQ ACCÈS UNITAIRES, UN TÉMOIN CHACUN.**
 *
 * #20717 a posé la lecture du blocage dans `canUserConsumePost`, le domicile que
 * `viewerAudience.ts` désignait depuis #7184. Son audit adversarial a mesuré que
 * **cinq accès unitaires ne passent pas par cette fonction** — `PostService`
 * n'importe de `postVisibility` que `isEphemeralPostType` et `RepostPassage` —
 * et que le lot les avait comptés à tort parmi les portes qu'il fermait, en
 * lisant la phrase de délégation dont il venait de prouver qu'elle désignait un
 * domicile vide.
 *
 * Scénario : Alice publie en `PUBLIC`, puis bloque Carol. Carol tient
 * l'identifiant (notification d'avant le blocage, lien partagé, cache client).
 * Avant ce lot, `GET /posts/<id>` rendait **200** et le contenu, et
 * `POST /posts/<id>/view` comptait la vue — **faisant APPARAÎTRE Carol dans la
 * liste des vues d'Alice**. Le blocage n'empêchait pas la lecture et laissait le
 * lecteur bloqué se SIGNALER à la personne qui l'avait bloqué.
 *
 * Chaque témoin exerce la visibilité `PUBLIC` : c'est le seul rang où il peut
 * tomber, puisque tout rang plus restrictif refuse déjà pour une autre raison.
 *
 * Le `where` est RÉELLEMENT évalué (`findFirstIn`) : un double qui rend sa ligne
 * quoi qu'on lui demande passerait aussi bien avec la clause qu'avec son
 * absence.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import { findFirstIn, type MongoDocument } from '../../../helpers/mongo-where';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

jest.mock('../../../../services/posts/communityVisibility', () => ({
  getCommunityCoMemberIds: jest.fn<any>(async () => []),
  getReadableCommunityIds: jest.fn<any>(async () => []),
}));

jest.mock('../../../../services/ZmqSingleton', () => ({
  ZMQSingleton: { getInstanceSync: jest.fn<any>().mockReturnValue(null) },
}));

import { PostService } from '../../../../services/PostService';

const CAROL = 'carol-20720';
const ALICE = 'alice-20720';
const POST_ID = 'post-20720';
const MEDIA_ID = 'media-20720';

type Blocage = 'aucun' | 'alice-a-bloque' | 'carol-a-bloque';

/** La publication PUBLIQUE d'Alice, telle qu'elle est en base. */
const PUBLICATION: MongoDocument = {
  id: POST_ID,
  authorId: ALICE,
  type: 'POST',
  visibility: 'PUBLIC',
  visibilityUserIds: [],
  snapshotAuthorId: null,
  /* PAS de clé `deletedAt` : `NOT_DELETED` est `{ isSet: false }`, et une clé
     PRÉSENTE à `null` ne l'apparie pas — c'est le piège que `mongo-where`
     documente, et un double qui rendrait sa ligne quoi qu'on demande le
     masquerait. */
  expiresAt: null,
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  repostOf: null,
  postMentions: [],
};

/**
 * `reference` posée ⇒ Carol est NOMMÉE dans la publication : c'est la voie de
 * SECOURS que les deux relectures sans filtre empruntent, et sans elle le
 * témoin ne distinguerait pas « le filtre ferme » de « la référence ferme ».
 */
function monter(blocage: Blocage, options: { reference?: boolean } = {}) {
  const lectures = { blocage: 0 };
  const prisma = {
    user: withBlockRawRead({
      findMany: jest.fn<any>(async () => (blocage === 'alice-a-bloque' ? [{ id: ALICE }] : [])),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: blocage === 'carol-a-bloque' ? [ALICE] : [] })),
      findFirst: jest.fn<any>(async ({ where }: any) => {
        lectures.blocage += 1;
        const clauses = (where?.OR ?? []) as ReadonlyArray<any>;
        const attendu: readonly [string, string] | undefined =
          blocage === 'alice-a-bloque' ? [ALICE, CAROL] : blocage === 'carol-a-bloque' ? [CAROL, ALICE] : undefined;
        return clauses.some((c) => attendu && c?.id === attendu[0] && c?.blockedUserIds?.has === attendu[1])
          ? { id: 'x' }
          : null;
      }),
    }),
    participant: { findMany: jest.fn<any>(async () => []) },
    friendRequest: { findMany: jest.fn<any>(async () => []) },
    communityMember: { findMany: jest.fn<any>(async () => []) },
    post: {
      findFirst: jest.fn<any>(findFirstIn([PUBLICATION])),
      count: jest.fn<any>(async () => 0),
      findMany: jest.fn<any>(async () => []),
      update: jest.fn<any>(async () => PUBLICATION),
    },
    postReaction: { findMany: jest.fn<any>(async () => []) },
    postBookmark: { findFirst: jest.fn<any>(async () => null), findMany: jest.fn<any>(async () => []) },
    postView: {
      findUnique: jest.fn<any>(async () => null),
      findFirst: jest.fn<any>(async () => null),
      findMany: jest.fn<any>(async () => []),
      create: jest.fn<any>(async () => ({ id: 'v-1' })),
      upsert: jest.fn<any>(async () => ({ id: 'v-1' })),
      update: jest.fn<any>(async () => ({ id: 'v-1' })),
    },
    postMedia: { findMany: jest.fn<any>(async () => [{ id: MEDIA_ID }]), updateMany: jest.fn<any>(async () => ({ count: 1 })) },
    postMediaDownload: { createMany: jest.fn<any>(async () => ({ count: 1 })) },
    postEngagement: {
      findUnique: jest.fn<any>(async () => null),
      findFirst: jest.fn<any>(async () => null),
      create: jest.fn<any>(async () => ({ id: 'e-1' })),
      update: jest.fn<any>(async () => ({ id: 'e-1' })),
      upsert: jest.fn<any>(async () => ({ id: 'e-1' })),
    },
    pairInteractionDay: { update: jest.fn<any>(async () => ({})), upsert: jest.fn<any>(async () => ({})) },
    $runCommandRaw: jest.fn<any>(async () => ({ ok: 1 })),
    postMention: {
      findUnique: jest.fn<any>(async () => (options.reference === true ? { expiredViewAt: null } : null)),
      updateMany: jest.fn<any>(async () => ({ count: 0 })),
    },
  } as any;
  return { service: new PostService(prisma), prisma, lectures };
}

const SEPARATIONS: ReadonlyArray<Exclude<Blocage, 'aucun'>> = ['alice-a-bloque', 'carol-a-bloque'];

describe('#20720 — les accès unitaires refusent un lecteur séparé', () => {
  describe('GET /posts/:postId — PostService.getPostById', () => {
    it.each(SEPARATIONS)('refuse par le FILTRE : %s', async (blocage) => {
      const { service } = monter(blocage);
      expect(await service.getPostById(POST_ID, CAROL)).toBeNull();
    });

    /** La voie de SECOURS : Carol est NOMMÉE, donc le filtre n'est plus seul à décider. */
    it.each(SEPARATIONS)('refuse par la voie de la RÉFÉRENCE : %s', async (blocage) => {
      const { service } = monter(blocage, { reference: true });
      expect(await service.getPostById(POST_ID, CAROL)).toBeNull();
    });

    it('sert la publication sans blocage — contrôle positif', async () => {
      const { service } = monter('aucun');
      expect(await service.getPostById(POST_ID, CAROL)).not.toBeNull();
    });
  });

  describe('POST /posts/:postId/view — recordView', () => {
    it.each(SEPARATIONS)('ne compte RIEN et n’écrit aucune vue : %s', async (blocage) => {
      const { service, prisma } = monter(blocage, { reference: true });
      expect(await service.recordView(POST_ID, CAROL)).toBe(false);
      expect(prisma.postView.create).not.toHaveBeenCalled();
      expect(prisma.postView.upsert).not.toHaveBeenCalled();
    });

    it('compte la vue sans blocage — contrôle positif', async () => {
      const { service } = monter('aucun');
      expect(await service.recordView(POST_ID, CAROL)).toBe(true);
    });
  });

  describe('téléchargement de média — recordMediaDownloads', () => {
    it.each(SEPARATIONS)('refuse et n’écrit aucun historique : %s', async (blocage) => {
      const { service, prisma } = monter(blocage);
      expect(await service.recordMediaDownloads(POST_ID, CAROL, { mediaIds: [MEDIA_ID], surface: 'detail' })).toBeNull();
      expect(prisma.postMediaDownload.createMany).not.toHaveBeenCalled();
    });

    it('enregistre sans blocage — contrôle positif', async () => {
      const { service } = monter('aucun');
      expect(await service.recordMediaDownloads(POST_ID, CAROL, { mediaIds: [MEDIA_ID], surface: 'detail' }))
        .toEqual({ recorded: 1 });
    });
  });

  describe('lot d’engagement — recordEngagementBatch', () => {
    const session = { postId: POST_ID, sessionId: 's-1', dwellMs: 1200, startedAt: new Date(), surface: 'feed' } as any;

    it.each(SEPARATIONS)('ne crédite aucune session : %s', async (blocage) => {
      const { service } = monter(blocage, { reference: true });
      expect(await service.recordEngagementBatch([session], CAROL)).toBe(0);
    });

    it('crédite la session sans blocage — contrôle positif', async () => {
      const { service } = monter('aucun');
      expect(await service.recordEngagementBatch([session], CAROL)).toBe(1);
    });
  });

  /**
   * **`deletePost` NE PORTE PAS DE RÈGLE DE BLOCAGE, ET C'EST ÉCRIT.**
   *
   * Supprimer SA publication ne concerne aucun blocage, et un modérateur n'est
   * pas un lecteur : la porte exige l'auteur ou un rôle de plateforme, et ne lit
   * aucune visibilité. Ce témoin gèle la décision par son COÛT — aucune lecture
   * de blocage —, qui est aussi ce qui invalide la seconde raison écrite du refus
   * de #7184 (« deux lectures à chaque suppression ») : cet appel n'a jamais
   * traversé le filtre.
   */
  describe('deletePost — aucune règle de blocage, par décision', () => {
    it('supprime la publication de son auteur sans lire un seul blocage', async () => {
      const { service, prisma, lectures } = monter('aucun');
      await service.deletePost(POST_ID, ALICE, { actorRole: 'USER' }).catch(() => undefined);
      expect(lectures.blocage).toBe(0);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });
});
