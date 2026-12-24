import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

/**
 * LES MESSAGES ÉCHUS DONT LE CONTENU EST ENCORE DANS LA LIGNE, ET L'INDEX QUI
 * LES TROUVE (#26336).
 *
 * Trois marques, chacune portante : la fin a été annoncée, le message est
 * retiré, son contenu n'est pas encore parti. La deuxième écarte ce qui s'est
 * tu mais dont le balayage PROPRE reste à passer — une flamme encore allumée,
 * une vue unique qui attend ses lecteurs.
 *
 * La question se pose en filtre natif et dans les mots de l'index partiel :
 * `services/messaging/lapsedMessages.ts` dit pourquoi.
 */
export const LIFETIME_TO_SETTLE = {
  lifetimeAnnouncedAt: { $type: 'date' },
  deletedAt: { $type: 'date' },
  lifetimeSettledAt: null,
} as const;

const idOf = (row: Prisma.JsonValue): readonly string[] => {
  const id = row !== null && typeof row === 'object' && !Array.isArray(row) ? row._id : null;
  const hex = id !== null && typeof id === 'object' && !Array.isArray(id) ? id?.$oid : id;
  return typeof hex === 'string' ? [hex] : [];
};

/**
 * Une page d'identifiants, dans l'ordre de l'identifiant. `after` fait avancer la
 * passe au-delà de ce qui ATTEND — un message visé par un signalement ouvert
 * reste dans l'index — : sans lui, une page pleine de messages en attente
 * cacherait tous les suivants.
 */
export async function unsettledMessageIds(
  prisma: Pick<PrismaClient, 'message'>,
  { after, take }: { readonly after: string | null; readonly take: number },
): Promise<readonly string[]> {
  const rows: Prisma.JsonValue = await prisma.message.findRaw({
    filter: { ...LIFETIME_TO_SETTLE, ...(after === null ? {} : { _id: { $gt: { $oid: after } } }) },
    options: { projection: { _id: 1 }, sort: { _id: 1 }, limit: take },
  });
  return Array.isArray(rows) ? rows.flatMap(idOf) : [];
}
