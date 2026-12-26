import type { PrismaClient } from '@meeshy/shared/prisma/client';

/**
 * Les noms qu'une personne peut écrire sans y penser (#24284) : le sien, ceux de ses amis,
 * ses surnoms et son carnet d'adresses. Ils servent à masquer, et à rien d'autre : ils ne
 * sortent pas de la passerelle. Une lecture en échec LÈVE, et rien ne part au modèle.
 */
type KnownNamesPrisma = Pick<PrismaClient, 'user' | 'friendRequest' | 'contactAlias' | 'userContact'>;

const NAMES_READ_MAX = 5000;
const PERSON = { username: true, displayName: true, firstName: true, lastName: true } as const;

type Person = { readonly username: string; readonly displayName: string | null; readonly firstName: string | null; readonly lastName: string | null };

const namesOf = (person: Person | null | undefined): readonly (string | null)[] =>
  person ? [person.displayName, [person.firstName, person.lastName].filter(Boolean).join(' '), person.username] : [];

export async function namesKnownTo(prisma: KnownNamesPrisma, userId: string): Promise<readonly string[]> {
  const [self, friendships, aliases, contacts] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: PERSON }),
    prisma.friendRequest.findMany({
      where: { status: 'accepted', OR: [{ senderId: userId }, { receiverId: userId }] },
      select: { senderId: true, sender: { select: PERSON }, receiver: { select: PERSON } },
      take: NAMES_READ_MAX,
    }),
    prisma.contactAlias.findMany({ where: { ownerId: userId }, select: { name: true }, take: NAMES_READ_MAX }),
    prisma.userContact.findMany({ where: { ownerId: userId }, select: { displayName: true, usernames: true }, take: NAMES_READ_MAX }),
  ]);
  const written = [
    ...namesOf(self),
    ...friendships.flatMap((friendship) => namesOf(friendship.senderId === userId ? friendship.receiver : friendship.sender)),
    ...aliases.map((alias) => alias.name),
    ...contacts.flatMap((contact) => [contact.displayName, ...contact.usernames]),
  ];
  return [...new Set(written.filter((name): name is string => typeof name === 'string' && name.trim().length > 0))];
}
