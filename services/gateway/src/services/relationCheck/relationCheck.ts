/**
 * « TU VAS BIEN ? » et « DISPO POUR UN APPEL ? » (#25268) — demander à un ami, d'un geste. Modèle :
 * « Tu es où ? » (`../locationAsk/locationAsk.ts`).
 *
 * 1. Le demandeur pose `POST /relations/:userId/check/ask` `{ kind }`. Une demande par paire et par
 *    type toutes les 10 minutes. La loi de la paire décide :
 *    - `wellbeing` : la loi du Bring (dès Ami, sans blocage, sans bouclier des mineurs, comptes
 *      utilisables) — et un sollicité qui a coupé le Bring de CE demandeur (`bringBlockedAt`) ne
 *      reçoit rien, sans que le demandeur l'apprenne ;
 *    - `call` : la loi de « Dispo pour un appel » (`presence.callAvailability`, dès Ami). Le geste de
 *      demander vaut consentement : on ne lit aucune disponibilité, on la demande.
 * 2. Le sollicité reçoit une notification à boutons (`wellbeing_ask`, `call_ask`).
 * 3. Sa réponse (`POST /relations/checks/:askId/answer`) est consommée UNE fois par un `setnx` et
 *    rendue au demandeur par une notification (`wellbeing_answered`, `call_ask_answered`), la loi
 *    RELUE : une relation qui a baissé, un blocage, une coupure posée entre-temps ne livrent rien.
 *
 * Arrêter un Bring qu'on reçoit répond aussi « Je vais bien » à celui qui l'a sonné
 * ({@link announceFineAfterBringStop}, appelé par `bringService.settle`).
 *
 * Un demandeur refusé en silence reçoit le même accusé, au même instant, qu'une demande servie : le
 * travail de livraison est lancé APRÈS l'accusé (`defer`). La route n'est pas un oracle.
 */
import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  RELATION_CHECK_ERROR_CODES,
  RELATION_CHECK_TTL_SECONDS,
  RELATION_CHECK_WINDOW_MINUTES,
  isRelationCheckAnswerOf,
  relationCheckAnswerBodySchema,
  relationCheckAskBodySchema,
  relationCheckAskIdSchema,
  type RelationCheckAnswer,
  type RelationCheckAnswerAck,
  type RelationCheckAnswerVia,
  type RelationCheckAskAck,
  type RelationCheckErrorCode,
  type RelationCheckKind,
} from '@meeshy/shared/types/relation-check';
import { resolveReceptionPreference } from '@meeshy/shared/utils/relation-emitter-consent';
import type { RelationFeature } from '@meeshy/shared/utils/relation-levels';
import type { BringStopReply } from '@meeshy/shared/types/bring';
import type { CacheStore } from '../CacheStore';
import { openSecret, sealSecret } from '../../utils/secret-at-rest';
import { callAvailabilityAllowedAmong, type CallAvailabilityDb } from '../callAvailability/callAvailabilityAccess';
import { pairAccessAmong, type PairAccessDb } from '../relations/pairAccess';
import { bloodBundleAcceptedOf } from '../relations/relationConsent';

export type RelationCheckDb = PairAccessDb & CallAvailabilityDb & Pick<PrismaClient, 'relationFeatureSetting'>;

/** Ce que les notifications disent ; la composition (langue, titre) vit dans `relationCheckPush.ts`. */
export type RelationCheckNotice =
  | { readonly kind: 'ask'; readonly check: RelationCheckKind; readonly recipientId: string; readonly askerId: string; readonly askId: string }
  | {
      readonly kind: 'answer';
      readonly check: RelationCheckKind;
      readonly recipientId: string;
      readonly answererId: string;
      readonly answer: RelationCheckAnswer;
      readonly via: RelationCheckAnswerVia;
      /** Le destinataire du Bring l'a RÉPONDU en arrêtant (#26024), au lieu d'arrêter seulement. */
      readonly bringReply?: BringStopReply;
    };

export type RelationCheckDeps = {
  readonly prisma: RelationCheckDb;
  /** La demande scellée, la fenêtre de la paire et la marque « répondue » (CacheStore partagé). */
  readonly cache: Pick<CacheStore, 'get' | 'set' | 'del' | 'setnx'>;
  readonly now: () => number;
  /** Notification + push ; un échec est rapporté, il n'annule ni la demande ni la réponse. */
  readonly notify: (notice: RelationCheckNotice) => Promise<void>;
  readonly report: (error: unknown) => void;
  /** Le travail d'une demande SERVIE, lancé APRÈS l'accusé. En production : détaché, `.catch` posé. */
  readonly defer: (work: () => Promise<void>) => void;
};

