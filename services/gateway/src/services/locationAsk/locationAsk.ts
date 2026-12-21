/**
 * « TU ES OÙ ? » (#23174) — demander sa position à un ami, en lui envoyant la sienne. Modèle :
 * « Tu as la charge ? » (`../battery/batteryAsk.ts`).
 *
 * 1. Le demandeur (dès Ami, `locationFlow.ts`) envoie `location:ask` avec, s'il le veut, SA
 *    position exacte (`own`). Une demande par paire toutes les 30 minutes.
 * 2. Le sollicité reçoit `location:asked` sur ses sockets ET une notification à deux actions
 *    (`location_ask`, « Oui » / « Non »). La position jointe devient la dernière position connue
 *    du demandeur chez lui (réciprocité), si elle peut lui parvenir.
 * 3. Seul un « Oui » explicite (`location:ask-answer`, ou `POST /relations/location/asks/:askId/answer`)
 *    envoie la position du sollicité, UNE fois : la demande est consommée par un `setnx`, une seconde
 *    réponse rend `LOCATION_ASK_GONE`. « Non », fermer ou laisser expirer n'envoient rien.
 *
 * Un demandeur que le sollicité a EXCLU (ou un sollicité en fantôme) reçoit le même accusé qu'une
 * demande servie, mais rien ne part : la route n'est pas un oracle sur un choix privé. Et la loi est
 * relue à la réponse : une relation qui a baissé, un blocage, un fantôme posé entre-temps ne livrent rien.
 */
import { randomBytes } from 'node:crypto';
import {
  LOCATION_ASK_GONE,
  LOCATION_ASK_TTL_SECONDS,
  LOCATION_ASK_WINDOW_MINUTES,
  locationAskAnswerPayloadSchema,
  locationAskPayloadSchema,
  type LocationAskAck,
  type LocationAskAnswer,
  type LocationAskAnswerAck,
  type LocationAskAnsweredEventData,
  type LocationAskedEventData,
  type LocationAskErrorCode,
  type LocationAsker,
  type LocationAskPosition,
  type LocationAskServedPosition,
} from '@meeshy/shared/types/location-ask';
import { SHARED_LOCATION_ERROR_CODES } from '@meeshy/shared/types/shared-location-constants';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { AVATAR_RING_COLUMN, authorProfileDecor } from '../appearance/authorProfileDecor';
import type { CacheStore } from '../CacheStore';
import { emitServerEvent, type ServerEmitIO, type ServerEventName, type ServerEventPayload } from '../../socketio/serverEmit';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { locationFlowOf, type LocationFlowDb } from './locationFlow';
import { knownPositionOf, rememberKnownPosition, type LocationKnownKv } from './locationKnownStore';
import { noteSharedLocationHeld } from '../sharedLocation/sharedLocationForget';
import type { SharedLocationKv } from '../sharedLocation/sharedLocationKv';

/** Ce que les deux notifications disent ; la composition (langue, titre) vit dans `locationAskPush.ts`. Jamais une coordonnée. */
export type LocationAskNotice =
  | { readonly kind: 'ask'; readonly recipientId: string; readonly asker: LocationAsker; readonly askId: string }
  | { readonly kind: 'answer'; readonly recipientId: string; readonly answererId: string; readonly answer: LocationAskAnswer };

export type LocationAskDeps = {
  readonly prisma: LocationFlowDb;
  /** La demande scellée et la fenêtre de la paire (CacheStore partagé). */
  readonly cache: Pick<CacheStore, 'get' | 'set' | 'del' | 'setnx'>;
  /** La dernière position connue (Redis strict). */
  readonly known: LocationKnownKv;
  /** Les détenteurs d'une trace (#24988) : une position remise par « Tu es où ? » s'oublie comme une position partagée. */
  readonly held: Pick<SharedLocationKv, 'hold'>;
  readonly io: ServerEmitIO | undefined;
  readonly now: () => number;
  /** Notification + push ; un échec n'annule ni la demande ni la réponse (le socket est déjà parti). */
  readonly notify: (notice: LocationAskNotice) => Promise<void>;
  /** Un geste secondaire raté (garder la position jointe) est rapporté, jamais levé. */
  readonly report: (error: unknown) => void;
  /**
   * Le travail d'une demande SERVIE, lancé APRÈS l'accusé : un demandeur exclu et un demandeur servi
   * reçoivent le même accusé au même instant — ni le temps de réponse ni une panne de la livraison ne
   * disent qu'on l'a exclu. En production : détaché, `.catch` posé.
   */
  readonly defer: (work: () => Promise<void>) => void;
};

