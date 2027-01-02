/**
 * Le rejeu d'un compte entier (#17164) : un changement de rôle ou d'âge déclaré
 * change ce que la loi ouvre entre le compte et CHAQUE paire — collègues de
 * l'équipe comme liens du compte, dans les deux sens. La capture se fait AVANT
 * l'écriture, le rejeu APRÈS, par la loi par paire existante
 * (`captureSharedLocationAccess` / `refreshSharedLocationBetween`) : aucune
 * jumelle de la loi ici, seulement l'énumération des contreparties.
 */
import { liensStockesAuMoins } from '../friendship';
import { teamAccountIds } from '../relations/teamPeers';
import {
  captureSharedLocationAccess,
  refreshSharedLocationBetween,
  type SharedLocationPairAccess,
  type SharedLocationReaderAccess,
  type SharedLocationRelayDeps,
} from './sharedLocationRelay';

/**
 * Les contreparties dont la paire avec `userId` peut porter un partage : ses liens
 * stockés d'au moins Ami et toute l'équipe — par rôle, indépendamment du rôle de
 * `userId`, pour qu'un compte rétrogradé garde ses ex-collègues (#17164). La loi
 * juge chaque paire ensuite ; c'est un sur-ensemble, jamais une audience.
 */
async function sharedLocationCounterparts(deps: SharedLocationRelayDeps, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(deps.prisma, userId, 'FRIEND'), teamAccountIds(deps.prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}

/**
 * L'accès de chaque paire de `userId`, à capturer AVANT un changement de rôle ou
 * d'âge déclaré (#17164). Une paire dont la capture échoue est ignorée : son
 * `before` manquera au rejeu, qui retombe sur `none`, comme sans capture.
 */
export async function captureSharedLocationAround(deps: SharedLocationRelayDeps, userId: string): Promise<SharedLocationPairAccess> {
  const merged = new Map<string, SharedLocationReaderAccess>();
  for (const otherId of await sharedLocationCounterparts(deps, userId)) {
    try {
      for (const [key, access] of await captureSharedLocationAccess(deps, { userA: userId, userB: otherId })) merged.set(key, access);
    } catch {
      // Paire ignorée : son rejeu partira sans `before`.
    }
  }
  return merged;
}

/**
 * Rejoue chaque paire de `userId` APRÈS le changement, dans les deux sens
 * (#17164). Une paire en panne ne retient pas les autres : la première erreur
 * est relevée à la fin, après avoir tenté toutes les contreparties.
 */
export async function refreshSharedLocationAround(
  deps: SharedLocationRelayDeps,
  userId: string,
  before?: SharedLocationPairAccess,
): Promise<void> {
  let firstError: unknown;
  let failed = false;
  for (const otherId of await sharedLocationCounterparts(deps, userId)) {
    try {
      await refreshSharedLocationBetween(deps, { userA: userId, userB: otherId, before });
    } catch (error) {
      if (!failed) {
        firstError = error;
        failed = true;
      }
    }
  }
  if (failed) throw firstError;
}