export type RelationCheckOutcome<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: string; readonly code: RelationCheckErrorCode };

type Reach = 'flows' | 'silent' | 'closed';
type StoredAsk = { readonly askerId: string; readonly targetId: string; readonly kind: RelationCheckKind };

const FEATURE: Record<RelationCheckKind, RelationFeature> = { wellbeing: 'bring', call: 'presence.callAvailability' };

const refused = (code: RelationCheckErrorCode, error: string) => ({ success: false, error, code }) as const;
const FORBIDDEN = refused(RELATION_CHECK_ERROR_CODES.FORBIDDEN, 'Demande indisponible');
const GONE = refused(RELATION_CHECK_ERROR_CODES.GONE, 'Cette demande n’existe plus');
const askKey = (askId: string) => `relation-check:ask:${askId.toLowerCase()}`;
const answeredKey = (askId: string) => `relation-check:ask:${askId.toLowerCase()}:answered`;
const askContext = (askId: string) => `relation-check:${askId.toLowerCase()}`;
/** La fenêtre d'une paire orientée et d'un type : demander l'un ne ferme pas l'autre. */
export const relationCheckWindowKey = (targetId: string, askerId: string, kind: RelationCheckKind): string =>
  `relation-check:window:{${targetId.toLowerCase()}}:${askerId.toLowerCase()}:${kind}`;

function parseStored(raw: string | null, askId: string): StoredAsk | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(openSecret(raw, askContext(askId)));
    if (typeof value !== 'object' || value === null) return null;
    const { askerId, targetId, kind } = value as Record<string, unknown>;
    if (typeof askerId !== 'string' || typeof targetId !== 'string') return null;
    return kind === 'wellbeing' || kind === 'call' ? { askerId, targetId, kind } : null;
  } catch {
    return null;
  }
}

/**
 * La loi de la paire orientée (le demandeur VOIT, le sollicité est la CIBLE), relue à la demande et à
 * la réponse. `silent` : la loi ouvre, mais le sollicité a fermé CE canal à CE demandeur —
 * - `wellbeing` : il a coupé son Bring (`bringBlockedAt`), sauf entre Sangs qui ont accepté le palier,
 *   exactement comme le Bring lui-même (`resolveReceptionPreference`) ;
 * - `call` : il a exclu ce demandeur de « Dispo pour un appel » ou il est en mode fantôme
 *   (`callAvailabilityAllowedAmong`, la loi qui sert le statut) — on ne demande pas ce qu'on ne verrait pas.
 */
export async function relationCheckReachOf(
  prisma: RelationCheckDb,
  params: { readonly kind: RelationCheckKind; readonly askerId: string; readonly targetId: string; readonly now: Date },
): Promise<Reach> {
  const { kind, askerId, targetId, now } = params;
  const [law, setting, callShared] = await Promise.all([
    pairAccessAmong(prisma, { feature: FEATURE[kind], subjectId: askerId, otherIds: [targetId], subjectIs: 'viewer', now, consentOf: () => 'granted' }),
    kind === 'wellbeing'
      ? prisma.relationFeatureSetting.findUnique({
          where: { ownerId_otherId: { ownerId: targetId, otherId: askerId } },
          select: { bringBlockedAt: true, bloodBundleAcceptedAt: true, bloodBundleVersion: true },
        })
      : Promise.resolve(null),
    kind === 'call' ? callAvailabilityAllowedAmong(prisma, { subjectId: targetId, otherIds: [askerId], subjectIs: 'target', now }) : Promise.resolve(null),
  ]);
  const access = law.get(targetId);
  if (access?.allowed !== true) return 'closed';
  if (callShared !== null) return callShared.has(askerId) ? 'flows' : 'silent';
  const reception = resolveReceptionPreference({
    feature: 'bring',
    cut: Boolean(setting?.bringBlockedAt),
    effectiveLevel: access.effectiveLevel,
    bloodBundleAccepted: bloodBundleAcceptedOf(setting),
  });
  return reception === 'granted' ? 'flows' : 'silent';
}

