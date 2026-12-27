import type { Prisma } from '@meeshy/shared/prisma/client';

export const READ_RETRY_DELAYS_MS: readonly number[] = [1_000, 5_000, 15_000];

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Rejoue une LECTURE refusée, après chaque attente donnée ; la dernière erreur remonte. */
export async function readAgain<T>(read: () => Promise<T>, delaysMs: readonly number[] = READ_RETRY_DELAYS_MS): Promise<T> {
  for (const delay of delaysMs) {
    try {
      return await read();
    } catch {
      await pause(delay);
    }
  }
  return read();
}

export type RecipientPage = { readonly where: Prisma.UserWhereInput; readonly take: number; readonly orderBy: { readonly id: 'asc' } };

/**
 * La page de destinataires qui suit `after`, en avançant par IDENTIFIANT. Le
 * ciblage « inactifs » rétrécit pendant l'envoi : ceux qui reviennent en lisant
 * l'annonce en sortent, et une page comptée par rang (`skip`) sautait alors
 * autant de personnes. Un identifiant ne change pas de place.
 */
export function recipientPage(filter: Prisma.UserWhereInput, { after, size }: { readonly after: string | null; readonly size: number }): RecipientPage {
  return { where: after === null ? filter : { AND: [filter, { id: { gt: after } }] }, take: size, orderBy: { id: 'asc' } };
}
