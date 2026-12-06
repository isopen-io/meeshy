import type { GameBlock, GameMission } from '@meeshy/shared/types/game';

import { gameBlockWithExtrasFixture, gameFactsFixture } from './game-fixture';

/**
 * L'ACTE QUI AVANCE EN DÉMONSTRATION (#19761) — la mesure de la pastille de #17367 ne se fait que si un envoi fait
 * vraiment avancer un acte. En production, la passerelle compte le geste, puis pousse `game:missions-updated`, et le
 * client relit la progression. La source `fixtures` n'a ni passerelle ni socket. Ce module rejoue donc les deux
 * maillons côté démonstration : chaque envoi fait avancer le premier acte inachevé, puis la progression se relit par
 * le même `applyGameMissionsUpdated` que l'événement réel. Le bloc est rebâti par la loi partagée, jamais retouché.
 *
 * Armé par un gate seulement (`meeshy.fixtures.actAdvance`, même mécanique que `meeshy.fixtures.gameLong`) : la
 * démonstration ordinaire, ses captures et ses témoins ne bougent pas. Chargé à la demande depuis la branche
 * `fixtures` : un dist `VITE_DATA_SOURCE=gateway` ne le porte pas (`check-gateway-build.mjs`).
 */
export const ACT_ADVANCE_FLAG = 'meeshy.fixtures.actAdvance';

/** Le délai entre l'accusé d'envoi et `game:missions-updated`, de l'ordre de ce que la passerelle met à compter. */
export const ACT_ADVANCE_ECHO_MS = 180;

const counted = { sends: 0 };

type FlagStorage = Pick<Storage, 'getItem'>;

const pageStorage = (): FlagStorage | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

export function actAdvanceArmed(storage: FlagStorage | undefined = pageStorage()): boolean {
  try {
    return storage?.getItem(ACT_ADVANCE_FLAG) === '1';
  } catch {
    return false;
  }
}

export const sendsCounted = (): number => counted.sends;

/** Un envoi parti : il compte, sous drapeau seulement. */
export function stepActAdvanceOnSend(armed: boolean = actAdvanceArmed()): void {
  if (armed) counted.sends += 1;
}

/** TÉMOIN SEUL. */
export function resetActAdvanceSendsForTests(): void {
  counted.sends = 0;
}

const unfinished = (mission: GameMission): boolean => mission.completedAt === null && mission.progress < mission.target;

/** `sends` envois répartis dans l'ordre du jour : chacun fait avancer le premier acte inachevé, jusqu'à sa cible. */
export function missionsAfterSends(missions: readonly GameMission[], sends: number): GameMission[] {
  return missions.reduce<{ readonly left: number; readonly done: GameMission[] }>(
    ({ left, done }, mission) => {
      if (left === 0 || !unfinished(mission)) return { left, done: [...done, mission] };
      const taken = Math.min(left, mission.target - mission.progress);
      return { left: left - taken, done: [...done, { ...mission, progress: mission.progress + taken }] };
    },
    { left: sends, done: [] },
  ).done;
}

/** Le bloc que la démonstration sert : avancé par les envois sous drapeau, ordinaire sinon. */
export function fixtureGameBlock(armed: boolean = actAdvanceArmed()): GameBlock {
  return armed ? gameBlockAfterSends() : gameBlockWithExtrasFixture();
}

/** Le bloc de démonstration après `sends` envois, rebâti par la loi partagée. */
export function gameBlockAfterSends(sends: number = counted.sends): GameBlock {
  if (sends === 0) return gameBlockWithExtrasFixture();
  return gameBlockWithExtrasFixture({ missions: missionsAfterSends(gameFactsFixture().missions, sends) });
}

/**
 * L'écho de l'envoi : l'acte avance, puis la progression se relit comme sur `game:missions-updated`. Rien sans drapeau.
 */
export function echoSendToGame(armed: boolean = actAdvanceArmed()): void {
  if (!armed) return;
  stepActAdvanceOnSend(true);
  setTimeout(() => {
    void Promise.all([import('./query-client'), import('./game-state-live')]).then(([{ appQueryClient }, { applyGameMissionsUpdated }]) =>
      applyGameMissionsUpdated(appQueryClient),
    );
  }, ACT_ADVANCE_ECHO_MS);
}
