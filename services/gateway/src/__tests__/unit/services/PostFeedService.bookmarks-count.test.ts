/**
 * `PostFeedService.countBookmarks` — le compte des publications enregistrées de
 * « Mes contenus » (#19398). Il suit ce que la liste servirait au même instant :
 * il LIT la même clause (`getBookmarks` et le compte la composent au même
 * endroit), jamais une copie qui dériverait.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { PostFeedService } from '../../../services/PostFeedService';

type Where = Record<string, unknown>;

function fakePrisma(options: { count: number; rows?: readonly Record<string, unknown>[] }) {
  const counted: Where[] = [];
  const listed: Where[] = [];
  const empty = new Proxy(
    {},
    { get: (_t, method) => async () => (method === 'count' ? 0 : method === 'findUnique' || method === 'findFirst' ? null : []) },
  );
  const prisma = new Proxy(
    {
      postBookmark: {
        count: async (args: { where: Where }) => {
          counted.push(args.where);
          return options.count;
        },
        findMany: async (args: { where: Where }) => {
          listed.push(args.where);
          return options.rows ?? [];
        },
      },
    } as Record<string, unknown>,
    { get: (target, model: string) => target[model] ?? empty },
  );
  return { prisma: prisma as never, counted, listed };
}

describe('PostFeedService.countBookmarks — la même clause que la liste', () => {
  it('rend le compte lu par la base, jamais une pagination', async () => {
    const { prisma, counted } = fakePrisma({ count: 112 });

    const total = await new PostFeedService(prisma).countBookmarks('68b000000000000000000001');

    expect(total).toBe(112);
    expect(counted).toHaveLength(1);
  });

  it("compte avec la clause EXACTE de la liste : titulaire, publication non supprimée, audience relue", async () => {
    const { prisma, counted, listed } = fakePrisma({ count: 3 });
    const service = new PostFeedService(prisma);

    await service.getBookmarks('68b000000000000000000001', undefined, 20);
    await service.countBookmarks('68b000000000000000000001');

    expect(counted[0]).toEqual(listed[0]);
    expect(counted[0]).toMatchObject({ userId: '68b000000000000000000001', post: { is: expect.objectContaining({ deletedAt: expect.anything() }) } });
  });

  it("ne se laisse pas gonfler par un curseur : la clause du compte n'en porte jamais", async () => {
    const { prisma, counted } = fakePrisma({ count: 1 });

    await new PostFeedService(prisma).countBookmarks('68b000000000000000000001');

    expect(counted[0]).not.toHaveProperty('OR');
  });
});

jest.setTimeout(10000);
