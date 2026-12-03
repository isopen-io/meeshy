import type { PrismaClient } from '@meeshy/shared/prisma/client';

export const CONTACT_ALIAS_MAX = 80;

export type ContactAliasSource = 'address-book' | 'manual';

type AliasDb = Pick<PrismaClient, 'contactAlias' | 'userContact'>;

export const cleanAlias = (raw: string | null | undefined): string | null => {
  const clean = (raw ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, CONTACT_ALIAS_MAX) : null;
};

const isDuplicate = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

export type ReconciledContact = {
  readonly ownerId: string;
  readonly targetUserId: string;
  readonly name: string | null | undefined;
};

/**
 * La RÉCONCILIATION pose le nom du carnet, une fois (#21416) : une paire qui a
 * déjà sa ligne — posée plus tôt, changée ou vidée à la main — n'est pas
 * réécrite. Deux réconciliations concurrentes de la même paire convergent :
 * la seconde se heurte à l'unicité et se tait.
 */
export async function seedAliasesAtReconciliation(
  prisma: Pick<PrismaClient, 'contactAlias'>,
  contacts: readonly ReconciledContact[]
): Promise<number> {
  const named = contacts
    .map((contact) => ({ ownerId: contact.ownerId, targetUserId: contact.targetUserId, name: cleanAlias(contact.name) }))
    .filter((contact): contact is { ownerId: string; targetUserId: string; name: string } =>
      contact.name !== null && contact.ownerId !== contact.targetUserId);
  if (named.length === 0) return 0;

  const known = await prisma.contactAlias.findMany({
    where: { ownerId: { in: [...new Set(named.map((c) => c.ownerId))] }, targetUserId: { in: [...new Set(named.map((c) => c.targetUserId))] } },
    select: { ownerId: true, targetUserId: true },
  });
  const pairKey = (ownerId: string, targetUserId: string): string => `${ownerId}:${targetUserId}`;
  const taken = new Set(known.map((row) => pairKey(row.ownerId, row.targetUserId)));
  const fresh = [...new Map(
    named.filter((c) => !taken.has(pairKey(c.ownerId, c.targetUserId))).map((c) => [pairKey(c.ownerId, c.targetUserId), c] as const)
  ).values()];

  const written = await Promise.all(fresh.map((contact) =>
    prisma.contactAlias.create({ data: { ...contact, source: 'address-book' satisfies ContactAliasSource } })
      .then(() => 1)
      .catch((error: unknown) => {
        if (isDuplicate(error)) return 0;
        throw error;
      })
  ));
  return written.reduce((sum, one) => sum + one, 0);
}

/**
 * Le nom personnel que `ownerId` donne à chacun des comptes demandés. Une
 * ligne fait foi, y compris vidée (aucune entrée alors : on affiche le nom de
 * profil). Sans ligne — un contact rapproché avant #21416 —, le nom que le
 * carnet porte aujourd'hui sert de repli, sans rien écrire.
 */
export async function aliasesOf(
  prisma: AliasDb,
  ownerId: string,
  targetUserIds: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(targetUserIds.filter((id) => id !== ownerId))];
  if (ids.length === 0) return new Map();

  const rows = await prisma.contactAlias.findMany({
    where: { ownerId, targetUserId: { in: ids } },
    select: { targetUserId: true, name: true },
  });
  const settled = new Set(rows.map((row) => row.targetUserId));
  const unsettled = ids.filter((id) => !settled.has(id));
  const fiches = unsettled.length === 0
    ? []
    : await prisma.userContact.findMany({
        where: { ownerId, matchedUserId: { in: unsettled } },
        orderBy: { updatedAt: 'desc' },
        select: { matchedUserId: true, displayName: true },
      });

  const fromBook = fiches.reduce<ReadonlyMap<string, string>>((names, fiche) => {
    const name = cleanAlias(fiche.displayName);
    return fiche.matchedUserId === null || name === null || names.has(fiche.matchedUserId)
      ? names
      : new Map([...names, [fiche.matchedUserId, name]]);
  }, new Map());
  const fromRows = rows
    .map((row) => [row.targetUserId, cleanAlias(row.name)] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== null);

  return new Map([...fromBook, ...fromRows]);
}

export const aliasOf = async (prisma: AliasDb, ownerId: string, targetUserId: string): Promise<string | null> =>
  (await aliasesOf(prisma, ownerId, [targetUserId])).get(targetUserId) ?? null;

/** Le propriétaire change son nom pour quelqu'un, ou le vide (`null` : retour au nom de profil, pour de bon). */
export async function setAlias(
  prisma: Pick<PrismaClient, 'contactAlias'>,
  { ownerId, targetUserId, name }: { readonly ownerId: string; readonly targetUserId: string; readonly name: string | null }
): Promise<string | null> {
  const clean = cleanAlias(name);
  const source: ContactAliasSource = 'manual';
  await prisma.contactAlias.upsert({
    where: { ownerId_targetUserId: { ownerId, targetUserId } },
    create: { ownerId, targetUserId, name: clean, source },
    update: { name: clean, source },
  });
  return clean;
}
