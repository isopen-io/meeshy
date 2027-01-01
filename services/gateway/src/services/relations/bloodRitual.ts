/**
 * LE RITUEL DU SANG (#13933) : le seul chemin vers le niveau Sang. Un jeton
 * SYNCHRONISÉ, une fenêtre COURTE, une DOUBLE confirmation, un consentement feature
 * par feature — le même pour tous les âges (décision porteur 2026-10-31).
 *
 * ## Les trois temps (`POST /relations/:userId/ritual { phase }`)
 *
 * - `start` ouvre — ou REJOINT — le rituel de la paire : un jeton unique, une vie de
 *   60 s. Il exige une demande de Sang EN ATTENTE entre les deux, un lien Proche,
 *   douze semaines actives depuis l'entrée en Proche (la même loi que l'envoi), et
 *   aucun blocage. Pour son émetteur, une demande REFUSÉE ouvre le même rituel, muet
 *   (le refus ne se lit pas) ;
 * - `hold` dit « je tiens l'écran » ; il se REJOUE, et ne vaut que 15 s ;
 * - `confirm` exige que les DEUX tiennent l'écran (ou que l'autre ait déjà confirmé),
 *   un jeton exact et l'accord explicite des quatre partages. Quand les deux ont
 *   confirmé, la demande est acceptée, les deux accords valent Sang, les
 *   consentements sont écrits.
 *
 * ## Lâcher
 *
 * Un `hold` qui a vieilli au-delà de sa fenêtre quand l'autre confirme : le rituel est
 * ABANDONNÉ, rien n'est enregistré, et l'autre en est prévenu (`stage: 'lapsed'`).
 * Le retour est calme : aucun état n'a changé.
 *
 * ## État
 *
 * Dans le `CacheStore` (Redis), sous un verrou court : deux confirmations simultanées
 * ne se perdent pas. La vie du jeton est portée par le TTL ET par la date stockée.
 */
import { randomBytes } from 'crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { relationPairKey } from '@meeshy/shared/types/relation';
import {
  RELATION_RITUAL_CONSENT_KEYS,
  type RelationRitualConsentKey,
  type RelationRitualBundleConsent,
  type RelationRitualConfirmation,
  type RelationRitualConsents,
  type RelationRitualPhase,
} from '@meeshy/shared/types/socketio-events';
import { isCurrentBloodBundle } from '@meeshy/shared/utils/blood-bundle';
import type { CacheStore } from '../CacheStore';
import {
  emitRelationLevelRaised,
  emitRitualCompleted,
  emitRitualProgress,
  emitRitualStarted,
  type RelationIo,
} from '../../socketio/relationEvents';
import { isBlockedBetween } from '../../utils/blocking';
import { judgeRelationRequest } from './relationRequestGate';
import { recordLevel } from './userRelationWriter';
import { forgetBloodBundleBetween, withdrawRitualSharesBetween } from './ritualShareWithdrawal';
import { niveauEffectif } from '../friendship';
import { bloodProximityRetractorOf } from '../bloodLocation/bloodProximityRetraction';
import { minorProtectedBetween } from '@meeshy/shared/utils/age';

export const RITUAL_TTL_MS = 60_000;
export const RITUAL_HOLD_VALID_MS = 15_000;

const LOCK_TTL_SECONDS = 5;
const LOCK_ATTEMPTS = 5;
const LOCK_PAUSE_MS = 40;

export type RitualCode =
  | 'RELATION_RITUAL_NO_REQUEST'
  | 'RELATION_RITUAL_INVALID'
  | 'RELATION_RITUAL_NOT_SYNCHRONISED'
  | 'RELATION_RITUAL_LAPSED'
  | 'RELATION_CONSENT_REQUIRED'
  | 'RELATION_BLOOD_BUNDLE_OUTDATED'
  | 'RELATION_PHASE_SKIP'
  | 'RELATION_NOT_ELIGIBLE'
  | 'RELATION_RITUAL_BUSY'
  | 'RELATION_RITUAL_SETTINGS_CHANGED';

export type RitualOutcome =
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly status: 400 | 409; readonly code: RitualCode; readonly message: string };

