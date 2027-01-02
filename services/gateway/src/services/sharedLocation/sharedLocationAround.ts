/**
 * La position partagée suit un changement de rôle ou d'âge déclaré (#17164) : ce que la loi
 * ouvre entre un compte et TOUTES ses paires change d'un coup. L'accès se capture avant
 * l'écriture et chaque paire se rejoue après, par la loi du relais, sans jumelle.
 *
 * Le geste d'administration passe d'abord : une capture lente ou en panne ne le retient pas
 * au-delà de {@link SHARED_LOCATION_CAPTURE_BUDGET_MS}, et le rejeu part quand même. Sans
 * capture, un lecteur qui garde son accès reçoit une seconde fois sa position ; un lecteur
 * qui l'a perdu reçoit sa fin, puisque la session l'avait servi.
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
import { readSharedLocations } from './sharedLocationStore';

export const SHARED_LOCATION_CAPTURE_BUDGET_MS = 1_500;

/** L'accès de chaque paire avant le changement, et les contreparties d'alors. */
export type SharedLocationSurroundings = {
  readonly access: SharedLocationPairAccess;
  readonly counterparts: readonly string[];
};

const NOTHING_CAPTURED: SharedLocationSurroundings = { access: new Map(), counterparts: [] };

/**
 * Les contreparties dont la paire avec `userId` peut porter un partage : ses liens stockés
 * d'au moins Ami et toute l'équipe — par rôle, indépendamment du rôle de `userId`, pour qu'un
 * compte rétrogradé garde ses ex-collègues. Un sur-ensemble, jamais une audience.
 */
async function counterpartsOf(deps: SharedLocationRelayDeps, userId: string): Promise<readonly string[]> {
  const [linked, team] = await Promise.all([liensStockesAuMoins(deps.prisma, userId, 'FRIEND'), teamAccountIds(deps.prisma)]);
  return [...new Set([...linked, ...team])].filter((id) => id !== userId);
}

/** Les seules contreparties dont un sens de la paire porte un partage en cours, en une lecture groupée. */
async function sharingCounterparts(deps: SharedLocationRelayDeps, userId: string, counterparts: readonly string[]): Promise<readonly string[]> {
  if (counterparts.length === 0) return [];
  const sharing = await readSharedLocations(deps.cache, [userId, ...counterparts], deps.now());
  return sharing.has(userId) ? counterparts : counterparts.filter((id) => sharing.has(id));
}

/** À appeler AVANT le changement. Une paire dont la capture échoue est ignorée : elle se rejoue sans `before`. */
export async function captureSharedLocationAround(deps: SharedLocationRelayDeps, userId: string): Promise<SharedLocationSurroundings> {
  const counterparts = await counterpartsOf(deps, userId);
  const access = new Map<string, SharedLocationReaderAccess>();
  for (const otherId of await sharingCounterparts(deps, userId, counterparts)) {
    const pair = await captureSharedLocationAccess(deps, { userA: userId, userB: otherId }).catch(() => null);
    for (const [key, seen] of pair ?? []) access.set(key, seen);
  }
  return { access, counterparts };
}

/**
 * Rejoue chaque paire APRÈS le changement, dans les deux sens : les contreparties de
 * maintenant ET celles de la capture, sans quoi deux collègues rétrogradés ensemble se
 * manqueraient. Une paire en panne ne retient pas les autres : la première erreur est
 * relevée à la fin.
 */
export async function refreshSharedLocationAround(
  deps: SharedLocationRelayDeps,
  userId: string,
  before: SharedLocationSurroundings = NOTHING_CAPTURED,
): Promise<void> {
  const counterparts = [...new Set([...before.counterparts, ...(await counterpartsOf(deps, userId))])];
  const errors: unknown[] = [];
  for (const otherId of await sharingCounterparts(deps, userId, counterparts)) {
    await refreshSharedLocationBetween(deps, { userA: userId, userB: otherId, before: before.access }).catch((error: unknown) => errors.push(error));
  }
  if (errors.length > 0) throw errors[0];
}

/** La capture, ou rien passé le délai : le geste d'administration n'attend pas un magasin figé. */
async function capturedInTime(deps: SharedLocationRelayDeps, userId: string, budgetMs: number): Promise<SharedLocationSurroundings> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`shared location capture exceeded ${budgetMs} ms`)), budgetMs);
  });
  try {
    return await Promise.race([captureSharedLocationAround(deps, userId), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Capture avant l'écriture et rend la fonction qui rejoue après. Ne lève jamais : chaque
 * panne est rapportée, et une capture manquée n'annule pas le rejeu.
 */
export async function prepareSharedLocationAround(
  deps: SharedLocationRelayDeps,
  params: { readonly userId: string; readonly report: (error: unknown) => void; readonly budgetMs?: number },
): Promise<() => Promise<void>> {
  const before = await capturedInTime(deps, params.userId, params.budgetMs ?? SHARED_LOCATION_CAPTURE_BUDGET_MS).catch((error: unknown) => {
    params.report(error);
    return NOTHING_CAPTURED;
  });
  return () => refreshSharedLocationAround(deps, params.userId, before).catch(params.report);
}
