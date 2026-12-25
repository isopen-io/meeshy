/**
 * QUAND UN COMPTE DEVIENT INUTILISABLE (#20805) — désactivation ou suppression par l'équipe,
 * suppression immédiate, fin de grâce —, son écoute et sa batterie s'effacent tout de suite chez
 * ceux qui les voyaient, au lieu d'y rester jusqu'à leur expiration. Son injoignabilité, son
 * inactivité, son appel en cours et sa chute aussi (#20832) : chacun garde le registre de ses
 * lecteurs servis, relu par `reconcile*OfAccount`, et l'effacement part AVANT la purge des liens,
 * qui fermerait toute réconciliation ultérieure.
 *
 * Après l'écriture, `pairAccessAmong` refuse tout lecteur d'un compte inutilisable (#20679) :
 * l'audience recalculée est vide. D'où deux temps :
 * - {@link prepareAccountExit}, AVANT l'écriture, capture qui voit l'écoute (rien n'en garde le
 *   registre) ; la batterie a le sien (`servedTo`), relu par `reconcileBatteryOfAccount` ;
 * - la fonction rendue, APRÈS l'écriture, efface l'écoute du cache, l'annonce aux seuls lecteurs
 *   capturés, et réconcilie la batterie (effacement et retrait des notifications) ; `forget`
 *   oublie en plus l'épisode de batterie, pour un départ définitif.
 *
 * Rien ne part vers qui ne voyait rien. La fin s'exécute APRÈS la révocation des sessions du
 * compte, sans quoi une socket encore ouverte rangerait de nouveau une écoute ou un relevé. Rien ne lève : chaque échec est rapporté, et le geste
 * qui rend le compte inutilisable n'en dépend jamais.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { captureNowPlayingAudience, clearNowPlayingFor, hasNowPlaying, type NowPlayingRelayDeps } from '../nowPlaying/nowPlayingRelay';
import { nowPlayingRelayDepsOf } from '../nowPlaying/nowPlayingDeps';
import { forgetBatteryOf, reconcileBatteryOfAccount, type BatteryRelayDeps } from '../battery/batteryRelay';
import { deviceStateRelaysOf } from '../deviceState/deviceStateRelays';
import { sharedFormerEmitters, type FormerEmitters } from '../battery/batteryAccess';
import { forgetPhoneReachabilityOf, reconcilePhoneReachabilityOfAccount, type PhoneReachabilityRelayDeps } from '../phoneReachability/phoneReachabilityRelay';
import { reconcileInactivityOfAccount, type InactivityRelayDeps } from '../inactivityCheck/inactivityRelay';
import { reconcilePhoneCallOfAccount, type PhoneCallRelayDeps } from '../phoneCall/phoneCallRelay';
import { reconcileFallOfAccount, type FallRelayDeps } from '../fallDetection/fallRelay';
import { reconcileLocalTimeOfAccount, type LocalTimeRelayDeps } from '../localTime/localTimeRelay';
import { reconcileSleepOfAccount, type SleepRelayDeps } from '../sleep/sleepRelay';
import { reconcileMotionOfAccount, type MotionRelayDeps } from '../motion/motionRelay';
import { reconcileBloodDistancesOfAccount, type BloodDistanceDeps } from '../bloodDistance/bloodDistanceRelay';
import { reconcileUnwellOfAccount, type UnwellRelayDeps } from '../unwell/unwellRelay';
import { reconcileActivityOfAccount, type ActivityRelayDeps } from '../activity/activityRelay';
import { redisLocationKnownKv } from '../locationAsk/locationAskDeps';
import { forgetKnownPositionsOf, type LocationKnownKv } from '../locationAsk/locationKnownStore';
import { forgetCallAvailabilityOf, reconcileCallAvailabilityOfAccount, type CallAvailabilityRelayDeps } from '../callAvailability/callAvailabilityRelay';
import type { ServerEmitIO } from '../../socketio/serverEmit';

export type AccountExitDeps = {
  readonly nowPlaying: NowPlayingRelayDeps;
  readonly battery: BatteryRelayDeps;
  readonly phoneReachability: PhoneReachabilityRelayDeps;
  readonly inactivity: InactivityRelayDeps;
  readonly phoneCall: PhoneCallRelayDeps;
  readonly fall: FallRelayDeps;
  /** L'heure locale (#18739) ; absente, rien ne s'efface de ce côté. */
  readonly localTime?: LocalTimeRelayDeps;
  /** Le sommeil déduit (#18740) ; absent, rien ne s'efface de ce côté. */
  readonly sleep?: SleepRelayDeps;
  /** Le mode de déplacement (#18742) ; absent, rien ne s'efface de ce côté. */
  readonly motion?: MotionRelayDeps;
  /** La distance d'un Sang (#18752) ; absente, rien ne s'efface de ce côté. */
  readonly bloodDistance?: BloodDistanceDeps;
  /** Le malaise déclaré (#18749) ; absent, rien ne s'efface de ce côté. */
  readonly unwell?: UnwellRelayDeps;
  /** Les pas du jour (#18750) ; absents, rien ne s'efface de ce côté. */
  readonly activity?: ActivityRelayDeps;
  /** « Dispo pour un appel » (#18743) ; absent, rien ne s'efface de ce côté. */
  readonly callAvailability?: CallAvailabilityRelayDeps;
  /** La dernière position connue de « Tu es où ? » (#23174) ; absente, rien ne s'efface de ce côté. */
  readonly locationKnown?: LocationKnownKv;
  readonly report: (error: unknown) => void;
};