export type RitualDb = Pick<
  PrismaClient,
  'friendRequest' | 'userRelation' | 'pairInteractionDay' | 'relationFeatureSetting' | 'user' | 'notification'
>;

export type RitualDeps = {
  readonly prisma: RitualDb;
  readonly cache: CacheStore;
  readonly io: RelationIo | undefined;
  readonly now: () => Date;
  readonly forgetFriends: (ids: ReadonlyArray<string>) => Promise<void>;
  /** La notification « X vous a envoyé une demande » du RECEVEUR, soldée quand le Sang est scellé. */
  readonly settleRequestNotification: (receiverId: string, requestId: string) => Promise<void>;
  /** Ce qui suit le Sang scellé (consentements, notification) ne défait pas le Sang : un échec s'y journalise. */
  readonly reportAfterSeal: (error: unknown) => void;
};

/**
 * #14586 — l'instantané des réglages du confirmant, pris à SA confirmation : `updatedAt`,
 * les quatre partages et leurs dates de retrait. `null` = pas de ligne à ce moment-là.
 * Les dates sont en ISO : l'état vit en JSON dans le cache.
 */
type SettingsSnapshot = {
  readonly updatedAt: string | null;
  readonly listeningTitleShared: boolean;
  readonly locationShared: boolean;
  readonly locationHistoryShared: boolean;
  readonly proximityShared: boolean;
  readonly listeningTitleWithdrawnAt: string | null;
  readonly locationWithdrawnAt: string | null;
  readonly locationHistoryWithdrawnAt: string | null;
  readonly proximityWithdrawnAt: string | null;
};

type RitualState = {
  readonly token: string;
  readonly requestId: string;
  readonly expiresAt: number;
  readonly holds: Readonly<Record<string, number>>;
  readonly confirms: Readonly<Record<string, RelationRitualConfirmation>>;
  /** Un instantané par confirmant, recapturé à chaque confirmation : le scellement les compare à la relecture. */
  readonly settingsSnapshots?: Readonly<Record<string, SettingsSnapshot | null>>;
  /** Ouvert sur une demande refusée, pour son seul émetteur : rien n'en part vers l'autre. */
  readonly muted?: boolean;
};

const refuse = (status: 400 | 409, code: RitualCode, message: string): RitualOutcome => ({ ok: false, status, code, message });

const NO_REQUEST = refuse(409, 'RELATION_RITUAL_NO_REQUEST', 'Aucune demande de Sang en attente entre vous');
const INVALID = refuse(409, 'RELATION_RITUAL_INVALID', 'Ce rituel n\'est plus ouvert');
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const stateKey = (a: string, b: string): string => {
  const pair = relationPairKey(a, b);
  return `relation:ritual:${pair.userLowId}:${pair.userHighId}`;
};

async function readState(cache: CacheStore, key: string, now: number): Promise<RitualState | null> {
  const raw = await cache.get(key);
  if (!raw) return null;
  try {
    const state = JSON.parse(raw) as RitualState;
    return state.expiresAt > now ? state : null;
  } catch {
    return null;
  }
}

async function writeState(cache: CacheStore, key: string, state: RitualState, now: number): Promise<void> {
  await cache.set(key, JSON.stringify(state), Math.max(1, Math.ceil((state.expiresAt - now) / 1000)));
}

async function withLock<T>(cache: CacheStore, key: string, work: () => Promise<T>): Promise<T | null> {
  const lock = `${key}:lock`;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
    if (await cache.setnx(lock, '1', LOCK_TTL_SECONDS)) {
      try {
        return await work();
      } finally {
        await cache.del(lock);
      }
    }
    await sleep(LOCK_PAUSE_MS);
  }
  return null;
}

const isConsents = (value: unknown): value is RelationRitualConsents =>
  typeof value === 'object' && value !== null &&
  RELATION_RITUAL_CONSENT_KEYS.every((key) => typeof (value as Record<string, unknown>)[key] === 'boolean');

const isBundleConsent = (value: unknown): value is RelationRitualBundleConsent =>
  typeof value === 'object' && value !== null && (value as Record<string, unknown>).acceptsBloodBundle === true && typeof (value as Record<string, unknown>).version === 'string';

