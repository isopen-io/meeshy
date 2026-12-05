import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import type {
  SosAck,
  SosAckKind,
  SosBattery,
  SosEmergencyNumberDueEventData,
  SosEndedEventData,
  SosEndedReason,
  SosOwnState,
  SosStartedEventData,
  SosState,
  SosVia,
} from '@meeshy/shared/types/sos';

import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';
import { decodeLastPosition } from './inactivity';

/**
 * **LE SOS DE MES SANGS, TEL QUE LA PASSERELLE LE SERT** (#14148, SEC-01 ; accusé et escalade #21115, VIE-02 ; contrat
 * `packages/shared/types/sos.ts`). Même forme que la chute détectée (`fall.ts`), dont il partage le décodage de la
 * position.
 *
 * Le lecteur (un Sang, ou un Proche désigné en escalade) voit l'état servi : depuis quand, la position et la batterie
 * que la personne a données, et des COMPTES d'accusés avec le sien — jamais qui sont les autres lecteurs. Il accuse en
 * un geste (`POST /relations/:id/sos/ack`). La personne en SOS, elle, lit son propre état (`GET /me/sos`) : qui a vu,
 * qui arrive, et quand le numéro d'urgence lui est proposé.
 *
 * Le contrat importe `zod` classique : ce client ne le lit qu'en TYPE, et écrit en LITTÉRAL les raisons, les accusés
 * et les chemins, tenus égaux au contrat par un témoin.
 *
 * Production rétrocompatible : une position, une batterie, un chemin ou un accusé illisibles se taisent sans perdre
 * l'état, une raison inconnue vaut `withdrawn` (l'état ne m'est plus servi), un champ en trop ne traverse pas.
 */

export type SosDeps = { readonly source: DataSource; readonly transport: HttpTransport };

export const SOS_ENDED_REASONS_WEB = ['ended', 'expired', 'withdrawn'] as const satisfies readonly SosEndedReason[];
export const SOS_ACK_KINDS_WEB = ['seen', 'coming'] as const satisfies readonly SosAckKind[];
export const SOS_VIAS_WEB = ['blood', 'escalation'] as const satisfies readonly SosVia[];

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const countOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);
const ackKindOf = (value: unknown): SosAckKind | null => SOS_ACK_KINDS_WEB.find((candidate) => candidate === value) ?? null;

function decodeBattery(raw: unknown): SosBattery | null {
  const wire = objectOf(raw);
  const level = wire?.level;
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 100 || typeof wire?.charging !== 'boolean') return null;
  return { level, charging: wire.charging };
}

export function decodeSosState(raw: unknown): SosState | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const startedAt = instantOf(wire?.startedAt);
  const expiresAt = instantOf(wire?.expiresAt);
  const seenCount = countOf(wire?.seenCount);
  const comingCount = countOf(wire?.comingCount);
  if (userId === null || startedAt === null || expiresAt === null || seenCount === null || comingCount === null) return null;
  const position = decodeLastPosition(wire?.position);
  const battery = decodeBattery(wire?.battery);
  return {
    userId,
    startedAt,
    expiresAt,
    discreet: wire?.discreet === true,
    via: SOS_VIAS_WEB.find((candidate) => candidate === wire?.via) ?? 'blood',
    ...(position === null ? {} : { position }),
    ...(battery === null ? {} : { battery }),
    seenCount,
    comingCount,
    myAck: ackKindOf(wire?.myAck),
    escalated: wire?.escalated === true,
  };
}

/** `sos:started` / `sos:updated` — à un lecteur : l'état de la personne nommée, et d'elle seule. */
export function decodeSosStarted(raw: unknown): SosStartedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const state = decodeSosState(wire?.state);
  return userId === null || state === null || state.userId !== userId ? null : { userId, state };
}

/** `sos:ended` — la personne a terminé, le SOS a expiré, ou il ne m'est plus servi. */
export function decodeSosEnded(raw: unknown): SosEndedEventData | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  if (userId === null) return null;
  const startedAt = textOf(wire?.startedAt);
  return { userId, reason: SOS_ENDED_REASONS_WEB.find((candidate) => candidate === wire?.reason) ?? 'withdrawn', ...(startedAt === null ? {} : { startedAt }) };
}

/** `sos:ack-received` — à la personne en SOS : qui a accusé, et comment. */
export function decodeSosAckReceived(raw: unknown): SosAck | null {
  const wire = objectOf(raw);
  const userId = textOf(wire?.userId);
  const kind = ackKindOf(wire?.kind);
  const at = instantOf(wire?.at);
  return userId === null || kind === null || at === null ? null : { userId, kind, at };
}

/** `sos:emergency-number-due` — à la personne en SOS : personne n'a répondu, le numéro d'urgence est à proposer. */
export function decodeSosEmergencyNumberDue(raw: unknown): SosEmergencyNumberDueEventData | null {
  const at = instantOf(objectOf(raw)?.at);
  return at === null ? null : { at };
}

export function decodeSosOwnState(raw: unknown): SosOwnState | null {
  const wire = objectOf(raw);
  const startedAt = instantOf(wire?.startedAt);
  const expiresAt = instantOf(wire?.expiresAt);
  if (startedAt === null || expiresAt === null) return null;
  const acks = (Array.isArray(wire?.acks) ? wire.acks : []).flatMap((ack) => decodeSosAckReceived(ack) ?? []);
  return {
    startedAt,
    expiresAt,
    discreet: wire?.discreet === true,
    acks,
    escalated: wire?.escalated === true,
    emergencyNumberDueAt: instantOf(wire?.emergencyNumberDueAt),
  };
}

/** `GET /relations/sos` — le rattrapage des SOS en cours qui me sont servis, à chaque socket accrochée. */
export async function loadSosSnapshot(deps: SosDeps): Promise<ApiResult<readonly SosState[]>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: [] };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: relationsEndpoints.sos });
  if (!result.ok) return result;
  const items = objectOf(result.data)?.items;
  return { ok: true, data: (Array.isArray(items) ? items : []).flatMap((item) => decodeSosState(item) ?? []) };
}

/** `GET /me/sos` — mon propre SOS, nul quand je n'en ai pas en cours. */
export async function loadOwnSos(deps: SosDeps): Promise<ApiResult<SosOwnState | null>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: null };
  const result = await deps.transport.request<unknown>({ method: 'GET', path: meEndpoints.sos });
  return result.ok ? { ok: true, data: decodeSosOwnState(objectOf(result.data)?.state) } : result;
}

export type SosAckOutcome = { readonly recorded: boolean };

/** « Je l'ai vu » / « J'arrive » — un 404 dit que ce SOS ne m'est plus servi. */
export async function ackSos(deps: SosDeps, emitterId: string, kind: SosAckKind): Promise<ApiResult<SosAckOutcome>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: false, status: 0, error: 'Indisponible en démonstration' };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.byUserIdSosAck(emitterId), body: { kind } });
  return result.ok ? { ok: true, data: { recorded: objectOf(result.data)?.recorded === true } } : result;
}
