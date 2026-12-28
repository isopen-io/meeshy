import os from 'os';

/**
 * COMBIEN DE ffmpeg ET DE ffprobe TOURNENT ENSEMBLE. Vingt pièces reçues à la fois lançaient vingt processus : sur
 * quatre cœurs, chacun s'étirait au-delà de son délai et tous échouaient. Chacun prend une place avant de partir, dans
 * l'ordre d'arrivée, et son délai ne court qu'à partir de là.
 *
 * Deux files : un encodage vidéo dure des minutes, un vocal une seconde ; le second n'attend jamais le premier.
 */
type Places = <T>(job: () => Promise<T>) => Promise<T>;

function concurrentPlaces(limit: () => number): Places {
  const waiting: Array<() => void> = [];
  const taken = { count: 0 };
  const giveBack = (): void => {
    taken.count -= 1;
    while (waiting.length > 0 && taken.count < limit()) {
      taken.count += 1;
      waiting.shift()?.();
    }
  };
  return async (job) => {
    if (taken.count < limit()) taken.count += 1;
    else await new Promise<void>((resolve) => { waiting.push(resolve); });
    try {
      return await job();
    } finally {
      giveBack();
    }
  };
}

function placesFrom(variable: string, fallback: number): number {
  const asked = Number(process.env[variable]);
  return Number.isInteger(asked) && asked > 0 ? asked : fallback;
}

/** Une place par cœur, moins un : le dernier reste aux requêtes. */
export const withFfmpegPlace: Places = concurrentPlaces(() => placesFrom('FFMPEG_CONCURRENCY', Math.max(2, os.availableParallelism() - 1)));

/** Un encodage vidéo occupe déjà tous les cœurs : deux, pour qu'une vidéo courte passe à côté d'une longue. */
export const withVideoPlace: Places = concurrentPlaces(() => placesFrom('FFMPEG_VIDEO_CONCURRENCY', 2));
