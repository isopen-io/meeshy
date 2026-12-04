import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  UnwellAnnouncement,
  UnwellClearAck,
  UnwellClearedEventData,
  UnwellClearedReason,
  UnwellConsentSettings,
  UnwellConsentUpdate,
  UnwellDeclareAck,
  UnwellDeclaredEventData,
  UnwellState,
} from '@meeshy/shared/types/unwell';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { HORS_DISQUE_PREFIXE } from './souverain';

/**
 * **« JE NE ME SENS PAS BIEN », TEL QUE LA PASSERELLE LE SERT** (#18749, SAN-02 ; contrat `packages/shared/types/unwell.ts`).
 * Même forme que le sommeil (`sleep.ts`) : l'accord GLOBAL versionné, le réglage PAR PERSONNE, le rattrapage, et ici le
 * GESTE — un état FERMÉ, `{ state: 'unwell' }`, jamais un texte libre, un symptôme ni une heure.
 *
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL les raisons de levée, la
 * version du texte d'accord et les types de push, tenus égaux au contrat par un témoin. Le décodeur ne garde que les
 * trois champs de `UnwellState`. Production rétrocompatible : une annonce ou une raison inconnue s'ignore sans perdre
 * l'événement ; un état illisible ne vaut rien (l'hôte retire alors l'état tenu).
 */

export type UnwellDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const UNWELL_CLEARED_REASONS_WEB = ['better', 'withdrawn'] as const satisfies readonly UnwellClearedReason[];
/** La version du texte d'accord que ce client affiche ; la passerelle sert la sienne (`currentVersion`), qui fait foi. */
export const UNWELL_CONSENT_VERSION_WEB = '2026-11-30';
/** Les types NEUTRES du push (`circle_signal`), lus par le service worker (`public/sw-push-circle-signal.js`). */
export const CIRCLE_SIGNAL_PUSH_TYPES_WEB = { declared: 'circle_signal', cleared: 'circle_signal_cleared' } as const;

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });
const unavailable: ApiFailure = { ok: false, status: 0, error: 'Indisponible en démonstration' };

export function decodeUnwellState(raw: unknown): UnwellState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const since = instantOf(wire?.since);
  const expiresAt = instantOf(wire?.expiresAt);
  return userId === null || since === null || expiresAt === null ? null : { userId, since, expiresAt };
}

function decodeAnnouncement(raw: unknown): UnwellAnnouncement | null {
  const wire = objectOf(raw);
  const at = instantOf(wire?.at);
  return wire?.kind !== 'declared' || at === null ? null : { kind: 'declared', at };
}

/** `unwell:declared` — l'état servi, qui REMPLACE le précédent ; sans annonce, une mise à jour silencieuse. */
export function decodeUnwellDeclared(raw: unknown): UnwellDeclaredEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeUnwellState(wire?.state);
  if (userId === null || state === null || state.userId !== userId) return null;
  const announcement = decodeAnnouncement(wire?.announcement);
  return { userId, state, ...(announcement === null ? {} : { announcement }) };
}

/** `unwell:cleared` — « Ça va mieux », ou l'état ne m'est plus servi. Une raison inconnue s'ignore. */
export function decodeUnwellCleared(raw: unknown): UnwellClearedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  if (userId === null) return null;
  const reason = UNWELL_CLEARED_REASONS_WEB.find((candidate) => candidate === wire?.reason);
  return reason === undefined ? { userId } : { userId, reason };
}

/** `GET /relations/unwell` — le rattrapage, à chaque socket accrochée. */
export async function loadUnwellSnapshot(deps: UnwellDeps): Promise<ApiResult<readonly UnwellState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.unwell });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeUnwellState(item) ?? []) };
}

/** `POST /me/health/unwell` — UN état fermé. `recorded: false` : déjà déclaré, rien n'est repoussé. */
export async function declareUnwell(deps: UnwellDeps): Promise<ApiResult<UnwellDeclareAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'POST', path: meEndpoints.healthUnwell, body: { state: 'unwell' } });
  if (!result.ok) return result;
  const wire = objectOf(result.data);
  const since = instantOf(wire?.since);
  const expiresAt = instantOf(wire?.expiresAt);
  if (since === null || expiresAt === null) return { ok: false, status: 502, error: 'Accusé illisible' };
  const servedCount = typeof wire?.servedCount === 'number' && Number.isInteger(wire.servedCount) ? wire.servedCount : 0;
  return { ok: true, data: { recorded: wire?.recorded === true, since, expiresAt, servedCount } };
}