const namesBundle = (value: unknown): boolean => typeof value === 'object' && value !== null && 'acceptsBloodBundle' in value;

const BLOOD_REQUEST_SELECT = { id: true, senderId: true, receiverId: true, status: true } as const;

/**
 * La demande de Sang EN ATTENTE entre les deux, dans un sens ou dans l'autre — et,
 * pour son ÉMETTEUR seulement, la demande qu'on lui a REFUSÉE : il la lit « en
 * attente » (RG-07), le rituel doit donc s'ouvrir pour lui comme si elle l'était
 * (audit #13933). Ce rituel-là est MUET (`muted`) : l'autre n'en reçoit rien, et le
 * jeton expire sans jamais aboutir, l'écriture conditionnelle exigeant `pending`.
 */
async function bloodRequestFor(prisma: RitualDb, actorId: string, otherId: string) {
  const pending = await prisma.friendRequest.findFirst({
    where: {
      status: 'pending',
      targetLevel: 'BLOOD',
      OR: [{ senderId: actorId, receiverId: otherId }, { senderId: otherId, receiverId: actorId }],
    },
    select: BLOOD_REQUEST_SELECT,
  });
  if (pending) return pending;
  return prisma.friendRequest.findFirst({
    where: { status: 'rejected', targetLevel: 'BLOOD', senderId: actorId, receiverId: otherId },
    select: BLOOD_REQUEST_SELECT,
  });
}

type Preconditions =
  | { readonly ok: true; readonly request: { id: string; senderId: string; receiverId: string; status: string } }
  | { readonly ok: false; readonly outcome: RitualOutcome };

/** Ce qui doit tenir à l'ouverture ET à l'achèvement : demande, absence de blocage, cran, série. */
async function checkPreconditions(deps: RitualDeps, actorId: string, otherId: string): Promise<Preconditions> {
  if (await isBlockedBetween(deps.prisma, actorId, otherId)) return { ok: false, outcome: NO_REQUEST };
  const request = await bloodRequestFor(deps.prisma, actorId, otherId);
  if (!request) return { ok: false, outcome: NO_REQUEST };

  const judgement = await judgeRelationRequest(deps.prisma, {
    requesterId: request.senderId, otherId: request.receiverId, targetLevel: 'BLOOD', now: deps.now(), ignoreCooldown: true,
  });
  if (judgement.allowed === false) {
    return { ok: false, outcome: refuse(409, judgement.code === 'RELATION_COOLDOWN' ? 'RELATION_NOT_ELIGIBLE' : judgement.code, 'Le rituel ne peut pas s\'ouvrir') };
  }
  return { ok: true, request };
}

async function start(deps: RitualDeps, actorId: string, otherId: string): Promise<RitualOutcome> {
  const checked = await checkPreconditions(deps, actorId, otherId);
  if (checked.ok === false) return checked.outcome;

  const now = deps.now().getTime();
  const key = stateKey(actorId, otherId);
  const state = await withLock(deps.cache, key, async () => {
    const existing = await readState(deps.cache, key, now);
    if (existing && existing.requestId === checked.request.id) return existing;
    const created: RitualState = {
      token: randomBytes(18).toString('base64url'),
      requestId: checked.request.id,
      expiresAt: now + RITUAL_TTL_MS,
      holds: {},
      confirms: {},
      ...(checked.request.status === 'rejected' ? { muted: true } : {}),
    };
    await writeState(deps.cache, key, created, now);
    return created;
  });
  if (!state) return refuse(409, 'RELATION_RITUAL_BUSY', 'Le rituel est en cours de mise à jour, réessayez');

  const expiresAt = new Date(state.expiresAt).toISOString();
  if (!state.muted) {
    emitRitualStarted(deps.io, {
      toUserId: otherId, fromUserId: actorId, token: state.token, requestId: state.requestId, expiresAt, holdWindowMs: RITUAL_HOLD_VALID_MS,
    });
  }
  return { ok: true, data: { token: state.token, requestId: state.requestId, expiresAt, holdWindowMs: RITUAL_HOLD_VALID_MS } };
}

