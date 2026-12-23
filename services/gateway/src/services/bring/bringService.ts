/**
 * LE BRING (#13936, décision porteur D-3 du 2026-10-31, #13945) — faire sonner le
 * téléphone de l'autre, pour l'urgence extrême.
 *
 * ## La loi, et rien que la loi
 *
 * Qui peut sonner qui, c'est `resolveRelationAccess({ feature: 'bring' })` sur le
 * niveau du site unique (`niveauEffectif`) : dès Ami, jamais envers soi, rien si
 * l'un a bloqué l'autre, aucun refus d'âge. Le CONSENTEMENT que la loi exige pour
 * le Bring n'est pas un consentement RGPD mais une PRÉFÉRENCE DE RÉCEPTION du
 * DESTINATAIRE (#14407, `RELATION_RECEPTION_PREFERENCE_FEATURES`), active par
 * défaut (D-3) : elle se coupe pour une personne (`RelationFeatureSetting.
 * bringBlockedAt`) ou pour tout le monde (`notification.bringEnabled`), et
 * l'orchestrateur la traduit en `consent: 'granted'` tant qu'elle n'est pas
 * coupée. Les deux coupures se servent comme un niveau insuffisant : le MÊME
 * `403 BRING_NOT_ALLOWED`, même corps (#14677) — « Il ne saura pas que tu l'as
 * bloqué » se tient aussi dans la réponse HTTP. Ce service ne compare aucun
 * niveau.
 *
 * ## Le quota
 *
 * `RELATION_THRESHOLDS.bring.perDay` selon le niveau EFFECTIF au moment de
 * l'envoi, par paire ORIENTÉE et par jour calendaire du destinataire
 * (`bringDayOf`). Compté par le limiteur Redis existant — un compteur par jour et
 * par paire, partagé par les trois plafonds : un lien baissé dans la journée
 * garde ce qu'il a déjà consommé. Un refus ne coûte rien (le compte est rendu) ;
 * un compteur injoignable ne sonne pas (`BRING_UNAVAILABLE`, fail-closed) — un
 * son qui passe Ne pas déranger ne part pas sans être compté.
 *
 * ## Un Bring en vol
 *
 * L'index de paire, posé en `SETNX`, PORTE l'état entier (durée de vie = la
 * fenêtre de sonnerie), doublé d'une entrée par identifiant pour l'arrêt : un
 * second appui, même concurrent, rend LE MÊME (200), sans consommer ni resonner.
 * L'interrupteur du service (`BRING_ENABLED`) est vérifié avant tout. L'arrêt (destinataire ou expéditeur)
 * efface les deux, prévient les deux rooms `user:<id>` et pousse un arrêt
 * silencieux à TOUS les appareils du destinataire. À l'expiration, le serveur
 * n'émet rien : chaque client cesse à `expiresAt`.
 *
 * ## Un blocage n'est annoncé à personne
 *
 * Bloquer l'expéditeur, ou bloquer son Bring, pendant qu'il sonne arrête la
 * sonnerie chez le destinataire, et le dit à celui qui bloque. Le bloqué n'en
 * reçoit rien ; la raison servie est celle du geste de celui qui bloque
 * (`recipient` / `sender`), jamais « bloqué ».
 */
import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import {
  BRING_ERROR_CODES,
  BRING_RING_WINDOW_MS,
  type BringAvailability,
  type BringErrorCode,
  type BringMessage,
  type BringRingEventData,
  type BringSent,
  type BringStopReason,
  type BringStopReply,
  type BringStoppedEventData,
} from '@meeshy/shared/types/bring';
import type { BringMessageMark } from '@meeshy/shared/utils/bring-message';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { declaredAgeClass } from '@meeshy/shared/utils/age';
import { resolveRelationAccessWithReception } from '@meeshy/shared/utils/relation-emitter-consent';
import { bloodBundleAcceptedOf } from '../relations/relationConsent';
import type { RelationThresholds } from '@meeshy/shared/utils/relation-levels';
import type { CacheStore } from '../CacheStore';
import type { PushNotificationService } from '../PushNotificationService';
import type { RelationIo } from '../../socketio/relationEvents';
import { isBlockedBetween } from '../../utils/blocking';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { niveauEffectif } from '../friendship';
import { bringDayOf } from './bringDay';
import { buildBringRingPushes, buildBringStoppedPushes } from './bringPush';
import { markOf, takeSilenceMark, type TakenSilence } from './bringSilenceMark';
import { ACCOUNT_STATE_SELECT, isUsableAccount, type AccountState } from '../relations/usableAccount';

export type BringDb = Pick<PrismaClient, 'user' | 'friendRequest' | 'userRelation' | 'relationFeatureSetting' | 'userPreferences'>;

/** Le décompte du quota : `null` quand le compteur est injoignable. */
export type BringQuota = {
  readonly consume: (perDay: number, key: string, cost: number) => Promise<{ readonly remaining: number; readonly exceeded: boolean } | null>;
  readonly release: (perDay: number, key: string) => Promise<void>;
};

export type BringDeps = {
  readonly prisma: BringDb;
  /**
   * Les opérations `…Strict` : la phase (#14469, #23346), la réclamation de la paire et la lecture qui retrouve un
   * Bring à arrêter ne retombent jamais sur la mémoire d'un seul processus.
   */
  readonly cache: Pick<CacheStore, 'get' | 'getStrict' | 'set' | 'setStrict' | 'setnx' | 'setnxStrict' | 'swapStrict' | 'swapUnlessStrict' | 'advanceStrict' | 'del'>;
  /** Qui a un Bring en vol vers qui (#14474) : sans lui, couper « Recevoir des Bring » ne retrouve pas ce qui sonne. */
  readonly recipients: BringRecipientIndex;
  readonly quota: BringQuota;
  readonly thresholds: RelationThresholds;
  readonly io: RelationIo | undefined;
  readonly push: Pick<PushNotificationService, 'sendToUser'>;
  readonly now: () => Date;
  readonly criticalAlerts: boolean;
  /** L'interrupteur du SERVICE (`BRING_ENABLED`, éteint par défaut) : coupé, personne ne sonne personne. */
  readonly enabled: boolean;
  readonly report: (message: string, error: unknown) => void;
  /**
   * Une phrase vient d'être DITE (#26042) : le message d'un Bring qui a sonné, ou la réponse qui l'a arrêté — une fois
   * par Bring et par sens, jamais pour un arrêt simple, une coupure ou un blocage. Détaché : ni la sonnerie ni
   * l'arrêt ne l'attendent (`bringPhrases.ts`).
   */
  readonly onPhrase?: (spoken: BringSpokenPhrase) => void;
};

/** `unheard` : l'expéditeur est tenu dans le silence — rien n'a sonné, et lui seul doit croire l'avoir dit. */
export type BringSpokenPhrase = BringMessageMark & { readonly fromUserId: string; readonly toUserId: string; readonly unheard?: true };

