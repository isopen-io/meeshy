import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { BATTERY_ASK_ANSWERS, BATTERY_ERROR_CODES, type BatteryAskAnswer } from '@meeshy/shared/types/battery-constants';
import type { BatteryAskAnsweredEventData, BatteryAskBattery, BatteryAskedEventData, BatteryAsker, BatteryReport } from '@meeshy/shared/types/battery';
import { BATTERY_CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/battery-event-names';

import type { SocketClient } from '@/lib/net/socket';

import type { BatteryDeps } from './battery';
import type { ApiResult } from './http';

/**
 * **« TU AS LA CHARGE ? »** (spec `2026-12-06-ville-des-publications-et-tu-as-la-charge-design.md` § 2) — la demande
 * VISIBLE qui remplace le relevé silencieux : le demandeur est nommé et joint SON niveau (`own`) ; le destinataire
 * répond Oui ou Non, et sa réponse envoie son niveau UNE fois. Fermer n'envoie rien.
 *
 * La socket vivante d'abord (`battery:ask`, `battery:ask-answer`, avec accusé), REST sinon (même service côté
 * passerelle). Le niveau de CE navigateur vient de `navigator.getBattery()` quand il existe : sans lui, la demande
 * part sans `own`, et la réponse — qui EXIGE un relevé — ne peut pas partir.
 */

type Wire = Readonly<Record<string, unknown>>;

const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const instantOf = (value: unknown): string | null => {
  const text = textOf(value);
  return text !== null && Number.isFinite(Date.parse(text)) ? text : null;
};
const percentOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : null;
const ASK_ID = /^[0-9a-f]{32}$/i;
const askIdOf = (value: unknown): string | null => (typeof value === 'string' && ASK_ID.test(value) ? value : null);

type BatteryManagerLike = { readonly level: number; readonly charging: boolean };
export type BatteryNavigator = { readonly getBattery?: () => Promise<BatteryManagerLike> };

const ACK_TIMEOUT_MS = 8_000;

/** Ce navigateur sait-il dire son niveau ? Sans `getBattery`, une réponse (qui exige un relevé) est impossible. */
export const canReportBattery = (nav: BatteryNavigator | undefined = globalThis.navigator as BatteryNavigator | undefined): boolean =>
  typeof nav?.getBattery === 'function';

/** Le relevé de CE navigateur, au format du contrat — `null` quand il ne sait pas le dire. */
export async function readOwnBattery(
  nav: BatteryNavigator | undefined = globalThis.navigator as BatteryNavigator | undefined,
  now: () => Date = () => new Date(),
): Promise<BatteryReport | null> {
  if (nav === undefined || typeof nav.getBattery !== 'function') return null;
  try {
    const manager = await nav.getBattery();
    if (!Number.isFinite(manager.level) || typeof manager.charging !== 'boolean') return null;
    const level = Math.min(100, Math.max(0, Math.round(manager.level * 100)));
    return { level, charging: manager.charging, lowPower: false, measuredAt: now().toISOString() };
  } catch {
    return null;
  }
}

function decodeBattery(raw: unknown): BatteryAskBattery | null {
  const wire = objectOf(raw);
  const level = percentOf(wire?.level);
  const measuredAt = instantOf(wire?.measuredAt);
  if (wire === null || level === null || measuredAt === null || typeof wire.charging !== 'boolean') return null;
  return { level, charging: wire.charging, measuredAt };
}

function decodeAsker(raw: unknown): BatteryAsker | null {
  const wire = objectOf(raw);
  const id = textOf(wire?.id);
  const username = typeof wire?.username === 'string' ? wire.username : null;
  if (wire === null || id === null || username === null) return null;
  return { id, username, displayName: textOf(wire.displayName), avatar: textOf(wire.avatar) };
}

/** `battery:asked` — au destinataire : X demande si tu as la charge, avec le niveau de X (ou rien). */
export function decodeBatteryAsked(raw: unknown): BatteryAskedEventData | null {
  const wire = objectOf(raw);
  const askId = askIdOf(wire?.askId);
  const askedAt = instantOf(wire?.askedAt);
  const asker = decodeAsker(wire?.asker);
  if (wire === null || askId === null || askedAt === null || asker === null) return null;
  return { askId, askedAt, asker, askerBattery: decodeBattery(wire.askerBattery) };
}

/** `battery:ask-answered` — au demandeur : la réponse, et le niveau du destinataire, une fois. */
export function decodeBatteryAskAnswered(raw: unknown): BatteryAskAnsweredEventData | null {
  const wire = objectOf(raw);
  const askId = askIdOf(wire?.askId);
  const userId = textOf(wire?.userId);
  const answer = BATTERY_ASK_ANSWERS.find((candidate) => candidate === wire?.answer);
  const battery = decodeBattery(wire?.battery);
  const answeredAt = instantOf(wire?.answeredAt);
  if (askId === null || userId === null || answer === undefined || battery === null || answeredAt === null) return null;
  return { askId, userId, answer, battery, answeredAt };
}

export type BatteryAskOutcome = 'sent' | 'too-soon' | 'forbidden' | 'rate-limited' | 'offline' | 'failed';
export type BatteryAnswerOutcome = 'answered' | 'gone' | 'offline' | 'failed';

type Refusal = { readonly code?: string; readonly status?: number };

const askOutcomeOf = ({ code, status }: Refusal): BatteryAskOutcome => {
  if (code === BATTERY_ERROR_CODES.PULL_TOO_SOON) return 'too-soon';
  if (code === BATTERY_ERROR_CODES.PULL_FORBIDDEN) return 'forbidden';
  if (code === BATTERY_ERROR_CODES.RATE_LIMITED || status === 429) return 'rate-limited';
  return status === 0 ? 'offline' : 'failed';
};

const answerOutcomeOf = ({ code, status }: Refusal): BatteryAnswerOutcome => {
  if (code === BATTERY_ERROR_CODES.ASK_GONE || status === 410) return 'gone';
  return status === 0 ? 'offline' : 'failed';
};

/** L'accusé d'une socket : `{ success: true }` ou `{ success: false, code }` ; illisible = échec. */
async function acknowledged(socket: SocketClient & Required<Pick<SocketClient, 'emitWithAck'>>, event: string, payload: unknown): Promise<Refusal | null> {
  try {
    const ack = objectOf(await socket.emitWithAck(event, payload, ACK_TIMEOUT_MS));
    if (ack?.success === true) return null;
    return { ...(typeof ack?.code === 'string' ? { code: ack.code } : {}) };
  } catch {
    return {};
  }
}

const liveSocket = (socket: SocketClient | null): socket is SocketClient & Required<Pick<SocketClient, 'emitWithAck'>> =>
  socket !== null && socket.connected && socket.emitWithAck !== undefined;

const refusalOf = (result: ApiResult<unknown>): Refusal | null =>
  result.ok ? null : { ...(result.code === undefined ? {} : { code: result.code }), status: result.status };

export type BatteryAskChannel = { readonly deps: BatteryDeps; readonly socket: SocketClient | null };

/** « Tu as la charge ? » vers `userId`, avec mon niveau quand ce navigateur sait le dire. */
export async function askBatteryCharge({ deps, socket, userId, own }: BatteryAskChannel & { readonly userId: string; readonly own: BatteryReport | null }): Promise<BatteryAskOutcome> {
  if (__FIXTURES__ && deps.source === 'fixtures') return 'failed';
  const payload = own === null ? { userId } : { userId, own };
  if (liveSocket(socket)) {
    const refusal = await acknowledged(socket, BATTERY_CLIENT_EVENTS.BATTERY_ASK, payload);
    return refusal === null ? 'sent' : askOutcomeOf(refusal);
  }
  const body = own === null ? {} : { own };
  const refusal = refusalOf(await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.byUserIdBatteryAsk(userId), body }));
  return refusal === null ? 'sent' : askOutcomeOf(refusal);
}

/** Oui ou Non : les deux envoient mon niveau, une fois. */
export async function answerBatteryCharge({
  deps,
  socket,
  askId,
  answer,
  report,
}: BatteryAskChannel & { readonly askId: string; readonly answer: BatteryAskAnswer; readonly report: BatteryReport }): Promise<BatteryAnswerOutcome> {
  if (__FIXTURES__ && deps.source === 'fixtures') return 'failed';
  if (liveSocket(socket)) {
    const refusal = await acknowledged(socket, BATTERY_CLIENT_EVENTS.BATTERY_ASK_ANSWER, { askId, answer, report });
    return refusal === null ? 'answered' : answerOutcomeOf(refusal);
  }
  const refusal = refusalOf(await deps.transport.request<unknown>({ method: 'POST', path: relationsEndpoints.batteryAsksByAskIdAnswer(askId), body: { answer, report } }));
  return refusal === null ? 'answered' : answerOutcomeOf(refusal);
}
