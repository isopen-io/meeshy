import { describe, expect, test } from 'bun:test';

import { createSpectrumReading, primeSpectrumReading, retrySpectrumOnPlay, spectrumFallbackLevel, spectrumRestLevel } from './talkie-spectrum';

const SAMPLES = [6, 22, 14] as const;

describe('le niveau du spectre sans analyseur se lit dans la forme d’onde connue (#21693)', () => {
  test('au début, il lit le premier échantillon normalisé', () => {
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: 0 })).toBe(0);
  });

  test('à la fin, il lit le dernier', () => {
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: 1 })).toBe(0.5);
  });

  test('entre deux échantillons, il interpole', () => {
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: 0.25 })).toBeCloseTo(0.5, 5);
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: 0.5 })).toBe(1);
  });

  test('sans échantillon, le niveau est nul', () => {
    expect(spectrumFallbackLevel({ samples: [], fraction: 0.5 })).toBe(0);
  });

  test('une onde plate ne rend pas NaN', () => {
    expect(spectrumFallbackLevel({ samples: [8, 8, 8], fraction: 0.3 })).toBe(0.5);
  });

  test('une fraction hors bornes est ramenée dans la piste', () => {
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: -1 })).toBe(0);
    expect(spectrumFallbackLevel({ samples: SAMPLES, fraction: 4 })).toBe(0.5);
  });
});

describe('au repos, le spectre reste visible', () => {
  test('il ne descend jamais sous le plancher de pose', () => {
    expect(spectrumRestLevel({ samples: SAMPLES, fraction: 0 })).toBe(0.5);
    expect(spectrumRestLevel({ samples: SAMPLES, fraction: 0.5 })).toBe(1);
    expect(spectrumRestLevel({ samples: [], fraction: 0 })).toBe(0.5);
  });
});

describe('le spectre écoute l’élément qui joue, ou lit la forme d’onde à sa position', () => {
  const clock = (currentTime: number, duration: number) => ({ currentTime, duration });

  test('sans analyseur, le niveau suit la position de l’élément qui joue', () => {
    const reading = createSpectrumReading({ element: clock(5, 10), samples: () => SAMPLES, acquire: () => null });
    expect(reading.level()).toBe(1);
  });

  test('avec un analyseur, le niveau vient du son lu, normalisé', () => {
    const reading = createSpectrumReading({ element: clock(5, 10), samples: () => SAMPLES, acquire: () => ({ rms: () => 1, release: () => undefined }) });
    expect(reading.level()).toBe(1);
  });

  test('un analyseur refusé n’est redemandé qu’à la lecture suivante, jamais à chaque image', () => {
    const asked: number[] = [];
    let ready = false;
    const reading = createSpectrumReading({
      element: clock(0, 10),
      samples: () => SAMPLES,
      acquire: () => {
        asked.push(1);
        return ready ? { rms: () => 0, release: () => undefined } : null;
      },
    });
    Array.from({ length: 60 }).forEach(() => reading.level());
    expect(asked).toHaveLength(1);
    ready = true;
    reading.retry();
    reading.level();
    reading.level();
    expect(asked).toHaveLength(2);
  });

  test('relâcher libère l’analyseur acquis', () => {
    const released: string[] = [];
    const reading = createSpectrumReading({ element: clock(0, 10), samples: () => SAMPLES, acquire: () => ({ rms: () => 0, release: () => released.push('x') }) });
    reading.level();
    reading.release();
    expect(released).toEqual(['x']);
  });

  test('sans élément, le niveau est nul et rien n’est demandé', () => {
    const reading = createSpectrumReading({ element: null, samples: () => SAMPLES, acquire: () => { throw new Error('jamais'); } });
    expect(reading.level()).toBe(0);
  });
});

describe('l’analyseur se retente à chaque lecture, et le contexte se reprend dans le geste', () => {
  const refusingOnce = () => {
    const asked: number[] = [];
    const reading = createSpectrumReading({ element: { currentTime: 0, duration: 10 }, samples: () => SAMPLES, acquire: () => (asked.push(1), null) });
    reading.level();
    reading.level();
    return { asked, reading };
  };

  test('un nouveau « play » de l’élément autorise un nouvel essai', () => {
    const { asked, reading } = refusingOnce();
    const element = new EventTarget();
    const unbind = retrySpectrumOnPlay(element, reading);
    element.dispatchEvent(new Event('play'));
    reading.level();
    expect(asked).toHaveLength(2);
    unbind();
    element.dispatchEvent(new Event('play'));
    reading.level();
    expect(asked).toHaveLength(2);
  });

  test('le geste lecture reprend le contexte, puis retente l’analyseur une fois le contexte repris', async () => {
    const { asked, reading } = refusingOnce();
    const calls: string[] = [];
    await primeSpectrumReading({ reading, resume: async () => void calls.push('resume') });
    reading.level();
    expect(calls).toEqual(['resume']);
    expect(asked).toHaveLength(2);
  });
});
