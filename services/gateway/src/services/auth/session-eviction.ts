/**
 * Qui la limite de sessions par compte ferme (#21181).
 *
 * Une connexion neuve qui dépasse la limite ferme d'abord, parmi les AUTRES
 * sessions, celles qui n'ont pas encore 72 h d'ancienneté ; une session plus
 * ancienne ne se ferme que s'il n'en reste aucune de récente. Sans cet ordre,
 * dix connexions d'un voleur du mot de passe rendaient la session du titulaire
 * « la moins récemment active » et la limite l'éjectait, contournant la règle
 * des 72 h. La session qui vient de se créer n'est jamais fermée ici.
 */
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';

type EvictionCandidate = { readonly id: string; readonly createdAt: Date };

export function sessionsToEvict<T extends EvictionCandidate>(input: {
  readonly sessions: readonly T[];
  readonly keepSessionId: string;
  readonly max: number;
  readonly now: Date;
}): T[] {
  const overflow = input.sessions.length - input.max;
  if (overflow <= 0) return [];
  const seasonedBefore = input.now.getTime() - DEVICE_SENIORITY_DELAYS_MS.revokeOthers;
  const others = input.sessions.filter((session) => session.id !== input.keepSessionId);
  const isSeasoned = (session: T) => session.createdAt instanceof Date && session.createdAt.getTime() <= seasonedBefore;
  return [...others.filter((s) => !isSeasoned(s)), ...others.filter(isSeasoned)].slice(0, overflow);
}