/** Une position plus vieille qu'un jour n'est pas « où je suis » : refusée avant toute décision. */
export const LOCATION_ASK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const tooOld = (position: { readonly measuredAt: string } | undefined, now: Date): boolean =>
  position !== undefined && Date.parse(position.measuredAt) < now.getTime() - LOCATION_ASK_MAX_AGE_MS;

type StoredAsk = { readonly askerId: string; readonly targetId: string };

const refused = (code: LocationAskErrorCode, error: string) => ({ success: false, error, code }) as const;
const FORBIDDEN = refused(SHARED_LOCATION_ERROR_CODES.REQUEST_FORBIDDEN, 'Demande indisponible');
const askKey = (askId: string) => `location:ask:${askId.toLowerCase()}`;
const answeredKey = (askId: string) => `location:ask:${askId.toLowerCase()}:answered`;
const askContext = (askId: string) => `location-ask:${askId.toLowerCase()}`;
/** La fenêtre d'une paire orientée (le sollicité, le demandeur) : distincte de celle de « prolonger » (#19204). */
export const locationAskWindowKey = (targetId: string, askerId: string): string =>
  `location-ask:window:{${targetId.toLowerCase()}}:${askerId.toLowerCase()}`;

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

async function askerProfile(deps: LocationAskDeps, askerId: string): Promise<LocationAsker | null> {
  const user = await deps.prisma.user.findUnique({ where: { id: askerId }, select: { id: true, username: true, displayName: true, avatar: true, ...AVATAR_RING_COLUMN } });
  return user
    ? { id: user.id, username: user.username, displayName: user.displayName ?? null, avatar: user.avatar ?? null, ...authorProfileDecor(user) }
    : null;
}

function emitTo<E extends ServerEventName>(deps: LocationAskDeps, userId: string, event: E, data: ServerEventPayload<E>): void {
  try {
    const target = deps.io?.to(ROOMS.user(userId));
    if (!target) return;
    emitServerEvent(target, event, data);
  } catch {
    /* la notification suit */
  }
}

/** Garde la position comme dernière position connue (un échec est rapporté : le geste a déjà eu lieu) et rend sa forme servie. */
async function keep(
  deps: LocationAskDeps,
  pair: { readonly readerId: string; readonly emitterId: string },
  position: Parameters<typeof knownPositionOf>[0],
  receivedAt: Date,
): Promise<LocationAskServedPosition> {
  const stored = knownPositionOf(position, receivedAt);
  try {
    await rememberKnownPosition(deps.known, { ...pair, position: stored });
  } catch (error) {
    deps.report(error);
  }
  await noteSharedLocationHeld(deps.held, pair.emitterId, [{ readerId: pair.readerId, servedAt: stored.at }], receivedAt.getTime()).catch((error: unknown) => deps.report(error));
  return { latitude: stored.latitude, longitude: stored.longitude, ...(stored.accuracy === undefined ? {} : { accuracy: stored.accuracy }), measuredAt: stored.at };
}

export async function requestLocationAsk(deps: LocationAskDeps, params: { readonly askerId: string; readonly payload: unknown }): Promise<LocationAskAck> {
  const parsed = locationAskPayloadSchema.safeParse(params.payload);
  if (!parsed.success) return refused(SHARED_LOCATION_ERROR_CODES.INVALID, 'Demande illisible');
  const askerId = params.askerId.toLowerCase();
  const targetId = parsed.data.userId.toLowerCase();
  if (targetId === askerId) return FORBIDDEN;

  const now = new Date(deps.now());
  if (tooOld(parsed.data.own, now)) return refused(SHARED_LOCATION_ERROR_CODES.INVALID, 'Position trop ancienne');
  const reach = await locationFlowOf(deps.prisma, { emitterId: targetId, readerId: askerId, now });
  if (reach === 'closed') return FORBIDDEN;
  const windowKey = locationAskWindowKey(targetId, askerId);
  if (!(await deps.cache.setnx(windowKey, '1', LOCATION_ASK_WINDOW_MINUTES * 60))) {
    return refused(SHARED_LOCATION_ERROR_CODES.REQUEST_TOO_SOON, 'Tu viens déjà de demander');
  }

  const askId = randomBytes(16).toString('hex');
  const askedAt = now.toISOString();
  if (reach === 'flows') {
    const serve = { askerId, targetId, askId, askedAt, now, own: parsed.data.own };
    deps.defer(() => deliverAsk(deps, serve));
  }
  return { success: true, data: { askId, askedAt } };
}

