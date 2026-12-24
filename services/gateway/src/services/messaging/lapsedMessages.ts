import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

/**
 * LES MESSAGES ÉCHUS QU'IL RESTE À ANNONCER, ET L'INDEX QUI LES TROUVE (#26334).
 *
 * Prisma envoie ses filtres sous `$expr`, et MongoDB ne prend JAMAIS un index
 * partiel pour une telle requête (mesuré sur 8.0.40) : le balayage relirait tous
 * les messages de la base, chaque minute. La question se pose donc en filtre
 * natif, dans les mots de l'index : le planificateur ne le choisit que si la
 * requête répète son expression partielle, telle quelle.
 *
 * Une ligne annoncée quitte l'index : les échus conservés ne coûtent rien à
 * chaque passe. Un message SUPPRIMÉ n'y entre pas non plus : le marquer échu le
 * ferait passer pour conservé, et la conservation (#26336) rouvrirait ce que son
 * auteur a retiré. Témoin sur un vrai serveur : `sweep-on-mongo.test.ts`.
 */
export const LIFETIME_TO_ANNOUNCE = { lifetimeEndsAt: { $type: 'date' }, lifetimeAnnouncedAt: null, deletedAt: null } as const;

const idOf = (row: Prisma.JsonValue): readonly string[] => {
  const id = row !== null && typeof row === 'object' && !Array.isArray(row) ? row._id : null;
  const hex = id !== null && typeof id === 'object' && !Array.isArray(id) ? id?.$oid : id;
  return typeof hex === 'string' ? [hex] : [];
};

/** Les identifiants, du plus anciennement échu au plus récent. PROPAGE : sans réponse, le balayage n'annonce rien. */
export async function lapsedMessageIds(
  prisma: Pick<PrismaClient, 'message'>,
  { now, take }: { readonly now: Date; readonly take: number },
): Promise<readonly string[]> {
  const rows: Prisma.JsonValue = await prisma.message.findRaw({
    filter: { ...LIFETIME_TO_ANNOUNCE, lifetimeEndsAt: { ...LIFETIME_TO_ANNOUNCE.lifetimeEndsAt, $lte: { $date: now.toISOString() } } },
    options: { projection: { _id: 1 }, sort: { lifetimeEndsAt: 1 }, limit: take },
  });
  return Array.isArray(rows) ? rows.flatMap(idOf) : [];
}