/**
 * L'index des EXPÉDITEURS par destinataire (#14474). `add` est posé avant que le Bring ne
 * puisse sonner ; `senders` peut rendre des expéditeurs dont le Bring est déjà fini — le
 * lecteur relit l'index de paire, seule vérité de « en vol ».
 */
export type BringRecipientIndex = {
  readonly add: (toUserId: string, fromUserId: string, ttlSeconds: number) => Promise<void>;
  readonly senders: (toUserId: string) => Promise<readonly string[]>;
  /**
   * Le REGISTRE des Brings vivants (#23426) : sans durée de vie, donc hors d'atteinte de `volatile-lru`, qui n'évince
   * que les clés qui en portent une — la paire et l'état peuvent disparaître pendant qu'un téléphone sonne. Chaque
   * écriture retire ce qui est échu ; l'arrêt et le retrait retirent l'entrée de LEUR Bring.
   */
  readonly pin: (entry: BringPin) => Promise<void>;
  /** Les états épinglés et non échus de la paire orientée — un par Bring, une paire évincée pouvant en laisser deux. */
  readonly pinned: (toUserId: string, fromUserId: string) => Promise<readonly string[]>;
  /** Retire l'entrée de CE Bring : celle d'un autre Bring de la même paire reste. */
  readonly unpin: (toUserId: string, fromUserId: string, bringId: string) => Promise<void>;
  /** Retire les entrées échues des destinataires dont tout est échu (balayage périodique) ; rend leur nombre. */
  readonly sweep: () => Promise<number>;
};

export type BringPin = {
  readonly toUserId: string;
  readonly fromUserId: string;
  readonly bringId: string;
  readonly expiresAtMs: number;
  readonly state: string;
};

export type BringRefusal = { readonly ok: false; readonly status: number; readonly code: BringErrorCode; readonly message: string };
export type BringOutcome<T> = { readonly ok: true; readonly status: number; readonly data: T } | BringRefusal;

type BringState = {
  readonly bringId: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly sentAt: string;
  readonly expiresAt: string;
  readonly quotaKey: string;
  readonly perDay: number | null;
  /** Le message prêt choisi à l'envoi (#26042) : un second appui rend celui-ci, jamais le sien. */
  readonly message?: BringMessage;
  /**
   * Posé par un envoi qui écrit la marque « a sonné » (#14469). Un Bring posé par une passerelle
   * d'avant ce lot (déploiement progressif, #9223) ne l'a pas : il a pu sonner sans marque, et
   * son arrêt se notifie toujours — le taire laisserait sonner un téléphone qu'on vient de bloquer.
   */
  readonly marked?: true;
  /**
   * Posé par un envoi qui écrit la PHASE (#23346), une clé unique qui départage l'envoi et l'arrêt : « en
   * attente » avant de réclamer la paire, puis « a sonné » par un passage conditionnel juste avant la sonnerie ;
   * l'arrêt y pose « arrêté » en lisant l'ancienne valeur, d'un seul geste. Seule une ancienne valeur « en
   * attente » autorise un arrêt muet — et l'envoi ne peut plus passer à « a sonné ». Une phase évincée
   * (`volatile-lru`) ou perdue au redémarrage de Redis se lit absente : l'arrêt est notifié.
   */
  readonly phased?: true;
};

const WINDOW_SECONDS = Math.ceil(BRING_RING_WINDOW_MS / 1000);
const stateKey = (bringId: string) => `bring:${bringId}`;
const pairKey = (fromUserId: string, toUserId: string) => `bring:pair:${fromUserId}:${toUserId}`;
/** La marque « a sonné » (#14469) : posée APRÈS le rejugement, juste avant la sonnerie ; sans elle, un arrêt reste muet. */
const rangKey = (bringId: string) => `bring:rang:${bringId}`;
/** La phase d'un Bring (#23346) : `attente` tant qu'il n'a pas pu sonner, `sonne` dès qu'il le peut. */
const phaseKey = (bringId: string) => `bring:phase:${bringId}`;
/** L'expéditeur tenu dans le silence (#22460) : sa première annulation rend 200 jusqu'à `expiresAt`, sans rien lui apprendre. */
const silenceKey = (bringId: string) => `bring:silence:${bringId}`;
/** Le Bring que cet expéditeur croit en vol vers ce destinataire (#24869), tant que la fenêtre de sonnerie court. */
const silentPairKey = (fromUserId: string, toUserId: string) => `bring:silence:pair:${fromUserId}:${toUserId}`;
const PHASE_WAITING = 'attente';
const PHASE_RUNG = 'sonne';
const PHASE_STOPPED = 'stoppe';
/** « Arrêté EN SILENCE » (#24876) : l'arrêt qui l'a décidé n'a rien annoncé à l'expéditeur, sa marque fait foi. */
const PHASE_SILENCED = 'stoppe-tu';
/** La première décision reste écrite (#24876) : un arrêt qui perd ne la réécrit pas pour le suivant. */
const DECIDED_PHASES: readonly string[] = [PHASE_STOPPED, PHASE_SILENCED];
const BRING_ID = /^[0-9a-f]{24}$/;

const refuse = (status: number, code: BringErrorCode, message: string): BringRefusal => ({ ok: false, status, code, message });
const NOT_ALLOWED = refuse(403, BRING_ERROR_CODES.NOT_ALLOWED, 'Bring indisponible');
const QUOTA = refuse(429, BRING_ERROR_CODES.QUOTA_EXCEEDED, "Plus de Bring aujourd'hui vers cette personne");
const UNAVAILABLE = refuse(503, BRING_ERROR_CODES.UNAVAILABLE, 'Bring momentanément indisponible');
const NOT_FOUND = refuse(404, BRING_ERROR_CODES.NOT_FOUND, 'Bring introuvable');
const CANCELLED = refuse(404, BRING_ERROR_CODES.CANCELLED, 'Bring annulé avant de sonner');
const DISABLED = refuse(403, BRING_ERROR_CODES.DISABLED, 'Bring indisponible');

const USER_SELECT = {
  id: true,
  role: true,
  ...ACCOUNT_STATE_SELECT,
  timezone: true,
  birthDate: true,
  displayName: true,
  username: true,
  avatar: true,
  ...RECIPIENT_LANG_SELECT,
} as const;

type Party = RecipientLanguagePrefs & AccountState & {
  readonly id: string;
  readonly timezone: string | null;
  readonly birthDate: Date | null;
  readonly displayName: string | null;
  readonly username: string;
  readonly avatar: string | null;
};

type Judged =
  | {
      readonly ok: true;
      readonly level: RelationLevel;
      readonly perDay: number | null;
      readonly sender: Party;
      readonly recipient: Party;
      /** La langue de CADRAGE du destinataire (titre et corps du push). */
      readonly language: string;
      /** `notification.showSenderName` du destinataire : faux ⇒ ni nom ni avatar sur l'écran verrouillé. */
      readonly showSenderName: boolean;
      /** `notification.showPreview` du destinataire : faux ⇒ le push ne porte pas le message choisi. */
      readonly showPreview: boolean;
    }
  | BringRefusal;

