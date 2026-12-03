import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  LocalTimeAck,
  LocalTimeAnnouncement,
  LocalTimeAnnouncementKind,
  LocalTimeClearedEventData,
  LocalTimeEmitterSettings,
  LocalTimeState,
  LocalTimeUpdatedEventData,
} from '@meeshy/shared/types/local-time';
import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';

import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';

/**
 * **L'HEURE LOCALE DE MES AMIS, TELLE QUE LA PASSERELLE LA SERT** (#18739, TEL-03 ; contrat
 * `packages/shared/types/local-time.ts`). Même forme qu'« en appel » (`phone-call.ts`), à une différence près : un
 * navigateur CONNAÎT son fuseau, il le RAPPORTE donc (`PUT /me/device/time-zone`) comme les applications.
 *
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL les genres d'annonce, tenus
 * égaux au contrat par un témoin. Le fuseau, lui, passe par `canonicalTimeZone` de `@meeshy/shared/utils/local-time`
 * (pur, sans `zod`) : un fuseau que ce navigateur ne sait pas lire n'entre jamais dans le cache.
 *
 * Production rétrocompatible : une annonce d'un genre inconnu est ignorée sans perdre l'état.
 */

export type LocalTimeDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const LOCAL_TIME_ANNOUNCEMENT_KINDS_WEB = ['changed'] as const satisfies readonly LocalTimeAnnouncementKind[];

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const zoneOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text === null ? null : canonicalTimeZone(text);
};
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });

export function decodeLocalTimeState(raw: unknown): LocalTimeState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const timeZone = zoneOf(wire?.timeZone);
  return userId === null || timeZone === null ? null : { userId, timeZone };
}

function decodeAnnouncement(raw: unknown): LocalTimeAnnouncement | null {
  const wire = objectOf(raw);
  const kind = LOCAL_TIME_ANNOUNCEMENT_KINDS_WEB.find((candidate) => candidate === wire?.kind);
  const at = instantOf(wire?.at);
  return kind === undefined || at === null ? null : { kind, at };
}

/** `local-time:updated` — le fuseau d'un Ami ; sans annonce, une mise à jour silencieuse (rattrapage, accès gagné). */
export function decodeLocalTimeUpdated(raw: unknown): LocalTimeUpdatedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeLocalTimeState(wire?.state);
  if (userId === null || state === null || state.userId !== userId) return null;
  const announcement = decodeAnnouncement(wire?.announcement);
  return { userId, state, ...(announcement === null ? {} : { announcement }) };
}

/** `local-time:cleared` — le fuseau ne m'est plus servi. */
export function decodeLocalTimeCleared(raw: unknown): LocalTimeClearedEventData | null {
  const userId = textOf(objectOf(raw)?.userId);
  return userId === null ? null : { userId };
}

/** `GET /relations/local-times` — le rattrapage, à chaque socket accrochée. */
export async function loadLocalTimeSnapshot(deps: LocalTimeDeps): Promise<ApiResult<readonly LocalTimeState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.localTimes });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeLocalTimeState(item) ?? []) };
}

/** `PUT /me/device/time-zone` — le fuseau de ce navigateur ; l'accusé rend sa forme canonique. */
export async function reportDeviceTimeZone(deps: LocalTimeDeps, timeZone: string): Promise<ApiResult<LocalTimeAck>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { timeZone } };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.deviceTimeZone, body: { timeZone } });
  if (!result.ok) return result;
  return { ok: true, data: { timeZone: zoneOf(objectOf(result.data)?.timeZone) ?? timeZone } };
}

/** Le réglage GLOBAL — vrai par défaut : un champ absent ne le coupe pas. */
const decodeEmitterSettings = (raw: unknown): LocalTimeEmitterSettings => ({ sharingEnabled: objectOf(raw)?.sharingEnabled !== false });

export const LOCAL_TIME_EMITTER_SETTINGS_QUERY_KEY = ['me', 'local-time-settings'] as const;

export async function loadLocalTimeEmitterSettings(deps: LocalTimeDeps, signal?: AbortSignal): Promise<ApiResult<LocalTimeEmitterSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { sharingEnabled: true } };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.deviceTimeZoneSettings, ...withSignal(signal) });
  return result.ok ? { ok: true, data: decodeEmitterSettings(result.data) } : result;
}

export async function saveLocalTimeEmitterSettings(deps: LocalTimeDeps, sharingEnabled: boolean): Promise<ApiResult<LocalTimeEmitterSettings>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'PUT', path: meEndpoints.deviceTimeZoneSettings, body: { sharingEnabled } });
  return result.ok ? { ok: true, data: decodeEmitterSettings(result.data) } : result;
}
