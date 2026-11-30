/**
 * LE RELAIS DE LA DISTANCE D'UN SANG (#18752, PRX-01) — sur le modèle des états d'appareil (mode de
 * déplacement #18742, sommeil #18740), dont il reprend les corrections d'audit (b8a0ce1fd) :
 *
 * - tout ce qui sert, efface ou écrit le registre « servi à » d'une paire passe sous le verrou de la
 *   PAIRE, et la paire y est JUGÉE (`judgeBloodDistancePair`) — jamais sur un verdict lu avant ;
 * - l'effacement part vers tout lecteur du registre, et vers lui seul : qui n'a rien reçu n'apprend rien ;
 * - le rattrapage ne range un lecteur que s'il lui sert un état ;
 * - les coupures (fantôme, retrait, abaissement, blocage, sortie de compte) sont ÉCRITES par l'appelant
 *   avant de venir ici : un verrou pris ne retient jamais une coupure.
 *
 * `blood-distance:updated` ne part que quand la valeur ARRONDIE change, ou quand son expiration recule
 * d'au moins `refreshMinutes` (sans quoi le client l'éteindrait alors qu'elle vaut encore). Servir une
 * distance note la consultation de la position de l'autre au journal, au plus une ligne par fenêtre
 * (`noteMapConsultations`) : elle dérive de sa position.
 *
 * Le coût : un point rangé recalcule au plus `peerLimit` paires, une fois par `recomputeSeconds` et par
 * compte (cadence prise au magasin strict : une panne ne recalcule rien), chaque paire coûtant deux
 * lectures de point avant tout jugement. Rien n'est poussé, rien ne va aux notifications ni au SyncPill.
 */
import { BLOOD_DISTANCE_CONFIG, type BloodDistanceSnapshot, type BloodDistanceState } from '@meeshy/shared/types/blood-distance';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { sameServedDistance } from '@meeshy/shared/utils/blood-distance';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { bloodPositionOpenTo, noteMapConsultations } from '../bloodLocation/bloodLocationMap';
import type { BloodLocationDeps } from '../bloodLocation/bloodLocationTypes';
import { bloodDistanceFormerPeersOf, bloodDistancePeersOf, judgeBloodDistancePair } from './bloodDistanceAccess';
import { readBloodDistance, storeBloodDistance, withBloodDistanceLock, type BloodDistanceCache } from './bloodDistanceStore';

export type BloodDistanceDeps = {
  /** La position du Sang : base, horloge, drapeau, cadence stricte, journal des échecs. */
  readonly location: BloodLocationDeps;
  readonly cache: BloodDistanceCache;
  readonly io: ServerEmitIO | undefined;
};

const MINUTE_MS = 60_000;

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* rien : l'état est déjà rangé */
  }
};

const emitUpdated = (deps: BloodDistanceDeps, readerId: string, state: BloodDistanceState): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.BLOOD_DISTANCE_UPDATED, { userId: state.userId, state }));

const emitCleared = (deps: BloodDistanceDeps, readerId: string, otherId: string): void =>
  safely(() => deps.io?.to(ROOMS.user(readerId)).emit(SERVER_EVENTS.BLOOD_DISTANCE_CLEARED, { userId: otherId }));

/** Faut-il ré-émettre `next` à un lecteur qui tient `served` ? */
function worthSending(served: BloodDistanceState | undefined, next: BloodDistanceState, now: number): boolean {
  if (!served || Date.parse(served.expiresAt) <= now) return true;
  if (!sameServedDistance(served.distance, next.distance)) return true;
  return Date.parse(next.expiresAt) - Date.parse(served.expiresAt) >= BLOOD_DISTANCE_CONFIG.refreshMinutes * MINUTE_MS;
}

type Settled = {
  /** Ce que chacun des deux tient désormais. */
  readonly holds: Readonly<Record<string, BloodDistanceState | null>>;
  /**
   * Les lecteurs à qui une distance vient de PARTIR (émise, ou rendue par le rattrapage) : `[lecteur, autre]`.
   * Pas seulement à l'ouverture : suivie en continu, elle laisse une ligne par fenêtre au journal de l'autre,
   * comme la carte consultée en continu (audit #18752).
   */
  readonly delivered: readonly (readonly [string, string])[];
};

/**
 * Juge et range UNE paire sous son verrou, émet la différence. `quietFor` : le lecteur du rattrapage,
 * servi par la réponse — rien ne lui est émis.
 */
