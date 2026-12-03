import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type { BloodDistanceBucket, BloodDistanceClearedEventData, BloodDistanceState, BloodDistanceValue } from '@meeshy/shared/types/blood-distance';

import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **LA DISTANCE DE MES SANGS, TELLE QUE LA PASSERELLE LA SERT** (#18752, PRX-01 ; contrat
 * `packages/shared/types/blood-distance.ts`). Même forme que le mode de déplacement (`motion.ts`, #18742).
 *
 * Le serveur la CALCULE depuis les deux positions déjà partagées et l'ARRONDIT : ce client ne recalcule rien, il lit
 * `{ meters, bucket }` et le dit. Il n'y a ni rapport ni réglage propre : la distance se coupe par les réglages de la
 * position du Sang. Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit les paliers en
 * LITTÉRAL, tenus égaux au contrat par un témoin.
 *
 * Décodeur TOLÉRANT (production rétrocompatible) : un palier inconnu, des mètres illisibles, une date illisible rendent
 * l'état illisible. Porté par `blood-distance:updated`, il RETIRE l'état tenu (`state: null`) : rien de périmé à
 * l'écran.
 */

export type BloodDistanceDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const BLOOD_DISTANCE_BUCKETS_WEB = ['near', 'meters', 'km'] as const satisfies readonly BloodDistanceBucket[];

/** `blood-distance:updated` lu par ce client : `state` nul quand l'état servi n'est pas lisible d'ici. */
export type BloodDistanceUpdate = { readonly userId: string; readonly state: BloodDistanceState | null };

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const bucketOf = (raw: unknown): BloodDistanceBucket | undefined => BLOOD_DISTANCE_BUCKETS_WEB.find((candidate) => candidate === raw);
const metersOf = (raw: unknown): number | null => (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null);

function decodeValue(raw: unknown): BloodDistanceValue | null {
  const wire = objectOf(raw);
  const meters = metersOf(wire?.meters);
  const bucket = bucketOf(wire?.bucket);
  return meters === null || bucket === undefined ? null : { meters, bucket };
}

export function decodeBloodDistanceState(raw: unknown): BloodDistanceState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const distance = decodeValue(wire?.distance);
  const measuredAt = instantOf(wire?.measuredAt);
  const expiresAt = instantOf(wire?.expiresAt);
  if (userId === null || distance === null || measuredAt === null || expiresAt === null) return null;
  return { userId, distance, measuredAt, expiresAt };
}

/** `blood-distance:updated` — l'état servi, qui REMPLACE le précédent ; illisible (ou d'une autre personne), il le RETIRE. */
export function decodeBloodDistanceUpdated(raw: unknown): BloodDistanceUpdate | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  if (userId === null) return null;
  const state = decodeBloodDistanceState(wire?.state);
  return { userId, state: state !== null && state.userId === userId ? state : null };
}

/** `blood-distance:cleared` — la distance ne m'est plus servie. */
export function decodeBloodDistanceCleared(raw: unknown): BloodDistanceClearedEventData | null {
  const userId = textOf(objectOf(raw)?.userId);
  return userId === null ? null : { userId };
}

/** `GET /relations/distances` — le rattrapage, à chaque socket accrochée (liste vide hors drapeau de la position du Sang). */
export async function loadBloodDistanceSnapshot(deps: BloodDistanceDeps): Promise<ApiResult<readonly BloodDistanceState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.distances });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeBloodDistanceState(item) ?? []) };
}
