import { PRODUCTION_ORIGIN } from './production-origin';

/**
 * COMBIEN DE SESSIONS DE PRODUCTION UN APPAREIL GARDE OUVERTES (#21245),
 * miroir de `KeptSessionLimit.swift` (#21244).
 *
 * Les comptes enregistrés sont illimités ; seules les sessions qui se
 * reprennent sans mot de passe sont comptées — l'active comprise —, et
 * seulement en production : le staging, comme une installation sur site, est
 * un autre serveur, il n'entre pas dans le compte. La production se lit sur
 * l'origine de l'API qui a ouvert le compte, jamais sur le domaine de la page.
 * Au-delà, la session gardée la moins récemment utilisée se ferme : son compte
 * reste listé, sa reprise demandera le mot de passe.
 */
export const KEPT_PRODUCTION_SESSIONS = 7;

export type KeptSessionCandidate = {
  readonly id: string;
  readonly origin: string;
  readonly lastActiveAt: number;
};

/**
 * Les comptes dont la session doit se fermer pour que `activeId` — le compte
 * qui vient de s'ouvrir, `null` quand l'appareil n'en tient aucun — tienne
 * dans la limite. Jamais `activeId`.
 */
export function keptSessionEvictions({
  accounts,
  activeId,
  isKept,
  limit = KEPT_PRODUCTION_SESSIONS,
}: {
  readonly accounts: readonly KeptSessionCandidate[];
  readonly activeId: string | null;
  readonly isKept: (id: string) => boolean;
  readonly limit?: number;
}): readonly string[] {
  const isProduction = (account: KeptSessionCandidate) => account.origin === PRODUCTION_ORIGIN;
  const active = activeId === null ? undefined : accounts.find((account) => account.id === activeId);
  if (activeId !== null && (active === undefined || !isProduction(active))) return [];
  const room = Math.max(limit - (activeId === null ? 0 : 1), 0);
  return accounts
    .filter((account) => account.id !== activeId && isProduction(account) && isKept(account.id))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt || a.id.localeCompare(b.id))
    .slice(room)
    .map((account) => account.id);
}