/** Le plafond du jour pour un niveau OUVERT par la loi ; `null` = illimité. */
const perDayFor = (thresholds: RelationThresholds, level: RelationLevel): number | null => {
  const quotas: Readonly<Record<string, number | null>> = thresholds.bring.perDay;
  return Object.prototype.hasOwnProperty.call(quotas, level) ? (quotas[level] ?? null) : 0;
};

/**
 * L'interrupteur GLOBAL « Recevoir des Bring » (`notification.bringEnabled`, #14407) :
 * absent ⇒ reçu. Une lecture qui échoue FERME — un son qui passe Ne pas déranger ne
 * part pas sur un doute.
 */
type ReceptionPrefs = { readonly receives: boolean; readonly showSenderName: boolean; readonly showPreview: boolean };

async function receptionPrefs(deps: Pick<BringDeps, 'prisma' | 'report'>, userId: string): Promise<ReceptionPrefs> {
  try {
    const row = await deps.prisma.userPreferences.findUnique({ where: { userId }, select: { notification: true } });
    const notification = (row?.notification ?? {}) as Record<string, unknown>;
    return { receives: notification.bringEnabled !== false, showSenderName: notification.showSenderName !== false, showPreview: notification.showPreview !== false };
  } catch (error) {
    deps.report('Bring reception preferences unreadable', error);
    return { receives: false, showSenderName: false, showPreview: false };
  }
}

async function judge(deps: BringDeps, fromUserId: string, toUserId: string): Promise<Judged> {
  if (!deps.enabled) return DISABLED;
  const [blocked, level, sender, recipient, setting, prefs] = await Promise.all([
    isBlockedBetween(deps.prisma, fromUserId, toUserId),
    niveauEffectif(deps.prisma, fromUserId, toUserId),
    deps.prisma.user.findUnique({ where: { id: fromUserId }, select: USER_SELECT }),
    deps.prisma.user.findUnique({ where: { id: toUserId }, select: USER_SELECT }),
    deps.prisma.relationFeatureSetting.findUnique({
      where: { ownerId_otherId: { ownerId: toUserId, otherId: fromUserId } },
      select: { bringBlockedAt: true, bloodBundleAcceptedAt: true, bloodBundleVersion: true },
    }),
    receptionPrefs(deps, toUserId),
  ]);
  if (!isUsableAccount(sender) || !isUsableAccount(recipient)) return NOT_ALLOWED;

  const now = deps.now();
  const verdict = resolveRelationAccessWithReception({
    viewerId: fromUserId,
    targetId: toUserId,
    grantedByViewer: level,
    grantedByTarget: level,
    sharesCommunity: false,
    blockedEitherWay: blocked,
    viewerMinor: declaredAgeClass(sender.birthDate, now),
    targetMinor: declaredAgeClass(recipient.birthDate, now),
    viewerRole: sender.role,
    targetRole: recipient.role,
    feature: 'bring',
    cut: !prefs.receives || Boolean(setting?.bringBlockedAt),
    bloodBundleAccepted: bloodBundleAcceptedOf(setting),
  });
  if (!verdict.allowed) return NOT_ALLOWED;

  const perDay = perDayFor(deps.thresholds, verdict.effectiveLevel);
  if (perDay === 0) return NOT_ALLOWED;
  return {
    ok: true,
    level: verdict.effectiveLevel,
    perDay,
    sender,
    recipient,
    language: recipientLanguage(recipient, 'fr'),
    showSenderName: prefs.showSenderName,
    showPreview: prefs.showPreview,
  };
}

const quotaKeyOf = (fromUserId: string, toUserId: string, day: string) => `${fromUserId}:${toUserId}:${day}`;

/** Ce qui reste aujourd'hui, LU sans rien consommer (un décompte de coût nul). */
async function remainingToday(deps: BringDeps, perDay: number | null, key: string): Promise<number | null | undefined> {
  if (perDay === null) return null;
  const read = await deps.quota.consume(perDay, key, 0);
  return read === null ? undefined : read.remaining;
}

export async function bringAvailability(deps: BringDeps, fromUserId: string, toUserId: string): Promise<BringAvailability> {
  const judged = await judge(deps, fromUserId, toUserId);
  if (judged.ok) return availabilityOf(deps, { fromUserId, toUserId, perDay: judged.perDay, timezone: judged.recipient.timezone });
  const disabled = judged.ok === false && judged.code === BRING_ERROR_CODES.DISABLED;
  const silent = disabled ? null : await silentPair(deps, fromUserId, toUserId);
  if (silent) return availabilityOf(deps, { fromUserId, toUserId, perDay: silent.perDay, timezone: await recipientTimezone(deps, toUserId) });
  const { resetsAt } = bringDayOf(deps.now(), null);
  return { userId: toUserId, available: false, perDay: 0, remainingToday: 0, resetsAt: resetsAt.toISOString() };
}

type AvailabilityBasis = { readonly fromUserId: string; readonly toUserId: string; readonly perDay: number | null; readonly timezone: string | null };

async function availabilityOf(deps: BringDeps, basis: AvailabilityBasis): Promise<BringAvailability> {
  const { day, resetsAt } = bringDayOf(deps.now(), basis.timezone);
  const remaining = await remainingToday(deps, basis.perDay, quotaKeyOf(basis.fromUserId, basis.toUserId, day));
  if (remaining === undefined) return { userId: basis.toUserId, available: false, perDay: 0, remainingToday: 0, resetsAt: resetsAt.toISOString() };
  return { userId: basis.toUserId, available: true, perDay: basis.perDay, remainingToday: remaining, resetsAt: resetsAt.toISOString() };
}

/** Le fuseau du destinataire, pour la disponibilité servie dans le silence (#24869) ; une lecture en panne retombe sur UTC. */
async function recipientTimezone(deps: BringDeps, userId: string): Promise<string | null> {
  try {
    return (await deps.prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } }))?.timezone ?? null;
  } catch {
    return null;
  }
}

const parseState = (raw: string | null): BringState | null => {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<BringState>;
    return typeof value.bringId === 'string' && typeof value.fromUserId === 'string' && typeof value.toUserId === 'string'
      ? (value as BringState)
      : null;
  } catch {
    return null;
  }
};

/** Le Bring EN VOL d'une paire orientée : l'index de paire PORTE l'état entier (posé d'un seul `SETNX`). */
async function inFlight(deps: BringDeps, fromUserId: string, toUserId: string): Promise<BringState | null> {
  return parseState(await deps.cache.get(pairKey(fromUserId, toUserId)));
}

/**
 * Le Bring en vol, lu sur Redis seul (#23346) : un arrêt qui ne peut pas le lire LÈVE (journalisé par l'appelant),
 * il ne conclut jamais « aucun Bring » sur la foi de la mémoire d'un seul processus.
 */
async function inFlightStrict(deps: BringDeps, fromUserId: string, toUserId: string): Promise<BringState | null> {
  return parseState(await deps.cache.getStrict(pairKey(fromUserId, toUserId)));
}