async function settlePair(deps: BloodDistanceDeps, a: string, b: string, quietFor?: string): Promise<Settled> {
  return withBloodDistanceLock(deps.cache, a, b, async () => {
    const now = deps.location.now();
    const stored = await readBloodDistance(deps.cache, a, b);
    const next = await judgeBloodDistancePair(deps.location, a, b);
    const decided = [a, b].map((reader) => {
      const other = reader === a ? b : a;
      const served = stored?.served[reader];
      const state = next[reader] ?? null;
      if (state === null) return { reader, other, keep: null, send: served ? 'cleared' as const : null, delivered: false };
      if (reader === quietFor) return { reader, other, keep: state, send: null, delivered: true };
      const send = worthSending(served, state, now);
      return { reader, other, keep: send ? state : served ?? state, send: send ? 'updated' as const : null, delivered: send };
    });
    const served = Object.fromEntries(decided.flatMap((d) => (d.keep === null ? [] : [[d.reader, d.keep] as const])));
    if (stored !== null || Object.keys(served).length > 0) await storeBloodDistance(deps.cache, a, b, { served }, now);
    decided.forEach((d) => {
      if (d.send === 'cleared') emitCleared(deps, d.reader, d.other);
      if (d.send === 'updated' && d.keep) emitUpdated(deps, d.reader, d.keep);
    });
    return {
      holds: Object.fromEntries(decided.map((d) => [d.reader, d.keep])),
      delivered: decided.filter((d) => d.delivered).map((d) => [d.reader, d.other] as const),
    };
  });
}

/** Note au journal de l'autre chaque distance qui vient de partir — au plus une ligne par fenêtre. Best-effort. */
async function noteDelivered(deps: BloodDistanceDeps, delivered: readonly (readonly [string, string])[]): Promise<void> {
  for (const [reader, other] of delivered) {
    try {
      await noteMapConsultations(deps.location, [other], reader);
    } catch (error) {
      deps.location.report?.(error);
    }
  }
}

/** Une paire, sans lever : un verrou resté pris ou une lecture ratée la taisent et se rapportent. */
async function settleQuietly(deps: BloodDistanceDeps, a: string, b: string, quietFor?: string): Promise<Settled | null> {
  try {
    const settled = await settlePair(deps, a, b, quietFor);
    await noteDelivered(deps, settled.delivered);
    return settled;
  } catch (error) {
    deps.location.report?.(error);
    return null;
  }
}

/** Rejoue UNE paire (lien, blocage, consentement, coupure, fantôme ciblé, accord au palier). */
export async function refreshBloodDistanceBetween(deps: BloodDistanceDeps, params: { readonly userA: string; readonly userB: string }): Promise<void> {
  if (params.userA === params.userB) return;
  await settleQuietly(deps, params.userA, params.userB);
}

/** Rejoue toutes les paires d'un compte : ses pairs, et ceux qui tiennent encore une distance avec lui. */
export async function refreshBloodDistancesAround(deps: BloodDistanceDeps, userId: string): Promise<void> {
  const [peers, former] = await Promise.all([bloodDistancePeersOf(deps.location, userId), bloodDistanceFormerPeersOf(deps.location, userId)]);
  const peerSet = new Set(peers);
  const holding = await Promise.all(
    former.filter((id) => !peerSet.has(id)).map(async (id) => ((await readBloodDistance(deps.cache, userId, id)) === null ? null : id)),
  );
  for (const otherId of [...peers, ...holding.filter((id): id is string => id !== null)]) {
    await settleQuietly(deps, userId, otherId);
  }
}

/**
 * Un point vient d'être rangé : ses paires se recalculent, au plus une fois par fenêtre et par compte.
 * Sans la cadence (prise, ou magasin en panne), rien ne se recalcule.
 */
export async function refreshBloodDistancesAfterMove(deps: BloodDistanceDeps, userId: string): Promise<void> {
  const claimed = await deps.location
    .claimProximityCooldown(`blood-distance:recompute:${userId.toLowerCase()}`, BLOOD_DISTANCE_CONFIG.recomputeSeconds)
    .catch((error: unknown) => {
      deps.location.report?.(error);
      return false;
    });
  if (!claimed) return;
  const peers = await bloodDistancePeersOf(deps.location, userId);
  for (const otherId of peers) {
    await settleQuietly(deps, userId, otherId);
  }
}

/**
 * Ce que `readerId` voit, à la connexion (`GET /relations/distances`) : chaque paire jugée sous son verrou.
 * Seules se jugent les paires dont la position de l'autre m'est ouverte (la porte de la carte, en UNE lecture
 * groupée) et celles que le registre tient encore : aucun point d'un Sang qui m'est fermé n'est lu — la durée
 * de l'appel ne dit pas s'il a rangé une position dans l'heure, et un appel ne coûte pas un jugement par Sang.
 */
export async function bloodDistanceSnapshotFor(deps: BloodDistanceDeps, readerId: string): Promise<BloodDistanceSnapshot> {
  if (!deps.location.enabledFor(readerId)) return { items: [] };
  const peers = await bloodDistancePeersOf(deps.location, readerId);
  const [open, held] = await Promise.all([
    bloodPositionOpenTo(deps.location, readerId, peers),
    Promise.all(peers.map((id) => readBloodDistance(deps.cache, readerId, id).then((stored) => stored !== null, () => true))),
  ]);
  const items: BloodDistanceState[] = [];
  for (const otherId of peers.filter((id, index) => open.has(id) || held[index])) {
    const state = (await settleQuietly(deps, readerId, otherId, readerId))?.holds[readerId] ?? null;
    if (state !== null) items.push(state);
  }
  return { items };
}

/** Un compte a perdu des accès hors des routes de lien (rôle retiré, compte désactivé ou supprimé). */
export async function reconcileBloodDistancesOfAccount(deps: BloodDistanceDeps, userId: string): Promise<void> {
  await refreshBloodDistancesAround(deps, userId);
}

