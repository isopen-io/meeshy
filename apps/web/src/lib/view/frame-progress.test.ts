import { describe, expect, test } from 'bun:test';

import { mediaFraction, startFrameProgress } from './frame-progress';

/**
 * LA PROGRESSION ÉCRITE À CHAQUE IMAGE (#9702) — la barre d'un réel suivait
 * `timeupdate` (≈ 4 Hz) par pas de 1/50, donc par sauts d'une seconde sur un
 * réel d'une minute. Le pilote lit l'horloge du média à chaque image et
 * l'écrit sur une couche composée, sans passer par un état ni un rendu.
 */
function fakeFrames() {
  const pending = new Map<number, (time: number) => void>();
  let next = 1;
  return {
    schedule: (cb: (time: number) => void) => {
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    cancel: (id: number) => {
      pending.delete(id);
    },
    tick: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach((cb) => cb(0));
    },
    pending: () => pending.size,
  };
}

describe('mediaFraction', () => {
  test('borné à [0, 1], et 0 tant que la durée est inconnue', () => {
    expect(mediaFraction({ currentTime: 15, duration: 60 })).toBe(0.25);
    expect(mediaFraction({ currentTime: 70, duration: 60 })).toBe(1);
    expect(mediaFraction({ currentTime: 3, duration: Number.NaN })).toBe(0);
    expect(mediaFraction({ currentTime: 3, duration: Number.POSITIVE_INFINITY })).toBe(0);
    expect(mediaFraction({ currentTime: 3, duration: 0 })).toBe(0);
  });
});

describe('startFrameProgress', () => {
  test('écrit la fraction tout de suite, puis à chaque image', () => {
    const frames = fakeFrames();
    const media = { currentTime: 0, duration: 60 };
    const written: number[] = [];
    startFrameProgress({ media, write: (f) => written.push(f), schedule: frames.schedule, cancel: frames.cancel });
    expect(written).toEqual([0]);
    media.currentTime = 0.5;
    frames.tick();
    media.currentTime = 1;
    frames.tick();
    expect(written).toEqual([0, 0.5 / 60, 1 / 60]);
  });

  test('n’écrit pas deux fois la même valeur (média en attente de données)', () => {
    const frames = fakeFrames();
    const written: number[] = [];
    startFrameProgress({ media: { currentTime: 6, duration: 60 }, write: (f) => written.push(f), schedule: frames.schedule, cancel: frames.cancel });
    frames.tick();
    frames.tick();
    expect(written).toEqual([0.1]);
  });

  test('l’arrêt annule l’image en attente — aucune boucle ne survit à la pause', () => {
    const frames = fakeFrames();
    const stop = startFrameProgress({ media: { currentTime: 0, duration: 60 }, write: () => undefined, schedule: frames.schedule, cancel: frames.cancel });
    expect(frames.pending()).toBe(1);
    stop();
    expect(frames.pending()).toBe(0);
  });
});

describe('frameDrive — qui écrit, et à quelle cadence', () => {
  test('à l’arrêt une seule écriture, en lecture une par image, sous « réduire les animations » une par timeupdate', async () => {
    const { frameDrive } = await import('./frame-progress');
    expect(frameDrive({ playing: false, reducedMotion: false, hasFrames: true })).toBe('still');
    expect(frameDrive({ playing: true, reducedMotion: false, hasFrames: true })).toBe('frames');
    expect(frameDrive({ playing: true, reducedMotion: true, hasFrames: true })).toBe('events');
    expect(frameDrive({ playing: true, reducedMotion: false, hasFrames: false })).toBe('events');
  });
});

describe('driveMediaFrames', () => {
  test('à l’arrêt : une écriture, aucune image demandée', async () => {
    const { driveMediaFrames } = await import('./frame-progress');
    const frames = fakeFrames();
    const written: number[] = [];
    driveMediaFrames({ media: { currentTime: 30, duration: 60 }, drive: 'still', write: (f) => written.push(f), schedule: frames.schedule, cancel: frames.cancel });
    expect(written).toEqual([0.5]);
    expect(frames.pending()).toBe(0);
  });

  test('sous « réduire les animations » : aucune boucle d’images, une écriture par timeupdate, retirée à l’arrêt', async () => {
    const { driveMediaFrames } = await import('./frame-progress');
    const frames = fakeFrames();
    const target = new EventTarget();
    const media = Object.assign(target, { currentTime: 0, duration: 60 });
    const written: number[] = [];
    const stop = driveMediaFrames({ media, drive: 'events', write: (f) => written.push(f), schedule: frames.schedule, cancel: frames.cancel });
    expect(frames.pending()).toBe(0);
    media.currentTime = 15;
    target.dispatchEvent(new Event('timeupdate'));
    expect(written).toEqual([0, 0.25]);
    stop();
    media.currentTime = 30;
    target.dispatchEvent(new Event('timeupdate'));
    expect(written).toEqual([0, 0.25]);
  });

  test('en lecture : une écriture par image', async () => {
    const { driveMediaFrames } = await import('./frame-progress');
    const frames = fakeFrames();
    const media = { currentTime: 0, duration: 10 };
    const written: number[] = [];
    const stop = driveMediaFrames({ media, drive: 'frames', write: (f) => written.push(f), schedule: frames.schedule, cancel: frames.cancel });
    media.currentTime = 1;
    frames.tick();
    expect(written).toEqual([0, 0.1]);
    stop();
    expect(frames.pending()).toBe(0);
  });
});
