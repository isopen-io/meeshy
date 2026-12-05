import { describe, expect, test } from 'bun:test';

import { spectrumFallbackLevel, spectrumRestLevel } from './talkie-spectrum';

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
