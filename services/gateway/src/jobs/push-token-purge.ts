/**
 * LA PURGE DES JETONS PUSH INACTIFS (#26132), une passe par jour.
 *
 * Seul un jeton RETIRÉ (`isActive: false` : refusé par APNs ou FCM, session close, repris par un autre compte) part,
 * 90 jours après sa dernière écriture. Un jeton ACTIF resté longtemps sans envoi ne se purge pas : un jeton VoIP qui n'a
 * jamais sonné est dans ce cas, et l'effacer ferait taire le prochain appel. APNs et FCM retirent eux-mêmes un jeton mort
 * au premier envoi refusé.
 *
 * L'INTERRUPTEUR : elle n'efface que si `PUSH_TOKEN_PURGE_ENABLED` vaut exactement `true` (staging). Désarmée
 * (production, en attendant le feu vert du porteur), elle compte ce qu'elle effacerait et l'écrit au journal.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';

export type PushTokenPurgeStore = Pick<PrismaClient, 'pushToken'>;
export type PushTokenPurgeReport = { readonly applied: boolean; readonly inactiveTokens: number };

export const PUSH_TOKEN_RETENTION_DAYS = 90;
export const PUSH_TOKEN_PURGE_EVERY_MS = 24 * 60 * 60 * 1000;

export function pushTokenPurgeArmed(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.PUSH_TOKEN_PURGE_ENABLED === 'true';
}

export async function purgeInactivePushTokens(
  prisma: PushTokenPurgeStore,
  { apply, now = new Date() }: { readonly apply: boolean; readonly now?: Date },
): Promise<PushTokenPurgeReport> {
  const cutoff = new Date(now.getTime() - PUSH_TOKEN_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const where = { isActive: false, updatedAt: { lt: cutoff } };
  if (!apply) return { applied: false, inactiveTokens: await prisma.pushToken.count({ where }) };
  const { count } = await prisma.pushToken.deleteMany({ where });
  return { applied: true, inactiveTokens: count };
}