export async function requestRelationCheck(
  deps: RelationCheckDeps,
  params: { readonly askerId: string; readonly targetId: string; readonly body: unknown },
): Promise<RelationCheckOutcome<RelationCheckAskAck>> {
  const parsed = relationCheckAskBodySchema.safeParse(params.body);
  if (!parsed.success) return refused(RELATION_CHECK_ERROR_CODES.INVALID, 'Demande illisible');
  const { kind } = parsed.data;
  const askerId = params.askerId.toLowerCase();
  const targetId = params.targetId.toLowerCase();
  if (targetId === askerId) return FORBIDDEN;

  const now = new Date(deps.now());
  const reach = await relationCheckReachOf(deps.prisma, { kind, askerId, targetId, now });
  if (reach === 'closed') return FORBIDDEN;
  if (!(await deps.cache.setnx(relationCheckWindowKey(targetId, askerId, kind), '1', RELATION_CHECK_WINDOW_MINUTES * 60))) {
    return refused(RELATION_CHECK_ERROR_CODES.TOO_SOON, 'Tu viens déjà de demander');
  }

  const askId = randomBytes(16).toString('hex');
  const askedAt = now.toISOString();
  if (reach === 'flows') deps.defer(() => deliverAsk(deps, { askerId, targetId, kind, askId }));
  return { success: true, data: { askId, kind, askedAt } };
}

async function deliverAsk(deps: RelationCheckDeps, ask: StoredAsk & { readonly askId: string }): Promise<void> {
  const stored = sealSecret(JSON.stringify({ askerId: ask.askerId, targetId: ask.targetId, kind: ask.kind } satisfies StoredAsk), askContext(ask.askId));
  await deps.cache.set(askKey(ask.askId), stored, RELATION_CHECK_TTL_SECONDS);
  await deps
    .notify({ kind: 'ask', check: ask.kind, recipientId: ask.targetId, askerId: ask.askerId, askId: ask.askId })
    .catch((error: unknown) => deps.report(error));
}

export async function answerRelationCheck(
  deps: RelationCheckDeps,
  params: { readonly answererId: string; readonly askId: string; readonly body: unknown },
): Promise<RelationCheckOutcome<RelationCheckAnswerAck>> {
  const parsed = relationCheckAnswerBodySchema.safeParse(params.body);
  if (!parsed.success || !relationCheckAskIdSchema.safeParse(params.askId).success) {
    return refused(RELATION_CHECK_ERROR_CODES.INVALID, 'Réponse illisible');
  }
  const { askId } = params;
  const answererId = params.answererId.toLowerCase();
  const stored = parseStored(await deps.cache.get(askKey(askId)), askId);
  if (stored === null || stored.targetId !== answererId) return GONE;
  const { answer } = parsed.data;
  if (!isRelationCheckAnswerOf(stored.kind, answer)) return refused(RELATION_CHECK_ERROR_CODES.INVALID, 'Réponse illisible');

  const now = new Date(deps.now());
  const reach = await relationCheckReachOf(deps.prisma, { kind: stored.kind, askerId: stored.askerId, targetId: answererId, now });
  if (!(await deps.cache.setnx(answeredKey(askId), '1', RELATION_CHECK_TTL_SECONDS))) return GONE;
  await deps.cache.del(askKey(askId));

  const answered = { success: true, data: { kind: stored.kind, answer, answeredAt: now.toISOString() } } as const;
  if (reach !== 'flows') return answered;
  await deps
    .notify({ kind: 'answer', check: stored.kind, recipientId: stored.askerId, answererId, answer, via: 'ask' })
    .catch((error: unknown) => deps.report(error));
  return answered;
}

/**
 * Le destinataire d'un Bring qui a sonné vient de l'arrêter : c'est un « Je vais bien » pour celui qui
 * l'a sonné. Rien de plus que ce que l'arrêt lui apprend déjà (`bring:stopped`, raison `recipient`) —
 * le Bring l'avait JOINT, la loi du Bring était ouverte au moment de sonner.
 */
export async function announceFineAfterBringStop(
  deps: Pick<RelationCheckDeps, 'notify' | 'report'>,
  stop: { readonly fromUserId: string; readonly toUserId: string; readonly reply?: BringStopReply },
): Promise<void> {
  await deps
    .notify({
      kind: 'answer', check: 'wellbeing', recipientId: stop.fromUserId, answererId: stop.toUserId, answer: 'fine', via: 'bring',
      ...(stop.reply ? { bringReply: stop.reply } : {}),
    })
    .catch((error: unknown) => deps.report(error));
}
