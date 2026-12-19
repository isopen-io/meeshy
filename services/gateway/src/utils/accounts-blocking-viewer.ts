/**
 * LES COMPTES QUI ONT BLOQUÉ UN LECTEUR, parmi des identifiants donnés (#23242).
 *
 * Requête POSITIVE (`blockedUserIds: { has: lecteur }`) : un `NOT` sur un champ
 * absent écarterait sur MongoDB tous les comptes qui ne l'ont jamais écrit. Un
 * lecteur sans compte (invité de lien) n'est dans aucune liste de blocage, et
 * l'ensemble rendu est alors vide.
 */
export type BlockersPrisma = {
  readonly user: {
    findMany(args: { where: Record<string, unknown>; select: Record<string, unknown> }): Promise<readonly Record<string, unknown>[]>;
  };
};

export async function accountsBlockingViewer(
  prisma: BlockersPrisma,
  viewerId: string,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.user.findMany({
    where: { id: { in: [...new Set(ids)] }, blockedUserIds: { has: viewerId } },
    select: { id: true },
  });
  return new Set(rows.map((row) => String(row['id'])));
}
