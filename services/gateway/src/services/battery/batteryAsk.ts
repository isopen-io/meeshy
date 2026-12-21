/**
 * « TU AS LA CHARGE ? » — la demande VISIBLE de batterie, qui remplace dans les interfaces le
 * relevé silencieux (`batteryPull.ts`, gardé pour les clients antérieurs).
 *
 * 1. Le demandeur (un Sang, même loi et même cadence que le relevé : `device.battery.pull`, une
 *    fois toutes les 5 min par paire) envoie `battery:ask` avec SON niveau (`own`).
 * 2. Le destinataire reçoit `battery:asked` sur ses sockets ET une notification à deux actions
 *    (« Oui » / « Non », catégorie `MEESHY_BATTERY_ASK`) qui NOMME le demandeur et porte son
 *    niveau, posé sur son avatar dans la modale.
 * 3. OUI ou NON, la réponse (`battery:ask-answer`, ou `POST /relations/battery/asks/:askId/answer`
 *    depuis l'action de la notification) envoie le niveau du destinataire UNE fois : la demande
 *    est consommée par un verrou `setnx`, une seconde réponse est refusée (`ASK_GONE`).
 * 4. Fermer la notification n'envoie RIEN : la demande expire (`BATTERY_ASK_TTL_SECONDS`).
 *
 * Un Sang que le destinataire a EXCLU reçoit le même accusé qu'un Sang servi, mais rien ne part
 * vers le destinataire : la route n'est pas un oracle sur un choix privé.
 */
import { randomBytes } from 'node:crypto';
import {
  BATTERY_ASK_TTL_SECONDS,
  BATTERY_ERROR_CODES,
  batteryAskAnswerPayloadSchema,
  batteryAskPayloadSchema,
  type BatteryAskAck,
  type BatteryAskAnswerAck,
  type BatteryAskAnsweredEventData,
  type BatteryAskBattery,
  type BatteryAskedEventData,
  type BatteryAsker,
  type BatteryAskAnswer,
  type BatteryReport,
} from '@meeshy/shared/types/battery';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { emitServerEvent, type ServerEventName, type ServerEventPayload } from '../../socketio/serverEmit';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { pairAccessAmong } from '../relations/pairAccess';
import { batteryAccessAmong } from './batteryAccess';
import type { BatteryPullDeps } from './batteryPull';
import { claimBatteryPull } from './batteryStore';

/** Ce que les deux notifications disent ; la composition (langue, titre) vit dans `batteryAskPush.ts`. */
export type BatteryAskNotice =
  | { readonly kind: 'ask'; readonly recipientId: string; readonly asker: BatteryAsker; readonly askId: string; readonly askerBattery: BatteryAskBattery | null }
  | { readonly kind: 'answer'; readonly recipientId: string; readonly answererId: string; readonly answer: BatteryAskAnswer; readonly battery: BatteryAskBattery };

export type BatteryAskDeps = Pick<BatteryPullDeps, 'prisma' | 'cache' | 'io' | 'now'> & {
  /** Notification + push ; un échec n'annule ni la demande ni la réponse (le socket est déjà parti). */
  readonly notify: (notice: BatteryAskNotice) => Promise<void>;
};

type StoredAsk = { readonly askerId: string; readonly targetId: string };

const refused = (code: (typeof BATTERY_ERROR_CODES)[keyof typeof BATTERY_ERROR_CODES], error: string) => ({ success: false, error, code }) as const;
const askKey = (askId: string) => `battery:ask:${askId.toLowerCase()}`;
const answeredKey = (askId: string) => `battery:ask:${askId.toLowerCase()}:answered`;
const askContext = (askId: string) => `battery-ask:${askId.toLowerCase()}`;

export const batteryOf = (report: Pick<BatteryReport, 'level' | 'charging' | 'measuredAt'>): BatteryAskBattery => ({
  level: report.level,
  charging: report.charging,
  measuredAt: report.measuredAt,
});

function parseStored(raw: string | null, askId: string): StoredAsk | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(openSecret(raw, askContext(askId)));
    if (typeof value !== 'object' || value === null) return null;
    const { askerId, targetId } = value as Record<string, unknown>;
    return typeof askerId === 'string' && typeof targetId === 'string' ? { askerId, targetId } : null;
  } catch {
    return null;
  }
}

async function askerProfile(deps: BatteryAskDeps, askerId: string): Promise<BatteryAsker | null> {
  const user = await deps.prisma.user.findUnique({ where: { id: askerId }, select: { id: true, username: true, displayName: true, avatar: true } });
  return user ? { id: user.id, username: user.username, displayName: user.displayName ?? null, avatar: user.avatar ?? null } : null;
}

