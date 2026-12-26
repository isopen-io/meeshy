/**
 * **#21499 — L'ouverture d'une publication VISIBLE ne relit pas le blocage.**
 *
 * Le filtre d'audience (`buildViewerVisibilityFilter`) écarte déjà tout auteur
 * séparé du lecteur, dans les deux sens (#20720). Quand la lecture FILTRÉE rend
 * la publication, l'auteur est donc prouvé non séparé : relire le blocage dans
 * `resolveReferenceAccess` coûtait un aller-retour de plus, en série, sur le
 * chemin nominal de `getPostById` et de `recordView`.
 *
 * La voie de SECOURS — le référencé hors audience, relu sans filtre — n'a pas
 * cette preuve : elle continue de lire le blocage (témoins de #20720).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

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

const LECTEUR = 'lecteur-21499';
const AUTEUR = 'auteur-21499';
const HEURE = 3600_000;

const publication = (overrides: Record<string, unknown> = {}) => ({
  id: 'post-21499',
  authorId: AUTEUR,
  type: 'STORY',
  visibility: 'PUBLIC',
  isQuote: false,
  repostOfId: null,
  originalRepostOfId: null,
  repostOf: null,
  expiresAt: null,
  postMentions: [],
  ...overrides,
});

type Base = {
  readonly visible: boolean;
  readonly post: ReturnType<typeof publication>;
  readonly reference: { expiredViewAt: Date | null } | null;
};

/**
 * Un double générique : chaque `modèle.méthode` est un `jest.fn` mémorisé. La
 * lecture FILTRÉE de la publication se reconnaît à son `where.OR` (la clause
 * d'audience) ; la relecture de secours n'en porte pas.
 */
function fauxPrisma(base: Base) {
  const models = new Map<string, Map<string, jest.Mock<any>>>();
  const answer = (model: string, method: string, args: any): unknown => {
    if (model === 'post' && method === 'findFirst') {
      const filtered = JSON.stringify(args?.where ?? {}).includes('"OR"');
      return filtered && !base.visible ? null : base.post;
    }
    if (model === 'postMention' && method === 'findUnique') return base.reference;
    if (model === 'user' && method === 'findUnique') return { blockedUserIds: [] };
    if (method === 'count') return 0;
    if (method.startsWith('findMany') || method === 'findRaw') return [];
    if (method === 'updateMany' || method === 'createMany') return { count: 0 };
    if (method === 'upsert' || method === 'create' || method === 'update') return {};
    return null;
  };
  const prisma = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === '$runCommandRaw') return async () => ({ ok: 1 });
      if (!models.has(model)) models.set(model, new Map());
      const methods = models.get(model)!;
      return new Proxy({}, {
        get: (_m, method: string) => {
          if (!methods.has(method)) methods.set(method, jest.fn<any>(async (args: any) => answer(model, method, args)));
          return methods.get(method);
        },
      });
    },
  }) as any;
  const blockReads = () =>
    (models.get('user')?.get('findFirst')?.mock.calls ?? []).filter(([args]: any) =>
      JSON.stringify(args?.where ?? {}).includes('blockedUserIds'),
    ).length;
  return { prisma, blockReads };
}

describe('#21499 — getPostById', () => {
  it('ne lit pas le blocage quand la lecture filtrée rend la publication', async () => {
    const { prisma, blockReads } = fauxPrisma({ visible: true, post: publication(), reference: null });
    const out = await new PostService(prisma).getPostById('post-21499', LECTEUR);
    expect(out?.id).toBe('post-21499');
    expect(blockReads()).toBe(0);
  });

  it('sert le même verdict de référence sur une publication visible expirée', async () => {
    const expiree = publication({ expiresAt: new Date(Date.now() - HEURE) });
    const consommee = { expiredViewAt: new Date(Date.now() - 30 * HEURE) };
    const { prisma, blockReads } = fauxPrisma({ visible: true, post: expiree, reference: consommee });
    const out = await new PostService(prisma).getPostById('post-21499', LECTEUR);
    expect(out?.referenceAccess).toBe('consumed');
    expect(blockReads()).toBe(0);
  });

  it('lit toujours le blocage sur la voie de secours du référencé hors audience', async () => {
    const { prisma, blockReads } = fauxPrisma({ visible: false, post: publication(), reference: { expiredViewAt: null } });
    const out = await new PostService(prisma).getPostById('post-21499', LECTEUR);
    expect(out?.referenceAccess).toBe('granted');
    expect(blockReads()).toBe(1);
  });
});

describe('#21499 — recordView', () => {
  it('ne lit pas le blocage quand la lecture filtrée rend la publication', async () => {
    const { prisma, blockReads } = fauxPrisma({ visible: true, post: publication(), reference: null });
    await new PostService(prisma).recordView('post-21499', LECTEUR);
    expect(blockReads()).toBe(0);
  });

  it('lit toujours le blocage sur la voie de secours', async () => {
    const { prisma, blockReads } = fauxPrisma({ visible: false, post: publication(), reference: { expiredViewAt: null } });
    await new PostService(prisma).recordView('post-21499', LECTEUR);
    expect(blockReads()).toBe(1);
  });
});
