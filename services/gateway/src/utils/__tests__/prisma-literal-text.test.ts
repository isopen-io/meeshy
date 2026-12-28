import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { createGatewayPrisma } from '../gateway-prisma';
import { withLiteralText } from '../prisma-literal-text';

// Le harnais remplace le client par un bouchon : ce témoin exige le vrai, sans jamais se connecter.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../packages/shared/prisma/client'));

describe('withLiteralText — un texte cherché n’est jamais un motif', () => {
  it.each(['contains', 'startsWith', 'endsWith'])('échappe `%s`, quelle que soit la casse demandée', (filter) => {
    expect(withLiteralText({ where: { bio: { [filter]: 'c++ :)' } } })).toEqual({ where: { bio: { [filter]: 'c\\+\\+ :\\)' } } });
  });

  it('échappe une égalité insensible à la casse, et laisse une égalité exacte', () => {
    const address = 'paul+meeshy@x.fr';
    expect(withLiteralText({ where: { email: { equals: address, mode: 'insensitive' } } }))
      .toEqual({ where: { email: { equals: 'paul\\+meeshy@x\\.fr', mode: 'insensitive' } } });
    expect(withLiteralText({ where: { email: { equals: address }, username: address } }))
      .toEqual({ where: { email: { equals: address }, username: address } });
  });

  it('échappe chaque entrée d’une liste insensible, et laisse une liste exacte', () => {
    expect(withLiteralText({ where: { username: { in: ['a.b', 'c'], mode: 'insensitive' } } }))
      .toEqual({ where: { username: { in: ['a\\.b', 'c'], mode: 'insensitive' } } });
    expect(withLiteralText({ where: { username: { in: ['a.b'] } } })).toEqual({ where: { username: { in: ['a.b'] } } });
  });

  it('porte l’insensibilité jusque dans `not`', () => {
    expect(withLiteralText({ where: { email: { mode: 'insensitive', not: { equals: 'a.b' } } } }))
      .toEqual({ where: { email: { mode: 'insensitive', not: { equals: 'a\\.b' } } } });
    expect(withLiteralText({ where: { email: { mode: 'insensitive', not: 'a.b' } } }))
      .toEqual({ where: { email: { mode: 'insensitive', not: 'a\\.b' } } });
  });

  it('atteint les combinaisons, les relations, et les filtres rangés dans `select` et `include`', () => {
    const filter = { content: { contains: '*' } };
    const literal = { content: { contains: '\\*' } };
    expect(withLiteralText({
      where: { OR: [{ NOT: filter }, { participants: { some: { AND: [filter] } } }] },
      include: { messages: { where: filter, select: { replies: { where: filter } } }, _count: { select: { messages: { where: filter } } } },
    })).toEqual({
      where: { OR: [{ NOT: literal }, { participants: { some: { AND: [literal] } } }] },
      include: { messages: { where: literal, select: { replies: { where: literal } } }, _count: { select: { messages: { where: literal } } } },
    });
  });

  it('remplace un caractère nul, que MongoDB refuse dans un motif', () => {
    expect(withLiteralText({ where: { bio: { contains: 'a\0b' } } })).toEqual({ where: { bio: { contains: 'a\\x00b' } } });
  });

  it('ne touche jamais ce qui s’écrit, ni une valeur comparée en bloc', () => {
    const args = {
      where: { id: '64a', payload: { equals: { contains: 'a.b' } } },
      data: { bio: 'a+b.*', settings: { where: { bio: { contains: 'a.b' } } } },
    };
    expect(withLiteralText(args)).toBe(args);
  });

  it('rend la même référence quand il n’y a rien à échapper', () => {
    const args = { where: { id: '64a', createdAt: { gt: new Date(0) }, bio: { contains: 'bonjour' } }, take: 5 };
    expect(withLiteralText(args)).toBe(args);
    expect(withLiteralText(undefined)).toBeUndefined();
  });
});

describe('createGatewayPrisma', () => {
  it('échappe ce que TOUTE requête envoie à la base', async () => {
    const sent: unknown[] = [];
    const prisma = createGatewayPrisma().$extends({
      query: { $allModels: { $allOperations: async ({ args }) => { sent.push(args); return []; } } },
    });

    await prisma.user.findMany({ where: { bio: { equals: 'a+b', mode: 'insensitive' } } });

    expect(sent).toEqual([{ where: { bio: { equals: 'a\\+b', mode: 'insensitive' } } }]);
  });
});

describe('les clients de la passerelle', () => {
  const root = path.resolve(__dirname, '../..');
  const isOutil = (file: string) => file.endsWith('Cli.ts') || file.startsWith('migrations/');

  it('un seul fichier ouvre un client, hors outils lancés à la main', () => {
    const openers = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.includes('__tests__') && !isOutil(file))
      .filter((file) => readFileSync(path.join(root, file), 'utf8').includes('new PrismaClient('));

    expect(openers).toEqual(['utils/gateway-prisma.ts']);
  });
});