/**
 * Arrête chaque paire ; une paire illisible n'empêche pas les autres, et l'échec remonte à la fin. Une paire évincée
 * (#23426) se retrouve par le registre des Brings vivants, que `volatile-lru` ne peut pas prendre.
 */
async function settleEach(
  deps: BringDeps,
  pairs: ReadonlyArray<readonly [string, string]>,
  stop: (state: BringState) => Promise<unknown>,
): Promise<void> {
  const failures: unknown[] = [];
  for (const [fromUserId, toUserId] of pairs) {
    const states = await statesToStop(deps, fromUserId, toUserId, failures);
    for (const state of states) {
      try {
        await stop(state);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length > 0) throw failures[0];
}

/** Le Bring de la paire et ceux du registre (#23426), chacun une fois ; une lecture en panne n'empêche pas l'autre. */
async function statesToStop(deps: BringDeps, fromUserId: string, toUserId: string, failures: unknown[]): Promise<readonly BringState[]> {
  const read = async (load: () => Promise<readonly (BringState | null)[]>): Promise<readonly (BringState | null)[]> => {
    try {
      return await load();
    } catch (error) {
      failures.push(error);
      return [];
    }
  };
  const fromPair = await read(async () => [await inFlightStrict(deps, fromUserId, toUserId)]);
  const fromLedger = await read(async () => (await deps.recipients.pinned(toUserId, fromUserId)).map(parseState));
  const states = [...fromPair, ...fromLedger].filter((state): state is BringState => state !== null);
  return states.filter((state, at) => states.findIndex((other) => other.bringId === state.bringId) === at);
}

const spokenIn = ({ message }: Pick<BringState, 'message'>) => (message === undefined ? {} : { message });

/** Dit la phrase à qui l'écoute ; un rappel qui lève ne casse ni la sonnerie ni l'arrêt. */
const say = (deps: BringDeps, spoken: BringSpokenPhrase): void => safely(() => deps.onPhrase?.(spoken));

const sentView = (state: BringState, remaining: number | null): BringSent => ({
  bringId: state.bringId,
  toUserId: state.toUserId,
  sentAt: state.sentAt,
  expiresAt: state.expiresAt,
  perDay: state.perDay,
  remainingToday: remaining,
  ...spokenIn(state),
});

const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* le geste est déjà fait */
  }
};

function dispatch(deps: BringDeps, pushes: ReturnType<typeof buildBringRingPushes>): void {
  for (const push of pushes) {
    deps.push.sendToUser(push).catch((error: unknown) => deps.report('Bring push failed', error));
  }
}

async function sameBring(deps: BringDeps, state: BringState): Promise<BringOutcome<BringSent>> {
  const left = await remainingToday(deps, state.perDay, state.quotaKey);
  return { ok: true, status: 200, data: sentView(state, left === undefined ? 0 : left) };
}

/**
 * Phase « en attente » puis réclamation de la paire, Redis seul arbitre (#23346) : `true` réclamée, `false` déjà
 * tenue, `mute` quand le magasin partagé n'a pas répondu — deux passerelles ne croient jamais, chacune de son
 * côté, avoir gagné la même paire.
 */
async function claimPair(deps: BringDeps, state: BringState): Promise<boolean | 'mute'> {
  try {
    await deps.cache.setStrict(phaseKey(state.bringId), PHASE_WAITING, WINDOW_SECONDS);
    return await deps.cache.setnxStrict(pairKey(state.fromUserId, state.toUserId), JSON.stringify(state), WINDOW_SECONDS);
  } catch {
    await releasePairIfMine(deps, state).catch(() => undefined);
    return 'mute';
  }
}

/**
 * Efface la paire si elle porte CE Bring, relue sur Redis (#23427) : un `SET NX` qui a écrit puis perdu sa réponse ne
 * laisse pas un fantôme de deux minutes, qu'un second appui rendrait comme « le même » sans qu'il ait sonné. Une
 * lecture locale (cache froid, repli mémoire) ne la voyait pas. La paire d'un autre Bring n'est jamais touchée.
 */
async function releasePairIfMine(deps: BringDeps, state: BringState): Promise<void> {
  const key = pairKey(state.fromUserId, state.toUserId);
  if (parseState(await deps.cache.getStrict(key))?.bringId === state.bringId) await deps.cache.del(key);
}

/** La paire est-elle encore la sienne, lue sur Redis (#23346) ? `mute` quand Redis n'a pas répondu. */
async function pairStillMine(deps: BringDeps, state: BringState): Promise<boolean | 'mute'> {
  try {
    return parseState(await deps.cache.getStrict(pairKey(state.fromUserId, state.toUserId)))?.bringId === state.bringId;
  } catch {
    return 'mute';
  }
}

/** Efface un Bring qui n'a pas sonné — index de paire (s'il est encore le sien) et état — et rend son décompte. */
async function withdraw(deps: BringDeps, state: BringState, counted: boolean): Promise<void> {
  await deps.recipients.unpin(state.toUserId, state.fromUserId, state.bringId).catch((error: unknown) => deps.report('Bring pin not removed', error));
  await deps.cache.del(stateKey(state.bringId));
  await deps.cache.del(rangKey(state.bringId));
  await releasePairIfMine(deps, state);
  await deps.cache.del(phaseKey(state.bringId));
  if (counted && state.perDay !== null) await deps.quota.release(state.perDay, state.quotaKey);
}

/**
 * La phase que l'avance n'a pas pu marquer porte-t-elle « arrêté » (#23953) ? Seul un arrêt l'y pose : l'envoi se dit
 * alors annulé, et l'expéditeur ne voit aucun échec. Évincée ou illisible ⇒ non — « introuvable », comme avant.
 */
async function stoppedBeforeRinging(deps: BringDeps, bringId: string): Promise<boolean> {
  try {
    const phase = await deps.cache.getStrict(phaseKey(bringId));
    return phase === PHASE_STOPPED || phase === PHASE_SILENCED;
  } catch {
    return false;
  }
}

/**
 * Envoyer. L'ordre est la garantie :
 *
 * 1. juger, puis écrire la phase « en attente » (#23346) — un magasin partagé muet refuse ;
 * 2. poser l'index de paire AVEC l'état entier, d'un seul `SET NX` que Redis seul arbitre
 *    (un magasin muet refuse) : un second appui concurrent lit le Bring complet et rend
 *    LE MÊME (200), jamais un 503 ;
 * 3. décompter (un refus ou un compteur injoignable efface l'index) ;
 * 4. écrire l'état par identifiant (un échec rend le décompte et efface tout) ;
 * 5. REJUGER : un blocage acquitté pendant les étapes 2 à 4 — que `stopBringsOnBlock`
 *    a pu manquer ou effacer — empêche la sonnerie, et le décompte est rendu ;
 * 6. MARQUER « a sonné » : la marque des passerelles d'avant, puis la phase, qui ne passe
 *    de « en attente » à « a sonné » que si aucun arrêt n'y a posé « arrêté » (#23346) —
 *    un arrêt qui y a lu « en attente » reste muet (#14469), et tout autre ancienne
 *    valeur, absente comprise, notifie ; puis relire l'index de paire SUR REDIS ;
 * 7. sonner : socket puis push.
 */