type Transition =
  | { readonly kind: 'refuse'; readonly outcome: RitualOutcome; readonly drop?: boolean }
  | { readonly kind: 'save'; readonly state: RitualState; readonly data: Record<string, unknown>; readonly stage: 'held' | 'confirmed' }
  | { readonly kind: 'complete'; readonly state: RitualState };

const holdIsFresh = (state: RitualState, userId: string, now: number): boolean =>
  state.holds[userId] !== undefined && now - state.holds[userId] <= RITUAL_HOLD_VALID_MS;

/** L'accord reçu, ou le refus motivé : version périmée (409), ou ni l'accord au palier ni les quatre réponses (400). */
function confirmationOf(consents: unknown): RelationRitualConfirmation | Transition {
  if (isBundleConsent(consents)) {
    return isCurrentBloodBundle(consents.version)
      ? consents
      : { kind: 'refuse', outcome: refuse(409, 'RELATION_BLOOD_BUNDLE_OUTDATED', 'La liste de ce que le Sang ouvre a changé : relis-la') };
  }
  if (!namesBundle(consents) && isConsents(consents)) return consents;
  return { kind: 'refuse', outcome: refuse(400, 'RELATION_CONSENT_REQUIRED', 'Le Sang demande ton accord explicite') };
}

const isTransition = (value: RelationRitualConfirmation | Transition): value is Transition => 'kind' in value;

function confirmTransition(state: RitualState, actorId: string, otherId: string, consents: unknown, now: number): Transition {
  const confirmation = confirmationOf(consents);
  if (isTransition(confirmation)) return confirmation;
  const otherConfirmed = state.confirms[otherId] !== undefined;
  const neverHeld = state.holds[actorId] === undefined || (!otherConfirmed && state.holds[otherId] === undefined);
  if (neverHeld) {
    return { kind: 'refuse', outcome: refuse(409, 'RELATION_RITUAL_NOT_SYNCHRONISED', 'Les deux doivent tenir l\'écran') };
  }
  if (!holdIsFresh(state, actorId, now) || (!otherConfirmed && !holdIsFresh(state, otherId, now))) {
    return { kind: 'refuse', drop: true, outcome: refuse(409, 'RELATION_RITUAL_LAPSED', 'L\'autre a lâché, rien n\'est enregistré') };
  }
  const next: RitualState = { ...state, confirms: { ...state.confirms, [actorId]: confirmation } };
  return otherConfirmed ? { kind: 'complete', state: next } : { kind: 'save', state: next, data: { completed: false }, stage: 'confirmed' };
}

function nextTransition(
  state: RitualState,
  phase: 'hold' | 'confirm',
  actorId: string,
  otherId: string,
  consents: unknown,
  now: number,
): Transition {
  if (phase === 'hold') {
    return {
      kind: 'save',
      state: { ...state, holds: { ...state.holds, [actorId]: now } },
      data: { held: true, holdWindowMs: RITUAL_HOLD_VALID_MS },
      stage: 'held',
    };
  }
  return confirmTransition(state, actorId, otherId, consents, now);
}

const CONSENT_COLUMN: Readonly<Record<RelationRitualConsentKey, string>> = {
  listeningTitle: 'listeningTitleShared',
  locationLive: 'locationShared',
  locationHistory: 'locationHistoryShared',
  locationProximity: 'proximityShared',
};

const consentColumns = (consents: RelationRitualConsents): Record<string, boolean> =>
  Object.fromEntries(RELATION_RITUAL_CONSENT_KEYS.map((key) => [CONSENT_COLUMN[key], consents[key]]));

/**
 * Une confirmation v1 EFFACE tout accord au palier antérieur : le nouveau rituel en est le seul
 * accord, et une acceptation d'un rituel passé n'y survit pas.
 *
 * L'accord au palier ouvre aussi les quatre colonnes du rituel : un serveur ramené en arrière, ou un
 * miroir qui ne lit pas encore l'accord, sert ce que la personne a accepté — jamais moins.
 *
 * Sous la protection d'un mineur (`minorProtectedBetween`, symétrique), l'accord au palier s'écrit
 * comme une confirmation v1 aux quatre partages ouverts : les colonnes, JAMAIS l'accord — sinon, à la
 * majorité, il lèverait le fantôme que la protection tenait (ré-audit #20361, constat 2), comme
 * `PUT /relations/:userId/blood-bundle` le neutralise déjà.
 */
