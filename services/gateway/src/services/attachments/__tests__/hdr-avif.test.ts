/**
 * Une photo HDR ne fige pas la passerelle (#26545) : la conversion PQ de ses
 * variantes AVIF se fait pixel par pixel sur le fil principal, celui qui sert
 * les messages de tout le monde. Elle rend les mêmes valeurs que la formule,
 * plus vite, et laisse passer les autres requêtes entre deux tranches.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SDR_WHITE_NITS, linearToPq16, pqEncode } from '../hdr-avif';

const BT709_TO_BT2020 = [
  [0.6274, 0.3293, 0.0433],
  [0.0691, 0.9195, 0.0114],
  [0.0164, 0.0880, 0.8956],
] as const;

/** Un demi-pas de l'AVIF 10 bits, sur l'échelle 16 bits que l'encodeur reçoit. */
const HALF_TEN_BIT_STEP = 65_535 / 1_023 / 2;

const byFormula = (linear: Float32Array, channels: number): readonly number[] =>
  Array.from({ length: (linear.length / channels) * 3 }, (_, index) => {
    const at = Math.floor(index / 3) * channels;
    const [kr, kg, kb] = BT709_TO_BT2020[index % 3];
    const light = Math.max(kr * linear[at] + kg * linear[at + 1] + kb * linear[at + 2], 0);
    return Math.round(pqEncode(light * SDR_WHITE_NITS) * 65_535);
  });

/** Du noir aux 10 000 cd/m² de PQ, débordements compris : 1,0 est le blanc SDR. */
function lightRamp(pixels: number, channels: number): Float32Array {
  return Float32Array.from({ length: pixels * channels }, (_, index) => {
    const position = Math.floor(index / channels) / (pixels - 1);
    return position ** 5 * 60 * (1 - (index % channels) * 0.2) - 0.0005;
  });
}

describe('linearToPq16 (#26545)', () => {
  it.each([3, 4])('rend les valeurs de la formule PQ, à moins d’un demi-pas de 10 bits près (%i canaux)', async (channels) => {
    const linear = lightRamp(20_000, channels);

    const converted = await linearToPq16(linear, channels);
    const expected = byFormula(linear, channels);

    expect(converted).toHaveLength(expected.length);
    const worst = expected.reduce((max, value, index) => Math.max(max, Math.abs(value - converted[index])), 0);
    expect(worst).toBeLessThan(HALF_TEN_BIT_STEP);
  });

  it('laisse passer les autres requêtes pendant la conversion d’une image de 1920 px', async () => {
    const linear = lightRamp(1_920 * 1_280, 3);
    const turns = { count: 0, over: false };
    const otherRequest = (): void => {
      if (turns.over) return;
      turns.count += 1;
      setImmediate(otherRequest);
    };
    setImmediate(otherRequest);

    await linearToPq16(linear, 3);
    turns.over = true;

    expect(turns.count).toBeGreaterThan(10);
  });

  it('va au moins deux fois plus vite que la formule rejouée à chaque pixel', async () => {
    const linear = lightRamp(400_000, 3);
    await linearToPq16(linear.subarray(0, 300), 3);

    const formulaStart = performance.now();
    byFormula(linear, 3);
    const formula = performance.now() - formulaStart;
    const servedStart = performance.now();
    await linearToPq16(linear, 3);

    expect(performance.now() - servedStart).toBeLessThan(formula / 2);
  });
});
