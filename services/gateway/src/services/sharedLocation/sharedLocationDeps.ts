/**
 * Le câblage du relais du partage temporaire de position (#14109, #16980) : le magasin
 * Redis strict du processus, l'horloge, et la porte d'émission. Les routes qui changent un
 * lien ou un blocage rejouent la projection de la paire par
 * {@link refreshSharedLocationAfter} : un échec n'arrête jamais le geste, il est
 * seulement journalisé (sans charge).
 */
import { refreshInactivityServedAfter } from '../inactivityCheck/inactivityDeps';
import { refreshMotionAfterVeil } from '../motion/motionDeps';
import { refreshBloodDistancesAroundOf } from '../bloodDistance/bloodDistanceDeps';
import { refreshCallAvailabilityAfterGhost } from '../callAvailability/callAvailabilityDeps';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getCacheStore } from '../CacheStore';
import { getPushNotificationService } from '../PushNotificationService';
import { buildLocationShareEndedPush } from '../notifications/liveActivityApns';
import { liveActivityTokenIsDead } from '../pushFailureClassification';
import { purgeSharedLocationLiveActivityTokens, sharedLocationArrivalPusherOf, sharedLocationEndPusherOf, type SharedLocationEndPush } from './sharedLocationLiveActivity';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { sharedLocationNoticesOf } from './sharedLocationNotices';
import type { SharedLocationRequestDeps } from './sharedLocationRequest';
import type { LocationGhostState } from '@meeshy/shared/types/shared-location';
import { ghostEntryForgetAudience, setLocationGhost } from './locationGhost';
import { forgetKnownPositionsAfterGhostOf, settleKnownPositionsAfter } from '../locationAsk/locationAskDeps';
import { exportSharedLocationEnds, type SharedLocationEnd } from './sharedLocationEnds';
import { lazySharedLocationCache as lazyCache } from './sharedLocationLazyCache';
import { refreshBatteryForReaders } from '../battery/batteryDeps';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { forgetSharedLocationBetween, forgetSharedLocationFor, type SharedLocationForgetDeps } from './sharedLocationForget';
import {
  captureSharedLocationAccess,
  endSharedLocationOfAccount,
  refreshSharedLocationBetween,
  type SharedLocationIo,
  type SharedLocationPairAccess,
  type SharedLocationRelayDeps,
} from './sharedLocationRelay';
import { captureSharedLocationAround, refreshSharedLocationAround } from './sharedLocationAround';

const logger = enhancedLogger.child({ module: 'SharedLocationDeps' });

/** Un rejeu de batterie raté se journalise sans charge ; la batterie se recale au relevé suivant. */
const reportBattery = (error: unknown): void => logger.warn('[shared-location] battery not refreshed', { error: error instanceof Error ? error.message : 'unknown' });

/** Le service de notification est résolu à l'usage : le registre peut se remplir après le câblage des sockets. */
export const noticesParams = (prisma: PrismaClient) => ({
  prisma,
  notifications: getSharedNotificationService() ?? null,
  claim: (key: string, ttlSeconds: number) => getCacheStore().setnx(key, '1', ttlSeconds),
  release: (key: string) => getCacheStore().del(key),
});

const endLogger = enhancedLogger.child({ module: 'SharedLocationEndPush' });

/** Les deux poussées de fin (#19463), par le service de push du processus ; un échec est rendu, jamais levé. */
const endPushOf = (prisma: PrismaClient): SharedLocationEndPush => ({
  silent: async (readerId, data) => {
    await getPushNotificationService(prisma).sendToUser(buildLocationShareEndedPush(readerId, data));
  },
  liveActivityEnd: async (target, state) => {
    await getPushNotificationService(prisma).sendLiveActivityEnd(target, state);
  },
  liveActivityUpdate: async (target, state, options) => ({
    tokenDead: liveActivityTokenIsDead(await getPushNotificationService(prisma).sendLiveActivityUpdate(target, state, options)),
  }),
});

/**
 * Le câblage du relais : chaque fin servie part aussi hors de l'app (#19463), sans être
 * attendue — la poussée ne retarde ni ne fait échouer l'arrêt ; sa panne est journalisée sans charge.
 */