/**
 * `forget` : le départ est définitif (suppression), l'épisode de batterie s'oublie aussi. `formerEmitters` : la
 * lecture des émetteurs possibles que l'appelant partage avec ce qui suit la sortie (#20973) ; sinon la fin en lit une.
 */
export type AccountExitFinish = (options: { readonly forget: boolean; readonly formerEmitters?: FormerEmitters }) => Promise<void>;

/** Rend `true` quand l'étape a abouti ; un échec est rapporté, jamais levé. */
const attempt = async (deps: AccountExitDeps, step: () => Promise<void>): Promise<boolean> => {
  try {
    await step();
    return true;
  } catch (error) {
    deps.report(error);
    return false;
  }
};

export async function prepareAccountExit(deps: AccountExitDeps, userId: string): Promise<AccountExitFinish> {
  let readerIds: readonly string[] = [];
  let hadListening = false;
  await attempt(deps, async () => {
    hadListening = await hasNowPlaying(deps.nowPlaying, userId);
  });
  await attempt(deps, async () => {
    readerIds = await captureNowPlayingAudience(deps.nowPlaying, userId);
  });
  return async ({ forget, formerEmitters }) => {
    await attempt(deps, () => clearNowPlayingFor(deps.nowPlaying, userId, { readerIds, hadListening }));
    // #20973 — une seule énumération des émetteurs possibles, partagée par les cinq relais.
    const shared = { formerEmitters: formerEmitters ?? sharedFormerEmitters(deps.battery.prisma, userId) };
    await attempt(deps, () => reconcileBatteryOfAccount(deps.battery, userId, shared));
    const reachabilitySettled = await attempt(deps, () => reconcilePhoneReachabilityOfAccount(deps.phoneReachability, userId, shared));
    await attempt(deps, () => reconcileInactivityOfAccount(deps.inactivity, userId, shared));
    await attempt(deps, () => reconcilePhoneCallOfAccount(deps.phoneCall, userId, shared));
    await attempt(deps, () => reconcileFallOfAccount(deps.fall, userId, shared));
    const localTime = deps.localTime;
    if (localTime) await attempt(deps, () => reconcileLocalTimeOfAccount(localTime, userId));
    const sleep = deps.sleep;
    if (sleep) await attempt(deps, () => reconcileSleepOfAccount(sleep, userId));
    const motion = deps.motion;
    if (motion) await attempt(deps, () => reconcileMotionOfAccount(motion, userId));
    const bloodDistance = deps.bloodDistance;
    if (bloodDistance) await attempt(deps, () => reconcileBloodDistancesOfAccount(bloodDistance, userId));
    const unwell = deps.unwell;
    if (unwell) await attempt(deps, () => reconcileUnwellOfAccount(unwell, userId, shared));
    const activity = deps.activity;
    if (activity) await attempt(deps, () => reconcileActivityOfAccount(activity, userId, shared));
    const callAvailability = deps.callAvailability;
    if (callAvailability) await attempt(deps, () => reconcileCallAvailabilityOfAccount(callAvailability, userId));
    if (!forget) return;
    await attempt(deps, () => forgetBatteryOf(deps.battery, userId));
    if (callAvailability) await attempt(deps, () => forgetCallAvailabilityOf(callAvailability, userId));
    const locationKnown = deps.locationKnown;
    if (locationKnown) await attempt(deps, () => forgetKnownPositionsOf(locationKnown, userId));
    // Une réconciliation ratée garde le registre et la surveillance : le balayage soldera les lecteurs.
    if (reachabilitySettled) await attempt(deps, () => forgetPhoneReachabilityOf(deps.phoneReachability, userId));
  };
}

/**
 * La forme d'un site qui ÉCRIT la sortie : capture, écriture, puis `afterWrite` (la révocation des
 * sessions : une socket encore ouverte rangerait un nouvel état après l'effacement), puis
 * l'effacement. Une écriture qui lève ne laisse rien s'effacer (le compte reste utilisable) et
 * l'erreur remonte telle quelle.
 */
export async function withAccountExit<T>(
  deps: AccountExitDeps,
  userId: string,
  steps: { readonly write: () => Promise<T>; readonly afterWrite?: () => Promise<void>; readonly forget: boolean },
): Promise<T> {
  const finish = await prepareAccountExit(deps, userId);
  const written = await steps.write();
  if (steps.afterWrite) await attempt(deps, steps.afterWrite);
  await finish({ forget: steps.forget });
  return written;
}

export function accountExitDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined; readonly report: (error: unknown) => void }): AccountExitDeps {
  const relays = deviceStateRelaysOf({ prisma: params.prisma, io: params.io });
  return {
    nowPlaying: nowPlayingRelayDepsOf({ prisma: params.prisma, io: params.io }),
    battery: relays.battery,
    phoneReachability: relays.phoneReachability,
    inactivity: relays.inactivity,
    phoneCall: relays.phoneCall,
    fall: relays.fall,
    localTime: relays.localTime,
    sleep: relays.sleep,
    motion: relays.motion,
    bloodDistance: relays.bloodDistance,
    unwell: relays.unwell,
    activity: relays.activity,
    callAvailability: relays.callAvailability,
    locationKnown: redisLocationKnownKv,
    report: params.report,
  };
}