const confirmationColumns = (confirmation: RelationRitualConfirmation, at: Date, minorProtected: boolean): Record<string, boolean | Date | string | null> => {
  if (!isBundleConsent(confirmation)) return { ...consentColumns(confirmation), bloodBundleAcceptedAt: null, bloodBundleVersion: null };
  const shares = Object.fromEntries(RELATION_RITUAL_CONSENT_KEYS.map((key) => [CONSENT_COLUMN[key], true]));
  return minorProtected
    ? { ...shares, bloodBundleAcceptedAt: null, bloodBundleVersion: null }
    : { ...shares, bloodBundleAcceptedAt: at, bloodBundleVersion: confirmation.version };
};

type ConsentWrite = { readonly ownerId: string; readonly otherId: string; readonly consents: RelationRitualConfirmation; readonly at: Date; readonly minorProtected: boolean };

/**
 * #23353 — un rituel qui écrit la proximité FERMÉE peut l'éteindre sur une ligne qu'un accord
 * d'équipe hors rituel avait allumée (#16623) : les alertes « X est tout près » que l'autre en
 * tenait disaient où X se trouvait, et partent avec elle. Le retrait suit l'écriture : une panne
 * n'empêche pas la proximité de se fermer, elle laisse l'alerte (journalisée par `reportAfterSeal`).
 */
async function writeConsents(deps: RitualDeps, write: ConsentWrite) {
  const shares = confirmationColumns(write.consents, write.at, write.minorProtected);
  const columns = { ...shares, consentedAt: write.at };
  await deps.prisma.relationFeatureSetting.upsert({
    where: { ownerId_otherId: { ownerId: write.ownerId, otherId: write.otherId } },
    create: { ownerId: write.ownerId, otherId: write.otherId, ...columns },
    update: columns,
  });
  if (shares[CONSENT_COLUMN.locationProximity] !== false) return;
  await bloodProximityRetractorOf(deps.prisma)({ kind: 'at', ownerId: write.ownerId, readerId: write.otherId });
}

/** La protection du mineur entre les deux, lue au scellement ; une lecture qui échoue protège (fail-closed). */
async function minorProtectedPair(deps: RitualDeps, actorId: string, otherId: string, at: Date): Promise<boolean> {
  const birthOf = (id: string) => deps.prisma.user.findUnique({ where: { id }, select: { birthDate: true } }).then((row) => row?.birthDate ?? null);
  const dates = await Promise.all([birthOf(actorId), birthOf(otherId)]).catch(() => null);
  if (dates === null) return true;
  return minorProtectedBetween({ emitterBirthDate: dates[0], otherBirthDate: dates[1], now: at });
}

/**
 * #14924 — une baisse ou un blocage qui s'achève entre le scellement et l'écriture des
 * consentements les aurait éteints AVANT qu'ils s'écrivent, puis laissés allumés : le
 * niveau et le blocage sont relus APRÈS. Le retrait n'est le geste de personne : sans date.
 */
async function withdrawIfSealLost(deps: RitualDeps, actorId: string, otherId: string): Promise<void> {
  try {
    const [level, blocked] = await Promise.all([
      niveauEffectif(deps.prisma, actorId, otherId),
      isBlockedBetween(deps.prisma, actorId, otherId),
    ]);
    if (level === 'BLOOD' && !blocked) return;
    await withdrawRitualSharesBetween(deps.prisma, { actorId, otherId, at: null });
    await forgetBloodBundleBetween(deps.prisma, { actorId, otherId });
  } catch (error) {
    deps.reportAfterSeal(error);
  }
}

const SETTINGS_SNAPSHOT_SELECT = {
  updatedAt: true,
  listeningTitleShared: true,
  locationShared: true,
  locationHistoryShared: true,
  proximityShared: true,
  listeningTitleWithdrawnAt: true,
  locationWithdrawnAt: true,
  locationHistoryWithdrawnAt: true,
  proximityWithdrawnAt: true,
} as const;