/** `DELETE /me/health/unwell` — « Ça va mieux ». */
export async function clearUnwell(deps: UnwellDeps): Promise<ApiResult<UnwellClearAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'DELETE', path: meEndpoints.healthUnwell });
  return result.ok ? { ok: true, data: { cleared: objectOf(result.data)?.cleared === true } } : result;
}

const decodeConsent = (raw: unknown): UnwellConsentSettings => {
  const wire = objectOf(raw);
  return { consentedAt: instantOf(wire?.consentedAt), consentVersion: textOf(wire?.consentVersion), currentVersion: textOf(wire?.currentVersion) ?? UNWELL_CONSENT_VERSION_WEB };
};

/** L'accord ne vaut que daté ET donné sur la version COURANTE du texte (la loi `isUnwellConsentCurrent` du serveur). */
export const isUnwellConsentCurrent = (settings: UnwellConsentSettings | null): boolean =>
  settings !== null && settings.consentedAt !== null && settings.consentVersion === settings.currentVersion;

/** Hors disque (#16984) : l'accord à une donnée de santé ne survit pas à la session dans `localStorage`. */
export const UNWELL_CONSENT_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'me', 'unwell-consent'] as const;

export async function loadUnwellConsent(deps: UnwellDeps, signal?: AbortSignal): Promise<ApiResult<UnwellConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { consentedAt: null, consentVersion: null, currentVersion: UNWELL_CONSENT_VERSION_WEB } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.healthUnwellSettings, ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

/** Donner l'accord porte la version LUE au GET ; le retirer ne porte que le refus (200, il efface l'état chez tous). */
export async function saveUnwellConsent(deps: UnwellDeps, update: UnwellConsentUpdate): Promise<ApiResult<UnwellConsentSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.healthUnwellSettings, body: update });
  return result.ok ? { ok: true, data: decodeConsent(result.data) } : result;
}

export type UnwellProblemKey =
  | 'unwell.problem.minor'
  | 'unwell.problem.stale'
  | 'unwell.problem.consentRequired'
  | 'unwell.problem.busy'
  | 'unwell.problem.offline'
  | 'unwell.problem.failed';

const PROBLEM_BY_CODE: Readonly<Record<string, UnwellProblemKey>> = {
  UNWELL_CONSENT_MINOR: 'unwell.problem.minor',
  UNWELL_CONSENT_VERSION_STALE: 'unwell.problem.stale',
  UNWELL_CONSENT_REQUIRED: 'unwell.problem.consentRequired',
  UNWELL_BUSY: 'unwell.problem.busy',
};

/** La phrase d'un refus : le code de la passerelle d'abord, puis la coupure du réseau, puis le reste. */
export function unwellFailure(result: ApiFailure): UnwellProblemKey {
  const byCode = result.code === undefined ? undefined : PROBLEM_BY_CODE[result.code];
  if (byCode !== undefined) return byCode;
  return result.status === 0 ? 'unwell.problem.offline' : 'unwell.problem.failed';
}

/** Mon réglage pour une personne : est-elle prévenue ? Faux tant que le serveur ne dit pas vrai. */
export type UnwellPersonShare = { readonly shared: boolean };

const decodePersonSettings = (raw: unknown): UnwellPersonShare => ({ shared: objectOf(raw)?.shared === true });

/** Hors disque (#16984) : ce réglage dit à qui part une donnée de santé. */
export const unwellPersonSettingsQueryKey = (userId: string) => [HORS_DISQUE_PREFIXE, 'relations', 'unwell-settings', userId] as const;

export async function loadUnwellPersonSettings(deps: UnwellDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<UnwellPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { shared: false } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdUnwellSettings(userId), ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export async function saveUnwellPersonSettings(deps: UnwellDeps, userId: string, shared: boolean): Promise<ApiResult<UnwellPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdUnwellSettings(userId), body: { shared } });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}
