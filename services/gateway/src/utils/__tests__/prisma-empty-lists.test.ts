import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '@meeshy/shared/prisma/client';
import { withoutEmptyLists } from '../prisma-empty-lists';

const NEVER = { AND: [{ id: '0'.repeat(24) }, { id: 'f'.repeat(24) }] };
const where = (filter: Readonly<Record<string, unknown>>, model = 'Post') => withoutEmptyLists(model, { where: filter }).where;

describe('un filtre qui porte une liste vide (#26570)', () => {
  it('un filtre sans liste vide revient LE MÊME, sans copie', () => {
    const args = { where: { authorId: 'a', OR: [{ id: { in: ['b'] } }, { AND: [{ type: 'POST' }] }] }, take: 20 };
    expect(withoutEmptyLists('Post', args)).toBe(args);
    expect(withoutEmptyLists('Post', undefined)).toBeUndefined();
    const everything = { take: 20 };
    expect(withoutEmptyLists('Post', everything)).toBe(everything);
  });

  it('retire d’un OR la branche qui ne peut rien trouver, et garde les autres telles quelles', () => {
    const mine = { authorId: 'a' };
    expect(where({ deletedAt: null, OR: [mine, { visibility: 'FRIENDS', authorId: { in: [] } }] })).toEqual({ deletedAt: null, OR: [mine] });
    expect(where({ AND: [{ OR: [mine, { id: { in: [] } }] }] })).toEqual({ AND: [{ OR: [mine] }] });
    expect(where({ AND: { OR: [mine, { id: { in: [] } }] } })).toEqual({ AND: { OR: [mine] } });
  });

  it('remplace par une contradiction un filtre qui ne peut rien trouver', () => {
    expect(where({ id: { in: [] } })).toEqual(NEVER);
    expect(where({ isActive: true, AND: [{ id: { in: [] } }] })).toEqual(NEVER);
    expect(where({ AND: { id: { in: [] } } })).toEqual(NEVER);
    expect(where({ OR: [{ id: { in: [] } }, { authorId: { in: [], not: null } }] })).toEqual(NEVER);
    expect(where({ OR: [] })).toEqual(NEVER);
  });

  it('garde la liste vide quand une branche voisine ne filtre rien : Prisma ignore cette branche, et le OR laisserait tout passer', () => {
    const blanks = [{}, { authorId: undefined }, { authorId: Prisma.skip }, { title: { contains: undefined, mode: 'insensitive' } }, { title: { mode: 'insensitive' } }, { AND: [] }, { NOT: {} }, { type: 'POST', authorId: undefined }];
    blanks.forEach((blank) => {
      const filter = { AND: [{ OR: [blank, { id: { in: [] } }] }] };
      expect(where(filter)).toBe(filter);
    });
  });

  it('un OR sans branche ne trouve rien au premier niveau, et ne ferme rien plus bas', () => {
    expect(where({ type: 'POST', OR: [] })).toEqual(NEVER);
    [{ AND: [{ OR: [] }] }, { AND: { OR: [] } }, { OR: [{ OR: [], type: 'POST' }] }].forEach((filter) => expect(where(filter)).toBe(filter));
  });

  it('ne touche pas à ce qu’une liste vide ne ferme pas', () => {
    const untouched = [
      { NOT: { id: { in: [] } } },
      { NOT: [{ OR: [{ id: { in: [] } }] }] },
      { id: { notIn: [] } },
      { id: { not: { in: [] } } },
      { AND: [] },
      { id: { in: undefined } },
      { OR: undefined },
      { participants: { none: { userId: { in: [] } } } },
      { createdAt: new Date(0) },
    ];
    untouched.forEach((filter) => expect(where(filter)).toBe(filter));
  });

  it('garde le reste de la requête', () => {
    expect(withoutEmptyLists('Post', { where: { id: { in: [] } }, select: { id: true }, take: 5 })).toEqual({ where: NEVER, select: { id: true }, take: 5 });
  });

  it('laisse tel quel un modèle sans champ `id`, où la contradiction serait refusée', () => {
    const never = { where: { userId: { in: [] } } };
    expect(withoutEmptyLists('UserEventSeq', never)).toBe(never);
  });

  it('la passerelle pose la règle sur son client', () => {
    expect(readFileSync(join(__dirname, '../../server.ts'), 'utf8')).toContain('this.prisma = skipEmptyLists(logPrismaErrors(');
  });
});
