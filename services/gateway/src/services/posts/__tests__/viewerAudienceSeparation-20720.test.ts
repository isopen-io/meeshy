/**
 * **#20720 — LE FILTRE DES ACCÈS UNITAIRES LIT LE BLOCAGE.**
 *
 * `buildViewerVisibilityFilter` passait une liste de blocage VIDE à
 * `buildPostVisibilityOrFilter`, que celui-ci court-circuite
 * (`if (blockedAuthorIds.length === 0) return audience`) : **aucune clause de
 * séparation n'était posée**, et les quatre accès gardés par ce filtre — et par
 * lui seul — restaient ouverts à un lecteur séparé de l'auteur
 * (`PostService.getPostById`, `recordMediaDownloads`, `recordView`,
 * `recordEngagementBatch`).
 *
 * Son commentaire déléguait la règle à `canUserConsumePost` — une phrase de
 * #7184 qui dit une INTENTION, jamais un état, et que #20717 a rendue plus
 * crédible encore en faisant enfin recevoir la règle au délégataire, sans que
 * ces quatre appelants l'appellent pour autant.
 *
 * Les témoins ÉVALUENT le filtre contre des documents
 * (`matchesMongoWhere`) : un test qui compare la clause reçue à celle qu'il
 * attend ne vérifie que sa propre copie.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import { PostVisibility } from '@meeshy/shared/prisma/client';
import { matchesMongoWhere, type MongoDocument } from '../../../__tests__/helpers/mongo-where';

jest.mock('../communityVisibility', () => ({
  getCommunityCoMemberIds: jest.fn<any>(async () => []),
  getReadableCommunityIds: jest.fn<any>(async () => []),
}));

jest.mock('../feedFriends', () => ({
  loadFeedFriendIds: jest.fn<any>(async () => []),
  loadFeedCircles: jest.fn<any>(async () => ({ acquaintance: [], close: [], blood: [] })),
}));

import { buildViewerVisibilityFilter } from '../viewerAudience';

const LECTEUR = 'lecteur-20720';
const AUTEUR = 'auteur-20720';
const TIERS = 'tiers-20720';

/** Posé PAR SENS : un double à valeur fixe ne distingue pas les deux directions du blocage. */
type Blocage = 'aucun' | 'l-auteur-a-bloque' | 'le-lecteur-a-bloque' | 'panne';

function fauxPrisma(blocage: Blocage) {
  return {
    user: withBlockRawRead({
      /* « qui a bloqué le lecteur ? » */
      findMany: jest.fn<any>(async () => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        return blocage === 'l-auteur-a-bloque' ? [{ id: AUTEUR }] : [];
      }),
      /* « qui le lecteur a-t-il bloqué ? » */
      findUnique: jest.fn<any>(async () => {
        if (blocage === 'panne') throw new Error('mongo indisponible');
        return { blockedUserIds: blocage === 'le-lecteur-a-bloque' ? [AUTEUR] : [] };
      }),
    }),
    participant: { findMany: jest.fn<any>(async () => []) },
  } as any;
}

const postPublicDe = (authorId: string): MongoDocument => ({
  id: 'p-20720',
  authorId,
  visibility: PostVisibility.PUBLIC,
  visibilityUserIds: [],
  snapshotAuthorId: null,
});

describe('#20720 — le filtre d’un accès unitaire écarte l’auteur séparé', () => {
  it.each<Exclude<Blocage, 'aucun' | 'panne'>>(['l-auteur-a-bloque', 'le-lecteur-a-bloque'])(
    'écarte la publication PUBLIQUE de l’auteur séparé : %s',
    async (blocage) => {
      const filtre = await buildViewerVisibilityFilter(fauxPrisma(blocage), LECTEUR);
      expect(matchesMongoWhere(postPublicDe(AUTEUR), filtre as MongoDocument)).toBe(false);
    },
  );

  /** Contrôle POSITIF : sans lui, un filtre qui refuse tout passerait les témoins ci-dessus. */
  it('garde la publication PUBLIQUE d’un tiers, et celle du lecteur lui-même', async () => {
    const filtre = await buildViewerVisibilityFilter(fauxPrisma('l-auteur-a-bloque'), LECTEUR);
    expect(matchesMongoWhere(postPublicDe(TIERS), filtre as MongoDocument)).toBe(true);
    expect(matchesMongoWhere(postPublicDe(LECTEUR), filtre as MongoDocument)).toBe(true);
  });

  it('sans aucun blocage, la publication de l’auteur passe', async () => {
    const filtre = await buildViewerVisibilityFilter(fauxPrisma('aucun'), LECTEUR);
    expect(matchesMongoWhere(postPublicDe(AUTEUR), filtre as MongoDocument)).toBe(true);
  });

  /**
   * La COPIE d'un contenu éphémère porte les médias de son auteur d'ORIGINE et
   * survit au détachement de sa source : la clause de séparation la retire par
   * `snapshotAuthorId`, que seul le filtre sait lire. Un contrôle d'auteur écrit
   * à la main sur le chemin unitaire l'aurait manquée.
   */
  it('écarte la copie dont l’auteur d’ORIGINE est séparé, même republiée par un tiers', async () => {
    const filtre = await buildViewerVisibilityFilter(fauxPrisma('l-auteur-a-bloque'), LECTEUR);
    const copie = { ...postPublicDe(TIERS), snapshotAuthorId: AUTEUR };
    expect(matchesMongoWhere(copie, filtre as MongoDocument)).toBe(false);
  });

  /**
   * FERMÉ : une lecture de blocage qui ne conclut pas ne sert AUCUN filtre.
   * L'appelant répond alors 500, jamais un contenu — c'est la seule réponse
   * sûre, et la même que les quatre portes voisines.
   */
  it('est FERMÉE sur l’échec de lecture : aucun filtre n’est servi', async () => {
    await expect(buildViewerVisibilityFilter(fauxPrisma('panne'), LECTEUR)).rejects.toThrow();
  });

  /** Un visiteur sans compte n'a pas de blocage à lire, et n'en coûte aucune lecture. */
  it('ne lit RIEN pour un visiteur anonyme', async () => {
    const prisma = fauxPrisma('aucun');
    const filtre = await buildViewerVisibilityFilter(prisma, undefined);
    expect(filtre).toEqual({ visibility: PostVisibility.PUBLIC });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
