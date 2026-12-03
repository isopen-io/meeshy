import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type { MotionClearedEventData, MotionEmitterSettings, MotionMode, MotionState } from '@meeshy/shared/types/motion';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';

/**
 * **LE MODE DE DÉPLACEMENT DE MES SANGS, TEL QUE LA PASSERELLE LE SERT** (#18742, TEL-06 ; ACT-02 #18754 ; contrat
 * `packages/shared/types/motion.ts`). Même forme que le sommeil (`sleep.ts`, #18740) et qu'« en appel »
 * (`phone-call.ts`, #18753).
 *
 * Le web ne LIT RIEN : aucune API de navigateur ne classe l'activité de façon fiable (la marche, le vélo, la voiture
 * sont lus par CoreMotion et Activity Recognition, sur le téléphone). Il n'y a donc ici ni rapport
 * (`POST /me/device/motion`) ni décision d'envoi : le web AFFICHE, porte la coupure globale et l'accord par personne.
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit les modes en LITTÉRAL, tenus égaux au
 * contrat par un témoin.
 *
 * Décodeur TOLÉRANT (production rétrocompatible) : un état dont le mode est inconnu, ou illisible, est ignoré. Porté
 * par `motion:updated`, il RETIRE l'état précédent (`state: null`) plutôt que de laisser un mode périmé à l'écran.
 */

export type MotionDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const MOTION_MODES_WEB = ['walking', 'cycling', 'automotive', 'transit', 'stationary'] as const satisfies readonly MotionMode[];

/** `motion:updated` lu par ce client : `state` nul quand le mode servi n'est pas connu d'ici. */
export type MotionUpdate = { readonly userId: string; readonly state: MotionState | null };

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });
const modeOf = (raw: unknown): MotionMode | undefined => MOTION_MODES_WEB.find((candidate) => candidate === raw);

export function decodeMotionState(raw: unknown): MotionState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const mode = modeOf(wire?.mode);
  const since = instantOf(wire?.since);
  const expiresAt = instantOf(wire?.expiresAt);
  if (userId === null || mode === undefined || since === null || expiresAt === null) return null;
  return { userId, mode, since, expiresAt };
}

/**
 * `motion:updated` — l'état servi, qui REMPLACE le précédent. Un état illisible (mode inconnu, champ manquant, autre
 * personne) le RETIRE : la règle des trois clients, plutôt qu'un mode périmé à l'écran. Sans personne : rien.
 */
export function decodeMotionUpdated(raw: unknown): MotionUpdate | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  if (userId === null) return null;
  const state = decodeMotionState(wire?.state);
  return { userId, state: state !== null && state.userId === userId ? state : null };
}

/** `motion:cleared` — le mode ne m'est plus servi. */
export function decodeMotionCleared(raw: unknown): MotionClearedEventData | null {
  const userId = textOf(objectOf(raw)?.userId);
  return userId === null ? null : { userId };
}

/** `GET /relations/motion` — le rattrapage, à chaque socket accrochée. */
export async function loadMotionSnapshot(deps: MotionDeps): Promise<ApiResult<readonly MotionState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.motion });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeMotionState(item) ?? []) };
}

/** La coupure GLOBALE — vraie par défaut, comme le serveur : un champ absent ne la coupe pas. */
const decodeEmitterSettings = (raw: unknown): MotionEmitterSettings => ({ sharingEnabled: objectOf(raw)?.sharingEnabled !== false });

export const MOTION_EMITTER_SETTINGS_QUERY_KEY = ['me', 'motion-settings'] as const;

export async function loadMotionEmitterSettings(deps: MotionDeps, signal?: AbortSignal): Promise<ApiResult<MotionEmitterSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { sharingEnabled: true } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.deviceMotionSettings, ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodeEmitterSettings(result.data) } : result;
}

/** Couper efface l'état chez tous et ferme la collecte côté serveur ; rallumer ne rouvre rien sans accord par personne. */
export async function saveMotionEmitterSettings(deps: MotionDeps, sharingEnabled: boolean): Promise<ApiResult<MotionEmitterSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.deviceMotionSettings, body: { sharingEnabled } });
  return result.ok ? { ok: true, data: decodeEmitterSettings(result.data) } : result;
}

/** Mon accord pour une personne : voit-elle mon mode de déplacement ? Faux tant que le serveur ne dit pas vrai (opt-in, au Sang compris). */
export type MotionPersonShare = { readonly shared: boolean };

const decodePersonSettings = (raw: unknown): MotionPersonShare => ({ shared: objectOf(raw)?.shared === true });

export const motionPersonSettingsQueryKey = (userId: string) => ['relations', 'motion-settings', userId] as const;

export async function loadMotionPersonSettings(deps: MotionDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<MotionPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { shared: false } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdMotionSettings(userId), ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export async function saveMotionPersonSettings(deps: MotionDeps, userId: string, shared: boolean): Promise<ApiResult<MotionPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdMotionSettings(userId), body: { shared } });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export type MotionProblemKey = 'motion.settings.busy' | 'motion.settings.offline' | 'motion.settings.failed';

/** La phrase d'un refus : le code de la passerelle d'abord, puis la coupure du réseau, puis le reste. */
export function motionSettingsFailure(result: ApiFailure): MotionProblemKey {
  if (result.code === 'MOTION_BUSY') return 'motion.settings.busy';
  return result.status === 0 ? 'motion.settings.offline' : 'motion.settings.failed';
}
