import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  ActivityClearedEventData,
  ActivityConsentSettings,
  ActivityConsentUpdate,
  ActivityState,
  ActivityUpdatedEventData,
} from '@meeshy/shared/types/activity';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { HORS_DISQUE_PREFIXE } from './souverain';

/**
 * **MES PAS DU JOUR, TELS QUE LA PASSERELLE LES SERT** (#18750, SAN-04 ; contrat `packages/shared/types/activity.ts`).
 * Même forme que « je ne me sens pas bien » (`unwell.ts`) : l'accord GLOBAL versionné et PROPRE, le réglage PAR
 * PERSONNE, le rattrapage — et ici AUCUN geste : le web ne lit aucun podomètre, il affiche et règle. Les pas partent
 * de l'application du téléphone (`POST /me/device/activity`), jamais de ce client.
 *
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL la version du texte
 * d'accord et la grâce après minuit, tenues égales au contrat par un témoin. Décodeurs tolérants : un champ inconnu
 * s'ignore, une distance illisible est absente (une donnée indisponible est absente), un état illisible ne vaut rien
 * (l'hôte retire alors l'état tenu).
 */

export type StepsDeps = { readonly source: DataSource; readonly transport: HttpTransport };

/** La version du texte d'accord que ce client affiche ; la passerelle sert la sienne (`currentVersion`), qui fait foi. */
export const STEPS_CONSENT_VERSION_WEB = '2026-12-04';
/** L'état survit à minuit local de l'émetteur de ce délai (`ACTIVITY_CONFIG.graceAfterMidnightMinutes`). */
export const STEPS_GRACE_AFTER_MIDNIGHT_MINUTES_WEB = 120;

type Wire = Readonly<Record<string, unknown>>;

const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const countOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);
const dayOf = (value: unknown): string | null => (typeof value === 'string' && DAY_SHAPE.test(value) ? value : null);
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });
const unavailable: ApiFailure = { ok: false, status: 0, error: 'Indisponible en démonstration' };

export function decodeStepsState(raw: unknown): ActivityState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const day = dayOf(wire?.day);
  const steps = countOf(wire?.steps);
  const updatedAt = instantOf(wire?.updatedAt);
  const expiresAt = instantOf(wire?.expiresAt);
  if (userId === null || day === null || steps === null || updatedAt === null || expiresAt === null) return null;
  const distanceMeters = countOf(wire?.distanceMeters);
  return { userId, day, steps, ...(distanceMeters === null ? {} : { distanceMeters }), updatedAt, expiresAt };
}

/** `activity:updated` — l'état servi, qui REMPLACE le précédent. */
export function decodeStepsUpdated(raw: unknown): ActivityUpdatedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeStepsState(wire?.state);
  return userId === null || state === null || state.userId !== userId ? null : { userId, state };
}

/** `activity:cleared` — l'état ne m'est plus servi : il disparaît. */
export function decodeStepsCleared(raw: unknown): ActivityClearedEventData | null {
  const userId = textOf(objectOf(raw)?.userId);
  return userId === null ? null : { userId };
}

/** `GET /relations/activity` — le rattrapage, à chaque socket accrochée. */
export async function loadStepsSnapshot(deps: StepsDeps): Promise<ApiResult<readonly ActivityState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.activity });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeStepsState(item) ?? []) };
}

const decodeConsent = (raw: unknown): ActivityConsentSettings => {
  const wire = objectOf(raw);
  return { consentedAt: instantOf(wire?.consentedAt), consentVersion: textOf(wire?.consentVersion), currentVersion: textOf(wire?.currentVersion) ?? STEPS_CONSENT_VERSION_WEB };
};

/** L'accord ne vaut que daté ET donné sur la version COURANTE du texte (la loi `isActivityConsentCurrent` du serveur). */
export const isStepsConsentCurrent = (settings: ActivityConsentSettings | null): boolean =>
  settings !== null && settings.consentedAt !== null && settings.consentVersion === settings.currentVersion;

/** Hors disque (#16984) : l'accord à une donnée de santé par inférence ne survit pas à la session dans `localStorage`. */
export const STEPS_CONSENT_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'me', 'activity-consent'] as const;

export async function loadStepsConsent(deps: StepsDeps, signal?: AbortSignal): Promise<ApiResult<ActivityConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: STEPS_CONSENT_VERSION_WEB } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.deviceActivitySettings, ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

/** Donner l'accord porte la version LUE au GET ; le retirer ne porte que le refus (200, il efface l'état chez tous). */
export async function saveStepsConsent(deps: StepsDeps, update: ActivityConsentUpdate): Promise<ApiResult<ActivityConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.deviceActivitySettings, body: update });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

export type StepsProblemKey = 'steps.problem.minor' | 'steps.problem.stale' | 'steps.problem.busy' | 'steps.problem.offline' | 'steps.problem.failed';

const PROBLEM_BY_CODE: Readonly<Record<string, StepsProblemKey>> = {
  ACTIVITY_CONSENT_MINOR: 'steps.problem.minor',
  ACTIVITY_CONSENT_VERSION_STALE: 'steps.problem.stale',
  ACTIVITY_BUSY: 'steps.problem.busy',
};

/** La phrase d'un refus : le code de la passerelle d'abord, puis la coupure du réseau, puis le reste. */
export function stepsFailure(result: ApiFailure): StepsProblemKey {
  const byCode = result.code === undefined ? undefined : PROBLEM_BY_CODE[result.code];
  if (byCode !== undefined) return byCode;
  return result.status === 0 ? 'steps.problem.offline' : 'steps.problem.failed';
}

/** Mon réglage pour une personne : voit-elle mes pas ? Faux tant que le serveur ne dit pas vrai. */
export type StepsPersonShare = { readonly shared: boolean };

const decodePersonSettings = (raw: unknown): StepsPersonShare => ({ shared: objectOf(raw)?.shared === true });

/** Hors disque (#16984) : ce réglage dit à qui part une donnée de santé par inférence. */
export const stepsPersonSettingsQueryKey = (userId: string) => [HORS_DISQUE_PREFIXE, 'relations', 'activity-settings', userId] as const;

export async function loadStepsPersonSettings(deps: StepsDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<StepsPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { shared: false } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdActivitySettings(userId), ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export async function saveStepsPersonSettings(deps: StepsDeps, userId: string, shared: boolean): Promise<ApiResult<StepsPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdActivitySettings(userId), body: { shared } });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}