const isoOrNull = (value: Date | string | null | undefined): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null;

/** L'instantané des réglages de `ownerId` pour `otherId` ; `null` quand il n'y a pas de ligne. */
async function captureSettings(deps: RitualDeps, ownerId: string, otherId: string): Promise<SettingsSnapshot | null> {
  const row = await deps.prisma.relationFeatureSetting.findUnique({
    where: { ownerId_otherId: { ownerId, otherId } },
    select: SETTINGS_SNAPSHOT_SELECT,
  });
  if (!row) return null;
  return {
    updatedAt: isoOrNull(row.updatedAt),
    listeningTitleShared: row.listeningTitleShared === true,
    locationShared: row.locationShared === true,
    locationHistoryShared: row.locationHistoryShared === true,
    proximityShared: row.proximityShared === true,
    listeningTitleWithdrawnAt: isoOrNull(row.listeningTitleWithdrawnAt),
    locationWithdrawnAt: isoOrNull(row.locationWithdrawnAt),
    locationHistoryWithdrawnAt: isoOrNull(row.locationHistoryWithdrawnAt),
    proximityWithdrawnAt: isoOrNull(row.proximityWithdrawnAt),
  };
}

/** La capture (`undefined` : jamais capturée) ou la relecture diffère de l'instantané — fail-closed. */
function settingsSnapshotChanged(captured: SettingsSnapshot | null | undefined, current: SettingsSnapshot | null): boolean {
  if (captured === undefined) return true;
  if (captured === null || current === null) return captured !== current;
  return captured.updatedAt !== current.updatedAt
    || captured.listeningTitleShared !== current.listeningTitleShared
    || captured.locationShared !== current.locationShared
    || captured.locationHistoryShared !== current.locationHistoryShared
    || captured.proximityShared !== current.proximityShared
    || captured.listeningTitleWithdrawnAt !== current.listeningTitleWithdrawnAt
    || captured.locationWithdrawnAt !== current.locationWithdrawnAt
    || captured.locationHistoryWithdrawnAt !== current.locationHistoryWithdrawnAt
    || captured.proximityWithdrawnAt !== current.proximityWithdrawnAt;
}

/** Les deux instantanés, relus au scellement : tout écart — ou une lecture en échec — refuse le scellement. */
async function settingsStillCaptured(deps: RitualDeps, state: RitualState, actorId: string, otherId: string): Promise<boolean> {
  try {
    const [actorCurrent, otherCurrent] = await Promise.all([
      captureSettings(deps, actorId, otherId),
      captureSettings(deps, otherId, actorId),
    ]);
    return !settingsSnapshotChanged(state.settingsSnapshots?.[actorId], actorCurrent)
      && !settingsSnapshotChanged(state.settingsSnapshots?.[otherId], otherCurrent);
  } catch {
    return false;
  }
}

/** L'état avec l'instantané du confirmant ; `null` quand la capture échoue : la confirmation n'est pas enregistrée. */
async function withSettingsSnapshot(deps: RitualDeps, state: RitualState, actorId: string, otherId: string): Promise<RitualState | null> {
  try {
    const snapshot = await captureSettings(deps, actorId, otherId);
    return { ...state, settingsSnapshots: { ...(state.settingsSnapshots ?? {}), [actorId]: snapshot } };
  } catch {
    return null;
  }
}

