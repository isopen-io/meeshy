import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  CallAvailabilityAnnouncement,
  CallAvailabilityClearAck,
  CallAvailabilityClearedEventData,
  CallAvailabilityClearedReason,
  CallAvailabilitySet,
  CallAvailabilitySetAck,
  CallAvailabilityState,
  CallAvailabilityUpdatedEventData,
} from '@meeshy/shared/types/call-availability';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';

/**
 * **« DISPO POUR UN APPEL », TEL QUE LA PASSERELLE LE SERT** (#18743, TEL-07 ; contrat `packages/shared/types/call-availability.ts`).
 * Même découpage que « je ne me sens pas bien » (`unwell.ts`), sans rien de la santé : ni accord global, ni garde d'âge.
 * Le geste vaut accord. La pose ne porte qu'une durée FERMÉE (`hour` | `evening`) et le fuseau IANA de l'appareil.
 *
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL les raisons d'extinction et
 * les types de push, tenus égaux au contrat par un témoin. Production rétrocompatible : une annonce ou une raison
 * inconnue s'ignore sans perdre l'événement ; un état illisible ne vaut rien (l'hôte retire alors l'état tenu).
 */

export type CallAvailabilityDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const CALL_AVAILABILITY_CLEARED_REASONS_WEB = ['ended', 'withdrawn'] as const satisfies readonly CallAvailabilityClearedReason[];
/** Lus par le service worker (`public/sw-push-circle-signal.js`). */
export const CALL_AVAILABILITY_PUSH_TYPES_WEB = { available: 'call_availability', ended: 'call_availability_ended' } as const;

/** Mon statut : depuis quand, et jusqu'à quand. */
export type MyCallAvailability = { readonly since: string; readonly until: string };

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });
const unavailable: ApiFailure = { ok: false, status: 0, error: 'Indisponible en démonstration' };

export function decodeCallAvailabilityState(raw: unknown): CallAvailabilityState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const since = instantOf(wire?.since);
  const until = instantOf(wire?.until);
  return userId === null || since === null || until === null ? null : { userId, since, until };
}

function decodeAnnouncement(raw: unknown): CallAvailabilityAnnouncement | null {
  const wire = objectOf(raw);
  const at = instantOf(wire?.at);
  return wire?.kind !== 'available' || at === null ? null : { kind: 'available', at };
}

/** `call-availability:updated` — l'état servi, qui REMPLACE le précédent ; sans annonce, une mise à jour silencieuse. */
export function decodeCallAvailabilityUpdated(raw: unknown): CallAvailabilityUpdatedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeCallAvailabilityState(wire?.state);
  if (userId === null || state === null || state.userId !== userId) return null;
  const announcement = decodeAnnouncement(wire?.announcement);
  return { userId, state, ...(announcement === null ? {} : { announcement }) };
}

/** `call-availability:cleared` — éteint à la main, ou plus servi. Une raison inconnue s'ignore. */
export function decodeCallAvailabilityCleared(raw: unknown): CallAvailabilityClearedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  if (userId === null) return null;
  const reason = CALL_AVAILABILITY_CLEARED_REASONS_WEB.find((candidate) => candidate === wire?.reason);
  return reason === undefined ? { userId } : { userId, reason };
}

/** `GET /relations/call-availability` — le rattrapage, à chaque socket accrochée. */
export async function loadCallAvailabilitySnapshot(deps: CallAvailabilityDeps): Promise<ApiResult<readonly CallAvailabilityState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.callAvailability });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeCallAvailabilityState(item) ?? []) };
}

/** `GET /me/call-availability` — MON statut, relu sur chacun de mes appareils ; `null` quand rien n'est posé. */
export async function loadMyCallAvailability(deps: CallAvailabilityDeps, signal?: AbortSignal): Promise<ApiResult<MyCallAvailability | null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.callAvailability, ...withSignal(signal) });
  if (!result.ok) return result;
  const wire = objectOf(result.data);
  const since = instantOf(wire?.since);
  const until = instantOf(wire?.availableUntil);
  return { ok: true, data: wire?.available !== true || since === null || until === null ? null : { since, until } };
}

/** `PUT /me/call-availability` — `recorded: false` : un statut était déjà posé, seule sa fin est remplacée. */
export async function setCallAvailability(deps: CallAvailabilityDeps, body: CallAvailabilitySet): Promise<ApiResult<CallAvailabilitySetAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.callAvailability, body: { until: body.until, timezone: body.timezone } });
  if (!result.ok) return result;
  const wire = objectOf(result.data);
  const since = instantOf(wire?.since);
  const availableUntil = instantOf(wire?.availableUntil);
  if (since === null || availableUntil === null) return { ok: false, status: 502, error: 'Accusé illisible' };
  const servedCount = typeof wire?.servedCount === 'number' && Number.isInteger(wire.servedCount) ? wire.servedCount : 0;
  return { ok: true, data: { recorded: wire?.recorded === true, since, availableUntil, servedCount } };
}

/** `DELETE /me/call-availability` — « Plus dispo ». */
export async function clearCallAvailability(deps: CallAvailabilityDeps): Promise<ApiResult<CallAvailabilityClearAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'DELETE', path: meEndpoints.callAvailability });
  return result.ok ? { ok: true, data: { cleared: objectOf(result.data)?.cleared === true } } : result;
}

export type CallAvailabilityProblemKey = 'callAvailability.problem.busy' | 'callAvailability.problem.offline' | 'callAvailability.problem.failed';

/** La phrase d'un refus : le verrou pris d'abord (à rejouer), puis la coupure du réseau, puis le reste. */
export function callAvailabilityFailure(result: ApiFailure): CallAvailabilityProblemKey {
  if (result.code === 'CALL_AVAILABILITY_BUSY') return 'callAvailability.problem.busy';
  return result.status === 0 ? 'callAvailability.problem.offline' : 'callAvailability.problem.failed';
}

/** Mon réglage pour une personne : lui est-il servi ? */
export type CallAvailabilityPersonShare = { readonly shared: boolean };

/**
 * Servi PAR DÉFAUT dès Ami : seul un `false` explicite exclut. Une réponse muette se lit donc « servi » — l'interrupteur
 * ne fait jamais croire qu'une personne est exclue quand elle ne l'est pas.
 */
const decodePersonSettings = (raw: unknown): CallAvailabilityPersonShare => ({ shared: objectOf(raw)?.shared !== false });

export const callAvailabilityPersonSettingsQueryKey = (userId: string) => ['relations', 'call-availability-settings', userId] as const;

export async function loadCallAvailabilityPersonSettings(deps: CallAvailabilityDeps, userId: string, signal?: AbortSignal): Promise<ApiResult<CallAvailabilityPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { shared: true } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.byUserIdCallAvailabilitySettings(userId), ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}

export async function saveCallAvailabilityPersonSettings(deps: CallAvailabilityDeps, userId: string, shared: boolean): Promise<ApiResult<CallAvailabilityPersonShare>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return unavailable;
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: relationsEndpoints.byUserIdCallAvailabilitySettings(userId), body: { shared } });
  return result.ok ? { ok: true, data: decodePersonSettings(result.data) } : result;
}
