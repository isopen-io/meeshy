import { describe, expect, test } from 'bun:test';

import { TALKIE_FIELD_BANDS, TALKIE_FIELD_BIRTH_SCALE, TALKIE_FIELD_REDUCED_LEVEL, startTalkieField, talkieFieldBandCount, talkieFieldVeil } from './talkie-spectrum-field';

const frames = () => {
  const queue: ((time: number) => void)[] = [];
  const cancelled: number[] = [];
  return {
    queue,
    cancelled,
    schedule: (callback: (time: number) => void) => queue.push(callback),
    cancel: (handle: number) => void cancelled.push(handle),
    step: (time: number) => queue.shift()?.(time),
  };
};

describe('le champ de spectre du talkie (#24075, miroir de TalkieSpectrumField d’iOS)', () => {
  test('les mesures : 120 bandes au plus, né à 30 %, voile de 6 % au silence à 22 % en pleine voix', () => {
    expect(TALKIE_FIELD_BANDS).toBe(120);
    expect(TALKIE_FIELD_BIRTH_SCALE).toBe(0.3);
    expect(talkieFieldVeil(0)).toBeCloseTo(0.06);
    expect(talkieFieldVeil(1)).toBeCloseTo(0.22);
    expect(talkieFieldVeil(0.5)).toBeCloseTo(0.14);
    expect(talkieFieldVeil(7)).toBeCloseTo(0.22);
  });

  test('les bandes couvrent toute la largeur du bloc, bornées à 120', () => {
    expect(talkieFieldBandCount({ width: 360, barWidth: 3.5, gap: 3 })).toBe(55);
    expect(talkieFieldBandCount({ width: 5000, barWidth: 3.5, gap: 3 })).toBe(120);
    expect(talkieFieldBandCount({ width: 0, barWidth: 3.5, gap: 3 })).toBe(1);
  });

  test('à chaque image, le niveau RÉEL du micro est relu, lissé, dessiné, et le voile le suit', () => {
    const loop = frames();
    const level = { value: 0 };
    const drawn: number[] = [];
    const veils: number[] = [];
    const stop = startTalkieField({ reading: { level: () => level.value }, reduced: false, draw: (smoothed) => drawn.push(smoothed), veil: (opacity) => veils.push(opacity), schedule: loop.schedule, cancel: loop.cancel });
    expect(drawn).toEqual([0]);
    level.value = 1;
    loop.step(16);
    loop.step(32);
    expect(drawn).toHaveLength(3);
    expect(drawn[1]).toBeGreaterThan(0);
    expect(drawn[2]).toBeGreaterThan(drawn[1] ?? 1);
    expect(veils[2]).toBeGreaterThan(veils[0] ?? 1);
    level.value = 0;
    loop.step(48);
    expect(drawn[3]).toBeLessThan(drawn[2] ?? 0);
    expect(loop.queue).toHaveLength(1);
    stop();
    expect(loop.cancelled).toHaveLength(1);
  });

  test('mouvement réduit : un niveau fixe (0,5), dessiné une fois, sans lire le micro ni boucler', () => {
    const loop = frames();
    const reads = { count: 0 };
    const drawn: number[] = [];
    const veils: number[] = [];
    startTalkieField({ reading: { level: () => { reads.count += 1; return 1; } }, reduced: true, draw: (smoothed) => drawn.push(smoothed), veil: (opacity) => veils.push(opacity), schedule: loop.schedule, cancel: loop.cancel });
    expect(TALKIE_FIELD_REDUCED_LEVEL).toBe(0.5);
    expect(drawn).toEqual([0.5]);
    expect(veils[0]).toBeCloseTo(0.14);
    expect(reads.count).toBe(0);
    expect(loop.queue).toHaveLength(0);
  });
});