async function complete(deps: RitualDeps, key: string, state: RitualState, actorId: string, otherId: string): Promise<RitualOutcome> {
  const checked = await checkPreconditions(deps, actorId, otherId);
  if (checked.ok === false) {
    await deps.cache.del(key);
    return checked.outcome;
  }

  // #14586 — un retrait (ou toute autre modification) entre les deux confirmations n'est
  // pas écrasé par le scellement : rien n'est écrit, le rituel se refait.
  if (!(await settingsStillCaptured(deps, state, actorId, otherId))) {
    await deps.cache.del(key);
    return refuse(409, 'RELATION_RITUAL_SETTINGS_CHANGED', 'Les réglages ont changé depuis la confirmation : recommence le rituel');
  }

  const at = deps.now();
  const accepted = await deps.prisma.friendRequest.update({
    where: { id: checked.request.id, status: 'pending' },
    data: { status: 'accepted', respondedAt: at },
  }).then(() => true, () => false);
  if (!accepted) {
    await deps.cache.del(key);
    return NO_REQUEST;
  }

  try {
    await recordLevel(deps.prisma, { userA: actorId, userB: otherId, level: 'BLOOD', origin: 'request', at });
  } catch (error) {
    await deps.prisma.friendRequest.update({ where: { id: checked.request.id }, data: { status: 'pending', respondedAt: null } }).catch(() => undefined);
    throw error;
  }

  // Les consentements s'écrivent une fois le Sang SCELLÉ, jamais avant : un rituel qui
  // échoue n'enregistre rien. Leur échec laisse les partages à faux (fail-closed).
  const minorProtected = await minorProtectedPair(deps, actorId, otherId, at);
  const afterSeal = await Promise.allSettled([
    writeConsents(deps, { ownerId: actorId, otherId, consents: state.confirms[actorId], at, minorProtected }),
    writeConsents(deps, { ownerId: otherId, otherId: actorId, consents: state.confirms[otherId], at, minorProtected }),
    deps.settleRequestNotification(checked.request.receiverId, checked.request.id),
  ]);
  afterSeal.forEach((result) => {
    if (result.status === 'rejected') deps.reportAfterSeal(result.reason);
  });
  await withdrawIfSealLost(deps, actorId, otherId);

  await deps.cache.del(key);
  await deps.forgetFriends([actorId, otherId]);
  emitRitualCompleted(deps.io, { userA: actorId, userB: otherId, token: state.token, level: 'BLOOD', at });
  emitRelationLevelRaised(deps.io, { userA: actorId, userB: otherId, level: 'BLOOD', at });
  return { ok: true, data: { completed: true, level: 'BLOOD' } };
}

async function advance(
  deps: RitualDeps,
  params: { phase: 'hold' | 'confirm'; actorId: string; otherId: string; token: unknown; consents: unknown },
): Promise<RitualOutcome> {
  const { phase, actorId, otherId } = params;
  const key = stateKey(actorId, otherId);
  const now = deps.now().getTime();

  const outcome = await withLock(deps.cache, key, async (): Promise<RitualOutcome> => {
    const state = await readState(deps.cache, key, now);
    if (!state || typeof params.token !== 'string' || params.token !== state.token) return INVALID;

    const step = nextTransition(state, phase, actorId, otherId, params.consents, now);
    if (step.kind === 'refuse') {
      if (step.drop) {
        await deps.cache.del(key);
        if (!state.muted) emitRitualProgress(deps.io, { toUserId: otherId, fromUserId: actorId, token: state.token, stage: 'lapsed' });
      }
      return step.outcome;
    }
    if (step.kind === 'save' && phase === 'hold') {
      await writeState(deps.cache, key, step.state, now);
      if (!state.muted) emitRitualProgress(deps.io, { toUserId: otherId, fromUserId: actorId, token: state.token, stage: step.stage });
      return { ok: true, data: step.data };
    }
    const captured = await withSettingsSnapshot(deps, step.state, actorId, otherId);
    if (!captured) return refuse(409, 'RELATION_RITUAL_BUSY', 'Le rituel est en cours de mise à jour, réessayez');
    await writeState(deps.cache, key, captured, now);
    if (step.kind === 'complete') return complete(deps, key, captured, actorId, otherId);
    if (!state.muted) emitRitualProgress(deps.io, { toUserId: otherId, fromUserId: actorId, token: state.token, stage: step.stage });
    return { ok: true, data: step.data };
  });

  return outcome ?? refuse(409, 'RELATION_RITUAL_BUSY', 'Le rituel est en cours de mise à jour, réessayez');
}

export async function runRitualPhase(
  deps: RitualDeps,
  params: { phase: RelationRitualPhase; actorId: string; otherId: string; token?: unknown; consents?: unknown },
): Promise<RitualOutcome> {
  if (params.phase === 'start') return start(deps, params.actorId, params.otherId);
  return advance(deps, { phase: params.phase, actorId: params.actorId, otherId: params.otherId, token: params.token, consents: params.consents });
}
