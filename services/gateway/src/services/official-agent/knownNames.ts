import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readByIds } from '../../utils/read-by-ids';
import { amisPresentsOuPasses } from '../friendship';

/**
 * Les noms qu'une personne peut écrire sans y penser (#24284) : le sien, ceux de ses amis
 * d'aujourd'hui et d'hier, ses surnoms et son carnet d'adresses. Ils servent à masquer, et à rien
 * d'autre : ils ne sortent pas de la passerelle. Tout se lit, page après page : un nom oublié
 * partirait en clair. Une lecture en échec LÈVE, et rien ne part au modèle.
 */
type KnownNamesPrisma = Pick<PrismaClient, 'user' | 'friendRequest' | 'userRelation' | 'contactAlias' | 'userContact'>;

const NAMES_PER_READ = 1000;
const PERSON = { username: true, displayName: true, firstName: true, lastName: true } as const;

type Person = { readonly username: string; readonly displayName: string | null; readonly firstName: string | null; readonly lastName: string | null };

const namesOf = (person: Person | null | undefined): readonly (string | null)[] =>
  person ? [person.displayName, [person.firstName, person.lastName].filter(Boolean).join(' '), person.username] : [];

type Page = { readonly take: number; readonly orderBy: { readonly id: 'asc' }; readonly cursor?: { readonly id: string }; readonly skip?: number };

async function everyRow<T extends { readonly id: string }>(read: (page: Page) => Promise<readonly T[]>): Promise<readonly T[]> {
  const rows: T[] = [];
  for (;;) {
    const last = rows.at(-1);
    const page = await read({ take: NAMES_PER_READ, orderBy: { id: 'asc' }, ...(last ? { cursor: { id: last.id }, skip: 1 } : {}) });
    rows.push(...page);
    if (page.length < NAMES_PER_READ) return rows;
  }
}

export async function namesKnownTo(prisma: KnownNamesPrisma, userId: string): Promise<readonly string[]> {
  const [self, friends, aliases, contacts] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: PERSON }),
    amisPresentsOuPasses(prisma, userId).then((ids) => readByIds(ids, (part) => prisma.user.findMany({ where: { id: { in: part } }, select: PERSON }))),
    everyRow((page) => prisma.contactAlias.findMany({ where: { ownerId: userId }, select: { id: true, name: true }, ...page })),
    everyRow((page) => prisma.userContact.findMany({ where: { ownerId: userId }, select: { id: true, displayName: true, usernames: true }, ...page })),
  ]);
  const written = [
    ...namesOf(self),
    ...friends.flatMap(namesOf),
    ...aliases.map((alias) => alias.name),
    ...contacts.flatMap((contact) => [contact.displayName, ...contact.usernames]),
  ];
  return [...new Set(written.filter((name): name is string => typeof name === 'string' && name.trim().length > 0))];
}
