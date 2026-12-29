import { describe, expect, test } from 'bun:test';

import {
  BACKGROUND_ENVELOPE_FADE_IN_MS,
  BACKGROUND_ENVELOPE_FADE_OUT_MS,
  BACKGROUND_ENVELOPE_FLOOR_FRACTION,
  BACKGROUND_ENVELOPE_TAIL_FRACTION,
  backgroundEnvelopeVolume,
} from './background-envelope';

/**
 * L'ENVELOPPE DU SON DE FOND (#6923) — miroir de
 * `ReaderAudioMixer.applyDefaultBackgroundEnvelope` (iOS) : 30 % → 100 %
 * sur 1,2 s depuis `startOffsetMs`, puis 100 % → 5 % sur les 0,5 dernières
 * secondes de la diapositive. Loi PURE : l'écoulé (horloge de lecture,
 * gelée en pause) en entrée, le volume à poser en sortie — aucun élément,
 * aucun `AudioContext`.
 */
describe('backgroundEnvelopeVolume — les constantes miroir iOS', () => {
  test('plancher 0,30, queue 0,05, entrée 1,2 s, sortie 0,5 s', () => {
    expect(BACKGROUND_ENVELOPE_FLOOR_FRACTION).toBe(0.3);
    expect(BACKGROUND_ENVELOPE_TAIL_FRACTION).toBe(0.05);
    expect(BACKGROUND_ENVELOPE_FADE_IN_MS).toBe(1200);
    expect(BACKGROUND_ENVELOPE_FADE_OUT_MS).toBe(500);
  });
});