function emitTo<E extends ServerEventName>(deps: BatteryAskDeps, userId: string, event: E, data: ServerEventPayload<E>): void {
  try {
    const target = deps.io?.to(ROOMS.user(userId));
    if (!target) return;
    emitServerEvent(target, event, data);
  } catch {
    /* la notification suit */
  }
}

/** Le demandeur ne peut pas être exclu sans que la route le trahisse : `served` décide seul de l'envoi. */
async function askAccess(deps: BatteryAskDeps, askerId: string, targetId: string, now: Date): Promise<'served' | 'silent' | 'forbidden'> {
  const law = { feature: 'device.battery.pull', subjectId: targetId, otherIds: [askerId], subjectIs: 'target', now } as const;
  if ((await batteryAccessAmong(deps.prisma, law)).get(askerId)?.allowed === true) return 'served';
  const lawOpens = await pairAccessAmong(deps.prisma, { ...law, consentOf: () => 'granted' });
  return lawOpens.get(askerId)?.allowed === true ? 'silent' : 'forbidden';
}

export async function requestBatteryAsk(deps: BatteryAskDeps, params: { readonly askerId: string; readonly payload: unknown }): Promise<BatteryAskAck> {
  const parsed = batteryAskPayloadSchema.safeParse(params.payload);
  if (!parsed.success) return refused(BATTERY_ERROR_CODES.INVALID, 'Demande illisible');
  const askerId = params.askerId.toLowerCase();
  const targetId = parsed.data.userId.toLowerCase();
  if (targetId === askerId) return refused(BATTERY_ERROR_CODES.PULL_FORBIDDEN, 'Demande indisponible');

  const now = new Date(deps.now());
  const access = await askAccess(deps, askerId, targetId, now);
  if (access === 'forbidden') return refused(BATTERY_ERROR_CODES.PULL_FORBIDDEN, 'Demande indisponible');
  if (!(await claimBatteryPull(deps.cache, { emitterId: targetId, readerId: askerId }))) {
    return refused(BATTERY_ERROR_CODES.PULL_TOO_SOON, 'Tu viens déjà de demander');
  }

  const askId = randomBytes(16).toString('hex');
  const askedAt = now.toISOString();
  const accepted = { success: true, data: { askId, askedAt } } as const;
  if (access === 'silent') return accepted;

  const asker = await askerProfile(deps, askerId);
  if (asker === null) return accepted;
  await deps.cache.set(askKey(askId), sealSecret(JSON.stringify({ askerId, targetId } satisfies StoredAsk), askContext(askId)), BATTERY_ASK_TTL_SECONDS);
  const askerBattery = parsed.data.own ? batteryOf(parsed.data.own) : null;
  const event: BatteryAskedEventData = { askId, askedAt, asker, askerBattery };
  emitTo(deps, targetId, SERVER_EVENTS.BATTERY_ASKED, event);
  await deps.notify({ kind: 'ask', recipientId: targetId, asker, askId, askerBattery }).catch(() => undefined);
  return accepted;
}

export async function answerBatteryAsk(deps: BatteryAskDeps, params: { readonly answererId: string; readonly payload: unknown }): Promise<BatteryAskAnswerAck> {
  const parsed = batteryAskAnswerPayloadSchema.safeParse(params.payload);
  if (!parsed.success) return refused(BATTERY_ERROR_CODES.INVALID, 'Réponse illisible');
  const { askId, answer, report } = parsed.data;
  const answererId = params.answererId.toLowerCase();
  const gone = refused(BATTERY_ERROR_CODES.ASK_GONE, 'Cette demande n’existe plus');

  const stored = parseStored(await deps.cache.get(askKey(askId)), askId);
  if (stored === null || stored.targetId !== answererId) return gone;
  if (!(await deps.cache.setnx(answeredKey(askId), '1', BATTERY_ASK_TTL_SECONDS))) return gone;
  await deps.cache.del(askKey(askId));

  const answeredAt = new Date(deps.now()).toISOString();
  const battery = batteryOf(report);
  const event: BatteryAskAnsweredEventData = { askId, userId: answererId, answer, battery, answeredAt };
  emitTo(deps, stored.askerId, SERVER_EVENTS.BATTERY_ASK_ANSWERED, event);
  await deps.notify({ kind: 'answer', recipientId: stored.askerId, answererId, answer, battery }).catch(() => undefined);
  return { success: true, data: { answeredAt } };
}
