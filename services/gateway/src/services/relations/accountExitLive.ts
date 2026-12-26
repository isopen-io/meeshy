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
import { forgetBatteryOf } from '../battery/batteryRelay';
import { deviceStateRelaysOf } from '../deviceState/deviceStateRelays';
import { deviceStateReconciliations, type DeviceStateRelays } from '../deviceState/deviceStates';
import { sharedFormerEmitters, type FormerEmitters } from '../battery/batteryAccess';
import { forgetPhoneReachabilityOf } from '../phoneReachability/phoneReachabilityRelay';
import { redisLocationKnownKv } from '../locationAsk/locationAskDeps';
import { forgetKnownPositionsOf, type LocationKnownKv } from '../locationAsk/locationKnownStore';
import { forgetCallAvailabilityOf } from '../callAvailability/callAvailabilityRelay';
import type { ServerEmitIO } from '../../socketio/serverEmit';

type AlwaysAtExit = 'battery' | 'phoneReachability' | 'inactivity' | 'phoneCall' | 'fall';

/** Les relais de la table des états de téléphone ; un état dont le relais n'est pas remis n'efface rien de son côté. */
export type AccountExitDeps = Pick<DeviceStateRelays, AlwaysAtExit> & Partial<Omit<DeviceStateRelays, AlwaysAtExit>> & {
  readonly nowPlaying: NowPlayingRelayDeps;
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
    const shared = { formerEmitters: formerEmitters ?? sharedFormerEmitters(deps.battery.prisma, userId) };
    const unsettled = new Set<string>();
    for (const { name, run } of deviceStateReconciliations(deps, userId, shared)) {
      if (!(await attempt(deps, run))) unsettled.add(name);
    }
    if (!forget) return;
    await attempt(deps, () => forgetBatteryOf(deps.battery, userId));
    const callAvailability = deps.callAvailability;
    if (callAvailability) await attempt(deps, () => forgetCallAvailabilityOf(callAvailability, userId));
    const locationKnown = deps.locationKnown;
    if (locationKnown) await attempt(deps, () => forgetKnownPositionsOf(locationKnown, userId));
    // Une réconciliation ratée garde le registre et la surveillance : le balayage soldera les lecteurs.
    if (!unsettled.has('phoneReachability')) await attempt(deps, () => forgetPhoneReachabilityOf(deps.phoneReachability, userId));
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
  return {
    ...deviceStateRelaysOf({ prisma: params.prisma, io: params.io }),
    nowPlaying: nowPlayingRelayDepsOf({ prisma: params.prisma, io: params.io }),
    locationKnown: redisLocationKnownKv,
    report: params.report,
  };
}
