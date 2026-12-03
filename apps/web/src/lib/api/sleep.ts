import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  SleepAnnouncement,
  SleepAnnouncementKind,
  SleepClearedEventData,
  SleepConsentSettings,
  SleepConsentUpdate,
  SleepReportAck,
  SleepSource,
  SleepState,
  SleepStateValue,
  SleepUpdatedEventData,
} from '@meeshy/shared/types/sleep';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';

/**
 * **LE SOMMEIL DÉDUIT DE MES PROCHES, TEL QUE LA PASSERELLE LE SERT** (#18740, TEL-04 ; contrat
 * `packages/shared/types/sleep.ts`). Même forme qu'« en appel » (`phone-call.ts`, #18753).
 *
 * Le web ne DÉDUIT rien : un navigateur ne voit ni la charge de nuit ni l'inactivité du téléphone. Il AFFICHE, porte
 * l'accord global et l'accord par personne, et envoie la CORRECTION à la main (`source: 'manual'`). Le contrat importe
 * `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL les états, les sources, les genres d'annonce
 * et la version du texte d'accord, tenus égaux au contrat par un témoin. Le décodeur ne garde que les cinq champs de
 * `SleepState` : rien d'autre (ni charge, ni durée) ne traverse, même si un champ en trop arrivait.
 *
 * Production rétrocompatible : une annonce d'un genre inconnu est ignorée sans perdre l'état, une source inconnue se
 * lit « déduit » (la passerelle fait de même).
 */

export type SleepDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const SLEEP_STATES_WEB = ['asleep', 'awake'] as const satisfies readonly SleepStateValue[];
export const SLEEP_SOURCES_WEB = ['inferred', 'manual'] as const satisfies readonly SleepSource[];
export const SLEEP_ANNOUNCEMENT_KINDS_WEB = ['woke'] as const satisfies readonly SleepAnnouncementKind[];
/** La version du texte d'accord que ce client affiche ; la démonstration la sert, la passerelle sert la sienne. */
export const SLEEP_CONSENT_VERSION_WEB = '2026-11-30';

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });
const oneOf = <T extends string>(values: readonly T[], raw: unknown): T | undefined => values.find((candidate) => candidate === raw);

export function decodeSleepState(raw: unknown): SleepState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = oneOf(SLEEP_STATES_WEB, wire?.state);
  const since = instantOf(wire?.since);
  const expiresAt = instantOf(wire?.expiresAt);
  if (userId === null || state === undefined || since === null || expiresAt === null) return null;
  return { userId, state, since, source: oneOf(SLEEP_SOURCES_WEB, wire?.source) ?? 'inferred', expiresAt };
}

function decodeAnnouncement(raw: unknown): SleepAnnouncement | null {
  const wire = objectOf(raw);
  const kind = oneOf(SLEEP_ANNOUNCEMENT_KINDS_WEB, wire?.kind);
  const at = instantOf(wire?.at);
  return kind === undefined || at === null ? null : { kind, at };
}

/** `sleep:updated` — l'état servi, qui REMPLACE le précédent ; sans annonce, une mise à jour silencieuse. */
export function decodeSleepUpdated(raw: unknown): SleepUpdatedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeSleepState(wire?.state);
  if (userId === null || state === null || state.userId !== userId) return null;
  const announcement = decodeAnnouncement(wire?.announcement);
  return { userId, state, ...(announcement === null ? {} : { announcement }) };
}

/** `sleep:cleared` — l'état ne m'est plus servi. */
export function decodeSleepCleared(raw: unknown): SleepClearedEventData | null {
  const userId = textOf(objectOf(raw)?.userId);
  return userId === null ? null : { userId };
}

/** `GET /relations/sleep` — le rattrapage, à chaque socket accrochée. */
export async function loadSleepSnapshot(deps: SleepDeps): Promise<ApiResult<readonly SleepState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.sleep });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeSleepState(item) ?? []) };
}

/** `POST /me/device/sleep` — la correction à la main : « je dors » ou « je suis réveillé·e », depuis l'instant du geste. */
export async function reportSleepByHand(deps: SleepDeps, { state, now }: { readonly state: SleepStateValue; readonly now: number }): Promise<ApiResult<SleepReportAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.deviceSleep, body: { state, since: new Date(now).toISOString(), source: 'manual' } });
  return result.ok ? { ok: true, data: { recorded: objectOf(result.data)?.recorded === true } } : result;
}

/** L'accord GLOBAL — jamais présumé : un champ absent ne vaut pas accord. */
const decodeConsent = (raw: unknown): SleepConsentSettings => {
  const wire = objectOf(raw);
  return { consentedAt: instantOf(wire?.consentedAt), consentVersion: textOf(wire?.consentVersion), currentVersion: textOf(wire?.currentVersion) ?? SLEEP_CONSENT_VERSION_WEB };
};

/** L'accord ne vaut que daté ET donné sur la version COURANTE du texte (la même loi que `isSleepConsentCurrent` du serveur). */
export const isSleepConsentCurrent = (settings: SleepConsentSettings | null): boolean =>
  settings !== null && settings.consentedAt !== null && settings.consentVersion === settings.currentVersion;

export const SLEEP_CONSENT_QUERY_KEY = ['me', 'sleep-consent'] as const;

export async function loadSleepConsent(deps: SleepDeps, signal?: AbortSignal): Promise<ApiResult<SleepConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: SLEEP_CONSENT_VERSION_WEB } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.deviceSleepSettings, ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

/** Donner l'accord porte la version LUE au GET ; le retirer ne porte que le refus (200, il efface l'état chez tous). */
export async function saveSleepConsent(deps: SleepDeps, update: SleepConsentUpdate): Promise<ApiResult<SleepConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.deviceSleepSettings, body: update });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

export type SleepProblemKey = 'sleep.global.minor' | 'sleep.global.stale' | 'sleep.settings.busy' | 'sleep.settings.offline' | 'sleep.settings.failed';

const PROBLEM_BY_CODE: Readonly<Record<string, SleepProblemKey>> = {
  SLEEP_CONSENT_MINOR: 'sleep.global.minor',
  SLEEP_CONSENT_VERSION_STALE: 'sleep.global.stale',
  SLEEP_BUSY: 'sleep.settings.busy',
};

/** La phrase d'un refus : le code de la passerelle d'abord, puis la coupure du réseau, puis le reste. */
export function sleepConsentFailure(result: ApiFailure): SleepProblemKey {
  const byCode = result.code === undefined ? undefined : PROBLEM_BY_CODE[result.code];
  if (byCode !== undefined) return byCode;
  return result.status === 0 ? 'sleep.settings.offline' : 'sleep.settings.failed';
}

/** Mon accord pour une personne : voit-elle si je dors ? Faux tant que le serveur ne dit pas vrai. */
export type SleepPersonShare = { readonly shared: boolean };

const decodePersonSettings = (raw: unknown): SleepPersonShare => ({ shared: objectOf(raw)?.shared === true });

export const sleepPersonSettingsQueryKey = (userId: string) => ['relations', 'sleep-settings', userId] as const;

export async function loadSleepPersonSettings(deps: SleepDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<SleepPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { shared: false } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdSleepSettings(userId), ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export async function saveSleepPersonSettings(deps: SleepDeps, userId: string, shared: boolean): Promise<ApiResult<SleepPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdSleepSettings(userId), body: { shared } });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}
