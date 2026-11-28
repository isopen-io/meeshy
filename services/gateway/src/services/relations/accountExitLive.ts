/**
 * QUAND UN COMPTE DEVIENT INUTILISABLE (#20805) — désactivation ou suppression par l'équipe,
 * suppression immédiate, fin de grâce —, son écoute et sa batterie s'effacent tout de suite chez
 * ceux qui les voyaient, au lieu d'y rester jusqu'à leur expiration.
 *
 * Après l'écriture, `pairAccessAmong` refuse tout lecteur d'un compte inutilisable (#20679) :
 * l'audience recalculée est vide. D'où deux temps :
 * - {@link prepareAccountExit}, AVANT l'écriture, capture qui voit l'écoute (rien n'en garde le
 *   registre) ; la batterie a le sien (`servedTo`), relu par `reconcileBatteryOfAccount` ;
 * - la fonction rendue, APRÈS l'écriture, efface l'écoute du cache, l'annonce aux seuls lecteurs
 *   capturés, et réconcilie la batterie (effacement et retrait des notifications) ; `forget`
 *   oublie en plus l'épisode de batterie, pour un départ définitif.
 *
 * Rien ne part vers qui ne voyait rien. Rien ne lève : chaque échec est rapporté, et le geste
 * qui rend le compte inutilisable n'en dépend jamais.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { captureNowPlayingAudience, clearNowPlayingFor, type NowPlayingRelayDeps } from '../nowPlaying/nowPlayingRelay';
import { nowPlayingRelayDepsOf } from '../nowPlaying/nowPlayingDeps';
import { forgetBatteryOf, reconcileBatteryOfAccount, type BatteryRelayDeps } from '../battery/batteryRelay';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import type { ServerEmitIO } from '../../socketio/serverEmit';

export type AccountExitDeps = {
  readonly nowPlaying: NowPlayingRelayDeps;
  readonly battery: BatteryRelayDeps;
  readonly report: (error: unknown) => void;
};

/** `forget` : le départ est définitif (suppression), l'épisode de batterie s'oublie aussi. */
export type AccountExitFinish = (options: { readonly forget: boolean }) => Promise<void>;

const attempt = async (deps: AccountExitDeps, step: () => Promise<void>): Promise<void> => {
  try {
    await step();
  } catch (error) {
    deps.report(error);
  }
};

export async function prepareAccountExit(deps: AccountExitDeps, userId: string): Promise<AccountExitFinish> {
  let listeners: readonly string[] = [];
  await attempt(deps, async () => {
    listeners = await captureNowPlayingAudience(deps.nowPlaying, userId);
  });
  return async ({ forget }) => {
    await attempt(deps, () => clearNowPlayingFor(deps.nowPlaying, userId, listeners));
    await attempt(deps, () => reconcileBatteryOfAccount(deps.battery, userId));
    if (forget) await attempt(deps, () => forgetBatteryOf(deps.battery, userId));
  };
}

/**
 * La forme d'un site qui ÉCRIT la sortie : capture, écriture, effacement. Une écriture qui lève
 * ne laisse rien s'effacer (le compte reste utilisable) et l'erreur remonte telle quelle.
 */
export async function withAccountExit<T>(deps: AccountExitDeps, userId: string, write: () => Promise<T>, options: { readonly forget: boolean }): Promise<T> {
  const finish = await prepareAccountExit(deps, userId);
  const written = await write();
  await finish(options);
  return written;
}

export function accountExitDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined; readonly report: (error: unknown) => void }): AccountExitDeps {
  return {
    nowPlaying: nowPlayingRelayDepsOf({ prisma: params.prisma, io: params.io }),
    battery: batteryRelayDepsOf({ prisma: params.prisma, io: params.io }),
    report: params.report,
  };
}
