import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

/** `@@map` absent du modèle : la collection porte son nom. */
const NOTIFICATION_COLLECTION = 'Notification';
const IDS_PER_WRITE = 500;

export type DeliveryPatch = Readonly<Record<string, boolean | string | null>>;

/**
 * Ajoute `patch` à l'état de livraison de ces notifications, en UNE écriture atomique par ligne.
 *
 * Relire l'objet puis le réécrire entier effaçait ce qu'un autre canal venait d'y poser : un push livré pendant
 * l'e-mail redevenait « jamais poussé ». `$mergeObjects` accepte un état nul ou absent, là où un `$set` sur
 * `delivery.x` échoue et arrête le lot. MongoDB rend ces échecs dans la réponse, sans lever : ils sont levés ici.
 */
export async function mergeNotificationDelivery(
  prisma: Pick<PrismaClient, '$runCommandRaw'>,
  ids: readonly string[],
  patch: DeliveryPatch,
): Promise<void> {
  for (let from = 0; from < ids.length; from += IDS_PER_WRITE) {
    const answer = (await prisma.$runCommandRaw({
      update: NOTIFICATION_COLLECTION,
      updates: [{
        q: { _id: { $in: ids.slice(from, from + IDS_PER_WRITE).map((id) => ({ $oid: id })) } },
        u: [{ $set: { delivery: { $mergeObjects: ['$delivery', { $literal: patch }] } } }],
        multi: true,
      }],
    } as Prisma.InputJsonObject)) as { readonly writeErrors?: readonly unknown[] };
    if (answer.writeErrors?.length) throw new Error(`notification delivery not merged: ${JSON.stringify(answer.writeErrors[0])}`);
  }
}