export async function sendBring(deps: BringDeps, fromUserId: string, toUserId: string, message?: BringMessage): Promise<BringOutcome<BringSent>> {
  const judged = await judge(deps, fromUserId, toUserId);
  if (judged.ok === false && judged.code === BRING_ERROR_CODES.DISABLED) return judged;
  const silent = await silentPair(deps, fromUserId, toUserId);
  if (silent && judged.ok) await releaseSilentPair(deps, fromUserId, toUserId, silent.bringId);
  else if (silent) return silent.cancelled === true ? phantomBring(deps, silent, message) : sameBring(deps, silent);
  if (judged.ok === false) return judged;

  const now = deps.now();
  const { day } = bringDayOf(now, judged.recipient.timezone);
  const state: BringState = {
    bringId: randomBytes(12).toString('hex'),
    fromUserId,
    toUserId,
    sentAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + BRING_RING_WINDOW_MS).toISOString(),
    quotaKey: quotaKeyOf(fromUserId, toUserId, day),
    perDay: judged.perDay,
    ...spokenIn({ message }),
    marked: true,
    phased: true,
  };

  const claimed = await claimPair(deps, state);
  if (claimed !== true) {
    await deps.cache.del(phaseKey(state.bringId));
    if (claimed === 'mute') return UNAVAILABLE;
    const ringing = await inFlight(deps, fromUserId, toUserId);
    return ringing ? sameBring(deps, ringing) : UNAVAILABLE;
  }

  try {
    await deps.recipients.add(toUserId, fromUserId, WINDOW_SECONDS);
    await deps.recipients.pin({ toUserId, fromUserId, bringId: state.bringId, expiresAtMs: Date.parse(state.expiresAt), state: JSON.stringify(state) });
  } catch {
    await withdraw(deps, state, false);
    return UNAVAILABLE;
  }

  const counted = judged.perDay === null ? { remaining: null, exceeded: false } : await deps.quota.consume(judged.perDay, state.quotaKey, 1);
  if (counted === null || counted.exceeded) {
    await withdraw(deps, state, counted !== null);
    return counted === null ? UNAVAILABLE : QUOTA;
  }

  try {
    await deps.cache.set(stateKey(state.bringId), JSON.stringify(state), WINDOW_SECONDS);
  } catch (error) {
    await withdraw(deps, state, true).catch(() => undefined);
    throw error;
  }

  const still = await judge(deps, fromUserId, toUserId);
  if (still.ok === false) {
    await withdraw(deps, state, true);
    return still;
  }
  let rung: boolean;
  try {
    await deps.cache.setStrict(rangKey(state.bringId), '1', WINDOW_SECONDS);
    rung = await deps.cache.advanceStrict(phaseKey(state.bringId), PHASE_WAITING, PHASE_RUNG, WINDOW_SECONDS);
  } catch (error) {
    await withdraw(deps, state, true).catch(() => undefined);
    throw error;
  }
  if (!rung) {
    const stopped = await stoppedBeforeRinging(deps, state.bringId);
    await withdraw(deps, state, true);
    return stopped ? CANCELLED : NOT_FOUND;
  }
  const mine = await pairStillMine(deps, state);
  if (mine !== true) {
    await withdraw(deps, state, true);
    return mine === 'mute' ? UNAVAILABLE : NOT_FOUND;
  }

  const ring: BringRingEventData = { bringId: state.bringId, fromUserId, toUserId, sentAt: state.sentAt, expiresAt: state.expiresAt, ...spokenIn(state) };
  safely(() => deps.io?.to(ROOMS.user(toUserId)).emit(SERVER_EVENTS.BRING_RING, ring));
  dispatch(deps, buildBringRingPushes({
    bringId: state.bringId,
    toUserId,
    fromUserId,
    fromName: judged.showSenderName ? judged.sender.displayName || judged.sender.username : null,
    fromAvatar: judged.showSenderName ? judged.sender.avatar : null,
    sentAt: now,
    expiresAt: new Date(state.expiresAt),
    language: judged.language,
    criticalAlerts: deps.criticalAlerts,
    message: judged.showPreview ? (message ?? null) : null,
  }));
  if (message) say(deps, { bringId: state.bringId, direction: 'sent', phrase: message, fromUserId, toUserId });

  return { ok: true, status: 201, data: sentView(state, counted.remaining) };
}