export function sharedLocationRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: SharedLocationIo | undefined }): SharedLocationRelayDeps {
  const now = (): number => Date.now();
  const pushDeps = {
    cache: lazyCache,
    push: endPushOf(params.prisma),
    now,
    report: (error: unknown) => endLogger.warn('shared location live activity push failed', { error: error instanceof Error ? error.message : 'unknown' }),
  };
  return {
    prisma: params.prisma,
    cache: lazyCache,
    io: params.io,
    now,
    ended: sharedLocationEndPusherOf(pushDeps),
    arrivalServed: sharedLocationArrivalPusherOf(pushDeps),
    notifyStarted: (notices) => sharedLocationNoticesOf(noticesParams(params.prisma)).started(notices),
    refreshBattery: (emitterId, readerIds) => refreshBatteryForReaders({ ...params, report: reportBattery }, emitterId, readerIds),
    report: (error) => logger.warn('[shared-location] holder not noted', { error: error instanceof Error ? error.message : 'unknown' }),
  };
}

/**
 * La demande de prolonger ou de refaire un partage (#19204) : le plafond est un `SET NX EX` du
 * cache partagé (son repli mémoire, en panne, garde le plafond dans le processus) ; la
 * notification passe par le service résolu à l'usage.
 */
export function sharedLocationRequestDepsOf(params: { readonly prisma: PrismaClient; readonly io: SharedLocationIo | undefined }): SharedLocationRequestDeps {
  return {
    prisma: params.prisma,
    io: params.io,
    now: () => Date.now(),
    claim: (key, ttlSeconds) => getCacheStore().setnx(key, '1', ttlSeconds),
    notify: (notice) => sharedLocationNoticesOf(noticesParams(params.prisma)).requested(notice),
  };
}

type RefreshParams = { readonly prisma: PrismaClient; readonly io: SharedLocationIo | undefined; readonly report: (error: unknown) => void };

/** L'oubli (#24979) : le magasin STRICT du partage (ensembles atomiques, aucun repli mémoire), l'horloge et la porte d'émission. */
export function sharedLocationForgetDepsOf(params: RefreshParams): SharedLocationForgetDeps {
  return {
    store: lazyCache,
    io: params.io,
    now: () => Date.now(),
    report: params.report,
  };
}

/**
 * Le blocage et la baisse de cercle (#24979) : chacun des deux oublie d'abord ce qu'il tenait de
 * l'autre, AVANT {@link refreshSharedLocationAfter}, qui ressert ce que le nouveau lien permet.
 * L'auteur l'apprend en direct ; l'autre au rattrapage, sans événement (RG-07). Ne lève jamais.
 */
export async function forgetSharedLocationBefore(params: RefreshParams, pair: { readonly actorId: string; readonly otherId: string }): Promise<void> {
  try {
    await forgetSharedLocationBetween(sharedLocationForgetDepsOf(params), pair);
  } catch (error) {
    params.report(error);
  }
}

/**
 * À appeler AVANT une baisse ou un blocage ; le résultat se passe ensuite à
 * {@link refreshSharedLocationAfter} (`before`). Une lecture ratée rend une capture
 * vide : rien ne sera effacé, jamais un effacement vers qui ne voyait rien.
 */
export async function captureSharedLocationBefore(params: RefreshParams, pair: { readonly userA: string; readonly userB: string }): Promise<SharedLocationPairAccess> {
  try {
    return await captureSharedLocationAccess(sharedLocationRelayDepsOf(params), pair);
  } catch (error) {
    params.report(error);
    return new Map();
  }
}

export async function refreshSharedLocationAfter(
  params: RefreshParams,
  pair: { readonly userA: string; readonly userB: string; readonly before?: SharedLocationPairAccess },
): Promise<void> {
  try {
    await refreshSharedLocationBetween(sharedLocationRelayDepsOf(params), pair);
  } catch (error) {
    params.report(error);
  }
  // #23174 — la dernière position connue que la paire ne peut plus porter s'efface au geste.
  await settleKnownPositionsAfter(params, pair);
}