describe('backgroundEnvelopeVolume — fondu d’entrée', () => {
  test('à startOffsetMs, le volume est au plancher 0,30 × target', () => {
    expect(backgroundEnvelopeVolume(2000, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.24, 10);
    expect(backgroundEnvelopeVolume(0, { target: 1, startOffsetMs: 0 })).toBeCloseTo(0.3, 10);
  });

  test('avant startOffsetMs, le volume tient au plancher (posé dès le montage)', () => {
    expect(backgroundEnvelopeVolume(0, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.24, 10);
    expect(backgroundEnvelopeVolume(1999, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.24, 10);
  });

  test('à startOffsetMs + 1,2 s, le volume atteint target', () => {
    expect(backgroundEnvelopeVolume(3200, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.8, 10);
    expect(backgroundEnvelopeVolume(1200, { target: 1, startOffsetMs: 0 })).toBeCloseTo(1, 10);
  });

  test('entre les deux, l’interpolation est LINÉAIRE', () => {
    // Moitié de l’entrée : plancher + moitié de l’écart plancher → target.
    expect(backgroundEnvelopeVolume(2600, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.52, 10);
    // Quart de l’entrée.
    expect(backgroundEnvelopeVolume(2300, { target: 0.8, startOffsetMs: 2000 })).toBeCloseTo(0.38, 10);
    // Trois quarts de l’entrée, target 1.
    expect(backgroundEnvelopeVolume(900, { target: 1, startOffsetMs: 0 })).toBeCloseTo(0.825, 10);
  });

  test('après l’entrée, le volume tient target tant que la sortie n’a pas commencé', () => {
    expect(backgroundEnvelopeVolume(2000, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(1, 10);
    expect(backgroundEnvelopeVolume(4499, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(1, 10);
  });
});

describe('backgroundEnvelopeVolume — fondu de sortie', () => {
  test('à durée − 0,5 s, le volume est encore target ; à durée, il est à 0,05 × target', () => {
    expect(backgroundEnvelopeVolume(4500, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(1, 10);
    expect(backgroundEnvelopeVolume(5000, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.05, 10);
    expect(backgroundEnvelopeVolume(5000, { target: 0.8, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.04, 10);
  });

  test('entre les deux, l’interpolation est LINÉAIRE vers la queue', () => {
    // Moitié de la sortie.
    expect(backgroundEnvelopeVolume(4750, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.525, 10);
    expect(backgroundEnvelopeVolume(4750, { target: 0.8, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.42, 10);
    // Quart de la sortie.
    expect(backgroundEnvelopeVolume(4625, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.7625, 10);
  });

  test('au-delà de la durée, le volume reste à la queue — jamais négatif, jamais sous 0,05 × target', () => {
    expect(backgroundEnvelopeVolume(6000, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.05, 10);
    expect(backgroundEnvelopeVolume(60_000, { target: 1, startOffsetMs: 0, slideDurationMs: 5000 })).toBeCloseTo(0.05, 10);
  });

  test('le départ de la sortie est max(startOffsetMs, durée − 500 ms)', () => {
    // startOffsetMs (2000) < durée − 500 (2500) : la sortie part à 2500.
    expect(backgroundEnvelopeVolume(2500, { target: 1, startOffsetMs: 2000, slideDurationMs: 3000 })).toBeCloseTo(1, 10);
    expect(backgroundEnvelopeVolume(2750, { target: 1, startOffsetMs: 2000, slideDurationMs: 3000 })).toBeCloseTo(0.525, 10);
    expect(backgroundEnvelopeVolume(3000, { target: 1, startOffsetMs: 2000, slideDurationMs: 3000 })).toBeCloseTo(0.05, 10);
  });
});

describe('backgroundEnvelopeVolume — diapositive courte : la sortie prime sur l’entrée', () => {
  test('durée 800 ms (< 1,2 s) : dès durée − 500 ms, c’est la sortie qui parle', () => {
    const params = { target: 1, startOffsetMs: 0, slideDurationMs: 800 } as const;
    // À 300 ms la sortie commence à target — l’entrée n’aurait donné que 0,475.
    expect(backgroundEnvelopeVolume(300, params)).toBeCloseTo(1, 10);
    // À 550 ms, la sortie (moitié) donne 0,525 — l’entrée donnerait 0,62.
    expect(backgroundEnvelopeVolume(550, params)).toBeCloseTo(0.525, 10);
    expect(backgroundEnvelopeVolume(800, params)).toBeCloseTo(0.05, 10);
  });

  test('durée 400 ms : la sortie part dès le début (max(0, durée − 500)) et ne descend jamais sous la queue', () => {
    const params = { target: 1, startOffsetMs: 0, slideDurationMs: 400 } as const;
    expect(backgroundEnvelopeVolume(0, params)).toBeCloseTo(1, 10);
    for (let ecoule = 0; ecoule <= 400; ecoule += 50) {
      const volume = backgroundEnvelopeVolume(ecoule, params);
      expect(volume).toBeGreaterThanOrEqual(0.05);
      expect(volume).toBeLessThanOrEqual(1);
    }
  });

  test('aucun écoulé ne sort de [queue, target] — pas de double rampe, pas de négatif', () => {
    const params = { target: 0.8, startOffsetMs: 2000, slideDurationMs: 2600 } as const;
    for (let ecoule = 0; ecoule <= 2600; ecoule += 100) {
      const volume = backgroundEnvelopeVolume(ecoule, params);
      expect(Number.isFinite(volume)).toBe(true);
      expect(volume).toBeGreaterThanOrEqual(0.04);
      expect(volume).toBeLessThanOrEqual(0.8);
    }
  });
});

describe('backgroundEnvelopeVolume — durée inconnue et target nul', () => {
  test('sans durée : fondu d’entrée seul, jamais de fondu de sortie inventé', () => {
    expect(backgroundEnvelopeVolume(600, { target: 1, startOffsetMs: 0 })).toBeCloseTo(0.65, 10);
    expect(backgroundEnvelopeVolume(1200, { target: 1, startOffsetMs: 0 })).toBeCloseTo(1, 10);
    expect(backgroundEnvelopeVolume(10_000, { target: 1, startOffsetMs: 0 })).toBeCloseTo(1, 10);
    expect(backgroundEnvelopeVolume(100_000, { target: 1, startOffsetMs: 0 })).toBeCloseTo(1, 10);
  });

  test('target 0 ⇒ 0 partout, entrée, maintien et sortie confondus', () => {
    const params = { target: 0, startOffsetMs: 1000, slideDurationMs: 5000 } as const;
    for (const ecoule of [0, 1000, 1600, 2200, 4500, 4750, 5000]) {
      expect(backgroundEnvelopeVolume(ecoule, params)).toBe(0);
    }
    expect(backgroundEnvelopeVolume(600, { target: 0, startOffsetMs: 0 })).toBe(0);
  });
});

/** iOS : `scheduleExplicitBackgroundFades` — un fondu d'auteur remplace l'enveloppe par défaut. */
describe('backgroundEnvelopeVolume — fondus explicites du document', () => {
  const params = { target: 0.8, startOffsetMs: 1000, slideDurationMs: 9000, fades: { inMs: 2000, outMs: 1000, clipMs: 6000 } } as const;

  test('entrée de 0 à target sur la durée de l’auteur, depuis startOffsetMs', () => {
    expect(backgroundEnvelopeVolume(0, params)).toBe(0);
    expect(backgroundEnvelopeVolume(1000, params)).toBe(0);
    expect(backgroundEnvelopeVolume(2000, params)).toBeCloseTo(0.4, 10);
    expect(backgroundEnvelopeVolume(3000, params)).toBeCloseTo(0.8, 10);
  });

  test('sortie de target à 0 à la fin de la PISTE, pas de la diapositive', () => {
    expect(backgroundEnvelopeVolume(6000, params)).toBeCloseTo(0.8, 10);
    expect(backgroundEnvelopeVolume(6500, params)).toBeCloseTo(0.4, 10);
    expect(backgroundEnvelopeVolume(7000, params)).toBeCloseTo(0, 10);
  });

  test('un seul fondu déclaré : aucun plancher ni queue par défaut de l’autre côté', () => {
    const onlyOut = { ...params, fades: { inMs: 0, outMs: 1000, clipMs: 6000 } };
    expect(backgroundEnvelopeVolume(1000, onlyOut)).toBeCloseTo(0.8, 10);
    const onlyIn = { ...params, fades: { inMs: 2000, outMs: 0, clipMs: 6000 } };
    expect(backgroundEnvelopeVolume(8999, onlyIn)).toBeCloseTo(0.8, 10);
  });

  test('longueur de piste inconnue : aucune sortie inventée', () => {
    expect(backgroundEnvelopeVolume(8999, { ...params, fades: { inMs: 0, outMs: 1000 } })).toBeCloseTo(0.8, 10);
  });
});