async function deliverAsk(
  deps: LocationAskDeps,
  ask: { readonly askerId: string; readonly targetId: string; readonly askId: string; readonly askedAt: string; readonly now: Date; readonly own: LocationAskPosition | undefined },
): Promise<void> {
  const asker = await askerProfile(deps, ask.askerId);
  if (asker === null) return;
  const stored = sealSecret(JSON.stringify({ askerId: ask.askerId, targetId: ask.targetId } satisfies StoredAsk), askContext(ask.askId));
  await deps.cache.set(askKey(ask.askId), stored, LOCATION_ASK_TTL_SECONDS);
  const ownMayReach = ask.own !== undefined && (await locationFlowOf(deps.prisma, { emitterId: ask.askerId, readerId: ask.targetId, now: ask.now })) === 'flows';
  const askerPosition = ask.own !== undefined && ownMayReach ? await keep(deps, { readerId: ask.targetId, emitterId: ask.askerId }, ask.own, ask.now) : null;
  const event: LocationAskedEventData = { askId: ask.askId, askedAt: ask.askedAt, asker, askerPosition };
  emitTo(deps, ask.targetId, SERVER_EVENTS.LOCATION_ASKED, event);
  await deps.notify({ kind: 'ask', recipientId: ask.targetId, asker, askId: ask.askId }).catch((error: unknown) => deps.report(error));
}

export async function answerLocationAsk(deps: LocationAskDeps, params: { readonly answererId: string; readonly payload: unknown }): Promise<LocationAskAnswerAck> {
  const parsed = locationAskAnswerPayloadSchema.safeParse(params.payload);
  if (!parsed.success) return refused(SHARED_LOCATION_ERROR_CODES.INVALID, 'Réponse illisible');
  const { askId } = parsed.data;
  const answererId = params.answererId.toLowerCase();
  const gone = refused(LOCATION_ASK_GONE, 'Cette demande n’existe plus');
  const now = new Date(deps.now());
  if (parsed.data.answer === 'yes' && tooOld(parsed.data.position, now)) return refused(SHARED_LOCATION_ERROR_CODES.INVALID, 'Position trop ancienne');

  const stored = parseStored(await deps.cache.get(askKey(askId)), askId);
  if (stored === null || stored.targetId !== answererId) return gone;
  if (!(await deps.cache.setnx(answeredKey(askId), '1', LOCATION_ASK_TTL_SECONDS))) return gone;
  await deps.cache.del(askKey(askId));

  const answeredAt = now.toISOString();
  const answered = { success: true, data: { answeredAt } } as const;
  const reach = await locationFlowOf(deps.prisma, { emitterId: answererId, readerId: stored.askerId, now });
  if (reach === 'closed') return answered;

  if (parsed.data.answer === 'no') {
    const event: LocationAskAnsweredEventData = { askId, userId: answererId, answer: 'no', position: null, answeredAt };
    emitTo(deps, stored.askerId, SERVER_EVENTS.LOCATION_ASK_ANSWERED, event);
    await deps.notify({ kind: 'answer', recipientId: stored.askerId, answererId, answer: 'no' }).catch(() => undefined);
    return answered;
  }
  if (reach === 'excluded') return answered;

  const position = await keep(deps, { readerId: stored.askerId, emitterId: answererId }, parsed.data.position, now);
  const event: LocationAskAnsweredEventData = { askId, userId: answererId, answer: 'yes', position, answeredAt };
  emitTo(deps, stored.askerId, SERVER_EVENTS.LOCATION_ASK_ANSWERED, event);
  await deps.notify({ kind: 'answer', recipientId: stored.askerId, answererId, answer: 'yes' }).catch(() => undefined);
  return answered;
}