/** La langue du libellé « Bring arrêté » ; une lecture en panne ne retient jamais l'arrêt. */
async function stopLanguage(deps: BringDeps, userId: string): Promise<string | undefined> {
  try {
    const recipient = await deps.prisma.user.findUnique({ where: { id: userId }, select: { ...RECIPIENT_LANG_SELECT } });
    return recipient ? recipientLanguage(recipient, 'fr') : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A-t-il pu sonner ? Lu sur Redis seul, et dans le doute OUI (#14469) : une paire restée
 * en place (effacement en panne) ou une marque illisible notifient l'arrêt — une sonnerie
 * partie ne continue jamais faute d'arrêt ; le silence n'est sûr que s'il est PROUVÉ.
 * Pour un Bring à phase (#23346), seule la phase LUE « en attente » le prouve : une phase
 * évincée ou perdue se lit absente, donc notifiée.
 */
async function mayHaveRung(deps: BringDeps, state: BringState): Promise<boolean> {
  try {
    if (parseState(await deps.cache.getStrict(pairKey(state.fromUserId, state.toUserId)))?.bringId === state.bringId) return true;
    return (await deps.cache.getStrict(rangKey(state.bringId))) !== null;
  } catch {
    return true;
  }
}

/**
 * Un Bring à phase (#23346) reçoit « arrêté » dans tous les cas — l'envoi ne peut plus sonner — et l'ancienne
 * valeur décide, pour TOUT arrêt : seule « en attente » prouve qu'il n'a pas sonné, et ce qui n'a pas sonné ne
 * s'annonce à personne — une annulation de l'expéditeur avant la sonnerie (second appui, #23351) comme un
 * blocage ; une phase illisible notifie. « Arrêté » LU prouve qu'un autre arrêt a déjà pris la décision — il a
 * annoncé ce qui avait sonné : celui-ci se tait, et deux arrêts croisés ne s'annoncent qu'une fois (#23366). Les
 * états d'avant gardent leur lecture (marque `bring:rang` pour un blocage, toujours notifié pour un arrêt ordinaire).
 */
type StopVerdict = { readonly rang: boolean; readonly decided?: 'ordinary' | 'silent'; readonly unsealed?: unknown };

/**
 * L'arrêt qui fait taire l'expéditeur pose « arrêté en silence » (#24876) : celui qui perd la phase sait alors si
 * l'arrêt déjà décidé a été annoncé à l'expéditeur (sa marque n'a plus rien à taire) ou non (elle fait foi).
 */
async function mayHaveRungBeforeStop(deps: BringDeps, state: BringState, audience: 'both' | { readonly blockerId: string }, silencing: boolean): Promise<StopVerdict> {
  if (state.phased === true) {
    const swapped = await swapToStopped(deps, state, silencing ? PHASE_SILENCED : PHASE_STOPPED);
    if (swapped.ok === false) return { rang: true, unsealed: swapped.error };
    if (swapped.previous === PHASE_STOPPED) return { rang: false, decided: 'ordinary' };
    if (swapped.previous === PHASE_SILENCED) return { rang: false, decided: 'silent' };
    return { rang: swapped.previous !== PHASE_WAITING };
  }
  return { rang: audience === 'both' || state.marked !== true || (await mayHaveRung(deps, state)) };
}

/** Deux essais : sans « arrêté » ÉCRIT, l'envoi peut encore passer à « a sonné » — l'échec remonte alors à l'appelant. */
async function swapToStopped(deps: BringDeps, state: BringState, phase: string): Promise<{ ok: true; previous: string | null } | { ok: false; error: unknown }> {
  try {
    return { ok: true, previous: await deps.cache.swapUnlessStrict(phaseKey(state.bringId), phase, DECIDED_PHASES, WINDOW_SECONDS) };
  } catch {
    try {
      return { ok: true, previous: await deps.cache.swapUnlessStrict(phaseKey(state.bringId), phase, DECIDED_PHASES, WINDOW_SECONDS) };
    } catch (error) {
      return { ok: false, error };
    }
  }
}

/**
 * `both` : un arrêt ordinaire, aux deux ; sinon l'identifiant de celui qui BLOQUE — le bloqué
 * n'est jamais prévenu. Un Bring qui n'a pas encore SONNÉ s'efface en silence (#14469, #23351) :
 * l'index de paire est effacé AVANT de lire la marque, donc l'envoi en cours ne sonne plus.
 * Rend la réponse RETENUE (#26042) : celle de l'arrêt qui a gagné, une seule fois.
 */
async function settle(deps: BringDeps, state: BringState, reason: BringStopReason, audience: 'both' | { readonly blockerId: string }, reply?: BringStopReply): Promise<BringStopReply | undefined> {
  const silencing = audience !== 'both' && audience.blockerId !== state.fromUserId;
  const silence = silencing ? silenceSeconds(deps, state) : 0;
  if (silence > 0) await keepSenderInSilence(deps, state, silence);
  if (silence > 0) await holdSilentPairOnce(deps, state, silence);
  await deps.cache.del(stateKey(state.bringId));
  if ((await inFlight(deps, state.fromUserId, state.toUserId))?.bringId === state.bringId) {
    await deps.cache.del(pairKey(state.fromUserId, state.toUserId));
  }
  const verdict = await mayHaveRungBeforeStop(deps, state, audience, silencing);
  await settleSilence(deps, state, { reason, audience, silence, verdict });
  await deps.cache.del(rangKey(state.bringId));
  await deps.recipients.unpin(state.toUserId, state.fromUserId, state.bringId).catch((error: unknown) => deps.report('Bring pin not removed', error));
  if (!verdict.rang) return undefined;

  const replied = reply === undefined ? {} : { reply };
  const stopped: BringStoppedEventData = {
    bringId: state.bringId, fromUserId: state.fromUserId, toUserId: state.toUserId, reason, ...replied, stoppedAt: deps.now().toISOString(),
  };
  const rooms = audience === 'both' ? [state.toUserId, state.fromUserId] : [...new Set([state.toUserId, audience.blockerId])];
  rooms.forEach((userId) => safely(() => deps.io?.to(ROOMS.user(userId)).emit(SERVER_EVENTS.BRING_STOPPED, stopped)));
  dispatch(deps, buildBringStoppedPushes({ bringId: state.bringId, toUserId: state.toUserId, reason, ...replied, language: await stopLanguage(deps, state.toUserId) }));
  if (reply) say(deps, { bringId: state.bringId, direction: 'reply', phrase: reply, fromUserId: state.fromUserId, toUserId: state.toUserId });
  if (verdict.unsealed === undefined) return reply;
  if (audience !== 'both') throw verdict.unsealed;
  deps.report('Bring stop not sealed', verdict.unsealed);
  return reply;
}


/** Ce que les appareils de l'expéditeur voient d'une annulation ordinaire, rien de plus, rien vers l'autre. */
function announceSenderStop(deps: BringDeps, bringId: string, pair: { readonly fromUserId: string; readonly toUserId: string }): void {
  const stopped: BringStoppedEventData = {
    bringId, fromUserId: pair.fromUserId, toUserId: pair.toUserId, reason: 'sender', stoppedAt: deps.now().toISOString(),
  };
  safely(() => deps.io?.to(ROOMS.user(pair.fromUserId)).emit(SERVER_EVENTS.BRING_STOPPED, stopped));
}

/**
 * « A sonné » ne se réécrit que sur la marque encore « n'a pas sonné » (#24876, course 1) : une annulation tombée
 * entre la phase lue et cette écriture l'a déjà prise, et la réécrire la ressusciterait (200 au lieu de 404). Prise
 * « sans sonnerie », elle passe à « prise, a sonné » — et l'arrêt que cette annulation aurait annoncé part ici, une fois.
 */
async function promoteSilence(deps: BringDeps, state: BringState, seconds: number): Promise<void> {
  try {
    const key = silenceKey(state.bringId);
    if (await deps.cache.advanceStrict(key, markOf(state, false), markOf(state, true), seconds)) return;
    if (await deps.cache.advanceStrict(key, markOf(state, false, true), markOf(state, true, true), seconds)) announceSenderStop(deps, state.bringId, state);
  } catch (error) {
    deps.report('Bring silence not kept', error);
  }
}

/**
 * La marque après la phase (#24876). Un arrêt ANNONCÉ (ordinaire, gagnant ou déjà décidé) l'efface : elle n'a plus
 * rien à taire, et une annulation qui la trouverait rendrait 200 là où l'ordinaire rend 404 (course 2). Un arrêt
 * en silence déjà décidé la laisse à celui qui l'a posée (deux blocages croisés). L'annulation de l'expéditeur qui
 * perd la phase contre un arrêt en silence devient l'annulation d'un Bring arrêté en silence (course 2 bis).
 */
type SilenceSettlement = {
  readonly reason: BringStopReason;
  readonly audience: 'both' | { readonly blockerId: string };
  readonly silence: number;
  readonly verdict: StopVerdict;
};

async function settleSilence(deps: BringDeps, state: BringState, { reason, audience, silence, verdict }: SilenceSettlement): Promise<void> {
  if (audience === 'both' && verdict.decided === 'silent') {
    if (reason === 'sender') await cancelLostToSilence(deps, state);
    return;
  }
  if (audience === 'both' || verdict.decided === 'ordinary') await dropSilence(deps, state.bringId);
  if (silence <= 0 || verdict.decided === 'silent') return;
  if (verdict.rang) await promoteSilence(deps, state, silence);
  if (!verdict.rang) await releaseSilentPair(deps, state.fromUserId, state.toUserId, state.bringId);
}

/** Un arrêt annoncé à l'expéditeur a décidé : la marque d'un blocage n'a plus rien à taire. */
async function dropSilence(deps: BringDeps, bringId: string): Promise<void> {
  await deps.cache.del(silenceKey(bringId)).catch((error: unknown) => deps.report('Bring silence not released', error));
}

/**
 * L'annulation de l'expéditeur a perdu la phase contre un blocage (#24876, course 2 bis) : elle est l'annulation
 * d'un Bring arrêté en silence, et ses appareils voient ce qu'ils y auraient vu.
 */
async function cancelLostToSilence(deps: BringDeps, state: BringState): Promise<void> {
  const silence = await takeSilence(deps, state.bringId, state.fromUserId);
  if (!silence?.won) return;
  await cancelSilentPair(deps, silence.fromUserId, silence.toUserId, state.bringId);
  if (silence.rang) announceSenderStop(deps, state.bringId, silence);
}

function silenceSeconds(deps: BringDeps, state: BringState): number {
  const seconds = Math.ceil((Date.parse(state.expiresAt) - deps.now().getTime()) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, WINDOW_SECONDS) : 0;
}

/** Jamais réécrite (#24876) : un second arrêt en silence croisé ne ramène pas « a sonné » à « n'a pas sonné ». */
async function keepSenderInSilence(deps: BringDeps, state: BringState, seconds: number): Promise<void> {
  await deps.cache.setnxStrict(silenceKey(state.bringId), markOf(state, false), seconds)
    .catch((error: unknown) => deps.report('Bring silence not kept', error));
}

/**
 * Le Bring que l'expéditeur tenu dans le silence croit encore en vol (#24869) : sans lui, `settle` ayant effacé la
 * paire, un second envoi serait rejugé et rendrait `403` là où un Bring qui sonne rend le MÊME en `200`. Posée avec
 * la marque d'annulation, AVANT d'effacer la paire, donc aucun envoi ne tombe entre les deux ; retirée si le Bring
 * n'avait pas sonné (l'expéditeur n'a jamais reçu son identifiant), et par l'annulation de l'expéditeur, comme une
 * annulation libère la paire d'un Bring ordinaire.
 */
type SilentState = BringState & { readonly cancelled?: true; readonly raw?: string | null };

async function holdSilentPair(deps: BringDeps, state: SilentState, seconds: number): Promise<void> {
  await deps.cache.setStrict(silentPairKey(state.fromUserId, state.toUserId), JSON.stringify(state), seconds)
    .catch((error: unknown) => deps.report('Bring silence not kept', error));
}

/**
 * La paire tenue par un arrêt en silence n'est jamais réécrite pour CE Bring (#24876) : un second arrêt en silence
 * croisé ressusciterait la paire que l'annulation de l'expéditeur vient de dire annulée. Celle d'un Bring PRÉCÉDENT
 * de la paire se remplace.
 */
async function holdSilentPairOnce(deps: BringDeps, state: BringState, seconds: number): Promise<void> {
  try {
    const key = silentPairKey(state.fromUserId, state.toUserId);
    if (await deps.cache.setnxStrict(key, JSON.stringify(state), seconds)) return;
    const raw = await deps.cache.getStrict(key);
    if (raw === null || parseState(raw)?.bringId === state.bringId) return;
    await deps.cache.advanceStrict(key, raw, JSON.stringify(state), seconds);
  } catch (error) {
    deps.report('Bring silence not kept', error);
  }
}

/** Échue ou illisible ⇒ absente : la loi ordinaire reprend, jamais une panne. */
async function silentPair(deps: BringDeps, fromUserId: string, toUserId: string): Promise<SilentState | null> {
  try {
    const raw = await deps.cache.get(silentPairKey(fromUserId, toUserId));
    const state = parseState(raw) as SilentState | null;
    return state && Date.parse(state.expiresAt) > deps.now().getTime() ? { ...state, raw } as SilentState : null;
  } catch {
    return null;
  }
}

/** La marque de paire de CE Bring, relue sur Redis : une lecture locale aveugle la laisserait servir un Bring fini. */
async function silentPairOf(deps: BringDeps, fromUserId: string, toUserId: string, bringId: string): Promise<SilentState | null> {
  const state = parseState(await deps.cache.getStrict(silentPairKey(fromUserId, toUserId))) as SilentState | null;
  return state?.bringId === bringId ? state : null;
}

async function releaseSilentPair(deps: BringDeps, fromUserId: string, toUserId: string, bringId: string): Promise<void> {
  try {
    if (await silentPairOf(deps, fromUserId, toUserId, bringId)) await deps.cache.del(silentPairKey(fromUserId, toUserId));
  } catch (error) {
    deps.report('Bring silence not released', error);
  }
}

/**
 * L'annulation silencieuse ne retire pas la marque de paire : elle la dit ANNULÉE, jusqu'à l'échéance. Un envoi
 * ordinaire après annulation sonne de nouveau (201) ; celui de l'expéditeur tenu dans le silence reçoit un fantôme.
 */
async function cancelSilentPair(deps: BringDeps, fromUserId: string, toUserId: string, bringId: string): Promise<void> {
  try {
    const state = await silentPairOf(deps, fromUserId, toUserId, bringId);
    const seconds = state ? silenceSeconds(deps, state) : 0;
    if (state && seconds > 0) await holdSilentPair(deps, { ...state, cancelled: true }, seconds);
  } catch (error) {
    deps.report('Bring silence not released', error);
  }
}

/**
 * Le Bring FANTÔME (#24869) : ce que l'expéditeur tenu dans le silence reçoit d'un envoi après son annulation —
 * un nouvel identifiant, le quota décompté comme un vrai envoi, ses marques de silence, et rien qui sonne. Son
 * message prêt lui est rendu, et ne s'écrit que pour LUI (`unheard`, #26042).
 * Sans lui, « annuler puis renvoyer » rendait 201 à l'ordinaire et 403 dans le silence.
 */
async function phantomBring(deps: BringDeps, previous: SilentState, message?: BringMessage): Promise<BringOutcome<BringSent>> {
  const now = deps.now();
  const { day } = bringDayOf(now, await recipientTimezone(deps, previous.toUserId));
  const state: BringState = {
    bringId: randomBytes(12).toString('hex'),
    fromUserId: previous.fromUserId,
    toUserId: previous.toUserId,
    sentAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + BRING_RING_WINDOW_MS).toISOString(),
    quotaKey: quotaKeyOf(previous.fromUserId, previous.toUserId, day),
    perDay: previous.perDay,
    ...spokenIn({ message }),
    marked: true,
    phased: true,
  };
  const claimed = await claimSilentPair(deps, previous, state);
  if (claimed !== true) return claimed;
  const counted = state.perDay === null ? { remaining: null, exceeded: false } : await deps.quota.consume(state.perDay, state.quotaKey, 1);
  if (counted === null || counted.exceeded) {
    if (counted !== null && state.perDay !== null) await deps.quota.release(state.perDay, state.quotaKey);
    await restoreCancelled(deps, previous, state);
    return counted === null ? UNAVAILABLE : QUOTA;
  }
  try {
    await deps.cache.setStrict(silenceKey(state.bringId), markOf(state, true), WINDOW_SECONDS);
  } catch (error) {
    deps.report('Bring silence not kept', error);
    if (state.perDay !== null) await deps.quota.release(state.perDay, state.quotaKey);
    await restoreCancelled(deps, previous, state);
    return UNAVAILABLE;
  }
  if (message) say(deps, { bringId: state.bringId, direction: 'sent', phrase: message, fromUserId: state.fromUserId, toUserId: state.toUserId, unheard: true });
  return { ok: true, status: 201, data: sentView(state, counted.remaining) };
}

/**
 * Le fantôme RÉCLAME la marque annulée, d'un seul passage conditionnel, comme un envoi ordinaire réclame la paire :
 * deux renvois concurrents ne font qu'un Bring (201 puis 200 le même), et un blocage qui vient d'effacer la marque
 * l'emporte (403). Un Redis muet ⇒ indisponible, comme `claimPair`.
 */
async function claimSilentPair(deps: BringDeps, previous: SilentState, state: BringState): Promise<true | BringOutcome<BringSent>> {
  try {
    const key = silentPairKey(state.fromUserId, state.toUserId);
    if (typeof previous.raw === 'string' && (await deps.cache.advanceStrict(key, previous.raw, JSON.stringify(state), WINDOW_SECONDS))) return true;
    const winner = await silentPair(deps, state.fromUserId, state.toUserId);
    return winner && winner.cancelled !== true ? sameBring(deps, winner) : NOT_ALLOWED;
  } catch {
    return UNAVAILABLE;
  }
}

/** Un fantôme qui n'a pas abouti rend sa place à la marque annulée, si elle est encore la sienne. */
async function restoreCancelled(deps: BringDeps, previous: SilentState, state: BringState): Promise<void> {
  const seconds = silenceSeconds(deps, previous);
  if (typeof previous.raw !== 'string' || seconds <= 0) return;
  await deps.cache.advanceStrict(silentPairKey(state.fromUserId, state.toUserId), JSON.stringify(state), previous.raw, seconds)
    .catch((error: unknown) => deps.report('Bring silence not kept', error));
}

/**
 * L'expéditeur tenu dans le silence bloque à son tour (#24869) : à l'ordinaire, son blocage arrête le Bring qui
 * sonne et le lui dit. Ses marques se retirent, et ses appareils voient le même arrêt — sauf s'il l'avait déjà annulé.
 */
async function forgetSilence(deps: BringDeps, fromUserId: string, toUserId: string): Promise<void> {
  const state = parseState(await deps.cache.getStrict(silentPairKey(fromUserId, toUserId))) as SilentState | null;
  if (!state) return;
  await deps.cache.del(silentPairKey(fromUserId, toUserId));
  const silence = await takeSilence(deps, state.bringId, fromUserId);
  if (state.cancelled === true || !silence?.won || !silence.rang || Date.parse(state.expiresAt) <= deps.now().getTime()) return;
  announceSenderStop(deps, state.bringId, { fromUserId, toUserId });
}


const takeSilence = (deps: BringDeps, bringId: string, actorId: string): Promise<TakenSilence | null> =>
  takeSilenceMark(deps.cache, silenceKey(bringId), actorId, WINDOW_SECONDS);

/**
 * Arrêter : le destinataire (un geste) ou l'expéditeur (une annulation). Tout autre ⇒ 404, comme un id inconnu.
 * `reply` (#26024, #26042) ne vaut que du DESTINATAIRE, voyage avec l'arrêt qui a gagné et n'est rendue que retenue.
 */
export async function stopBring(deps: BringDeps, actorId: string, bringId: string, reply?: BringStopReply): Promise<BringOutcome<{ bringId: string; stopped: true; reply?: BringStopReply }>> {
  if (!BRING_ID.test(bringId)) return NOT_FOUND;
  const state = parseState(await deps.cache.get(stateKey(bringId)));
  if (!state) {
    const silence = await takeSilence(deps, bringId, actorId);
    if (!silence) return NOT_FOUND;
    if (silence.won) await cancelSilentPair(deps, silence.fromUserId, silence.toUserId, bringId);
    if (silence.won && silence.rang) announceSenderStop(deps, bringId, silence);
    return { ok: true, status: 200, data: { bringId, stopped: true } };
  }
  if (actorId !== state.toUserId && actorId !== state.fromUserId) return NOT_FOUND;

  const kept = actorId === state.toUserId
    ? await settle(deps, state, 'recipient', 'both', reply)
    : await settle(deps, state, 'sender', 'both');
  return { ok: true, status: 200, data: { bringId, stopped: true, ...(kept ? { reply: kept } : {}) } };
}

/**
 * Un blocage (de l'utilisateur, ou de son Bring) vient d'être posé par `blockerId`
 * envers `blockedId` : les Brings en vol entre eux s'arrêtent chez leur
 * destinataire, et le bloqué n'en apprend rien.
 */
export async function stopBringsOnBlock(deps: BringDeps, params: { readonly blockerId: string; readonly blockedId: string; readonly scope: 'user' | 'bring' }): Promise<void> {
  const { blockerId, blockedId, scope } = params;
  const directions: ReadonlyArray<readonly [string, string]> = scope === 'bring'
    ? [[blockedId, blockerId]]
    : [[blockedId, blockerId], [blockerId, blockedId]];

  try {
    await settleEach(deps, directions, (state) =>
      settle(deps, state, blockerId === state.toUserId ? 'recipient' : 'sender', { blockerId }));
  } finally {
    for (const [fromUserId, toUserId] of directions.filter(([from]) => from === blockerId)) {
      await forgetSilence(deps, fromUserId, toUserId).catch((error: unknown) => deps.report('Bring silence not released', error));
    }
  }
}

/**
 * « Recevoir des Bring » vient d'être écrit (#14474) : s'il est COUPÉ, chaque Bring en
 * vol VERS ce compte s'arrête sur tous ses appareils, et aucun expéditeur n'en apprend
 * rien — la coupure se sert déjà comme un niveau insuffisant (#14677). La préférence se
 * RELIT ici : une réception rouverte entre l'écriture et cette relecture n'arrête rien.
 * Un Bring dont l'envoi est en cours au même instant ne sonne pas non plus : il est
 * inscrit à l'index AVANT d'être rejugé, donc soit le rejugement voit la coupure, soit
 * ce relevé le trouve.
 */
export async function stopBringsOnReceptionCut(deps: BringDeps, toUserId: string): Promise<void> {
  if ((await receptionPrefs(deps, toUserId)).receives) return;

  const senders = await deps.recipients.senders(toUserId);
  await settleEach(deps, senders.map((fromUserId) => [fromUserId, toUserId] as const), (state) =>
    settle(deps, state, 'recipient', { blockerId: toUserId }));
}