/**
 * Un rôle ou une date de naissance réécrite par l'administration change ce que la
 * loi ouvre entre le compte et ses paires (#17164) : capture l'accès AVANT
 * l'écriture, et la fonction rendue rejoue chaque paire APRÈS. Ne lève jamais :
 * une capture en panne rend une fin vide, un rejeu en panne est rapporté — le
 * geste d'administration ne doit jamais échouer pour la position.
 */
export async function prepareSharedLocationRefresh(params: RefreshParams, userId: string): Promise<() => Promise<void>> {
  let before: SharedLocationPairAccess;
  try {
    before = await captureSharedLocationAround(sharedLocationRelayDepsOf(params), userId);
  } catch (error) {
    params.report(error);
    return async () => undefined;
  }
  return async () => {
    try {
      await refreshSharedLocationAround(sharedLocationRelayDepsOf(params), userId, before);
    } catch (error) {
      params.report(error);
    }
  };
}

/**
 * Un compte désactivé, supprimé ou purgé ne partage plus (#16987) : son partage s'arrête
 * et ceux qui le voyaient reçoivent la fin. Avec `forget` (la purge), ses clés sans durée
 * de vie partent aussi. À appeler APRÈS l'écriture du compte ; un échec n'arrête jamais le
 * geste, il est journalisé (le partage échoit de lui-même à son terme, au plus 8 h). La purge
 * efface aussi les jetons d'Activité en direct que le compte tenait comme lecteur (#19463).
 */
export async function endSharedLocationAfter(params: RefreshParams, accountId: string, options: { readonly forget: boolean }): Promise<void> {
  try {
    const ack = await endSharedLocationOfAccount(sharedLocationRelayDepsOf(params), accountId, options);
    if (!ack.success) params.report(new Error(`shared location of ${accountId} not ended`));
    if (ack.success && options.forget) await purgeSharedLocationLiveActivityTokens(lazyCache, accountId);
  } catch (error) {
    params.report(error);
  }
}

/**
 * L'export RGPD (#19202) : les fins de mes partages récents, gardées un jour. Le magasin en
 * panne rend une liste vide et le signale : l'export ne s'arrête pas pour une donnée éphémère.
 */
export async function exportSharedLocationEndsOf(userId: string, report: (error: unknown) => void): Promise<readonly SharedLocationEnd[]> {
  try {
    return await exportSharedLocationEnds(lazyCache, userId, Date.now());
  } catch (error) {
    report(error);
    return [];
  }
}

/**
 * Règle le fantôme global (#19203) et y fait suivre le partage temporaire en cours. La sortie
 * est fail-closed et lève si le partage ne peut pas être retenu ; l'entrée et la batterie ne
 * lèvent jamais après l'écriture du compte (`setLocationGhost`).
 */
export async function setLocationGhostAfter(params: RefreshParams, userId: string, ghost: boolean): Promise<LocationGhostState> {
  // #24979 — à l'entrée, chaque ami ou collègue de l'équipe (#24988) qui détient une trace l'oublie, sauf le Sang qui tient le verrou (#25222) ; la sortie ne la rend pas.
  const forgotten = async (emitterId: string): Promise<void> => {
    await forgetSharedLocationFor(sharedLocationForgetDepsOf(params), { emitterId, readerIds: await ghostEntryForgetAudience(params.prisma, emitterId) });
  };
  const state = await setLocationGhost({ db: params.prisma, relay: sharedLocationRelayDepsOf(params), report: params.report, forgotten }, userId, ghost);
  // #23174 — l'entrée en fantôme efface les dernières positions connues laissées : la sortie ne les fait pas revenir.
  if (state.ghost) await forgetKnownPositionsAfterGhostOf(params, userId);
  // #18738 — la dernière position servie dans une alerte d'inactivité suit le fantôme.
  await refreshInactivityServedAfter(params, userId);
  // #18742 — le mode de déplacement suit le voile de la position.
  await refreshMotionAfterVeil(params, userId);
  // #18752 — la distance d'un Sang suit le voile de la position, dans les deux sens.
  await refreshBloodDistancesAroundOf(params, userId);
  // #18743 — « dispo pour un appel » se tait en fantôme, et revient à sa sortie.
  await refreshCallAvailabilityAfterGhost(params, userId);
  return state;
}
