import { describe, expect, test } from 'bun:test';

import { audioLadderBitrate, bweLevel, effectiveLevel, foldLevel, initialJitterCap, ladderLevel, stepJitterCap, worseLevel } from './call-quality-ladder';

describe('ladderLevel — VideoQualityLevel.from(rtt:packetLoss:) d\'iOS', () => {
  test('lit les frontières par le haut : SUR la borne, le meilleur niveau', () => {
    expect(ladderLevel({ rtt: 100, packetLoss: 1 })).toBe('excellent');
    expect(ladderLevel({ rtt: 101, packetLoss: 0 })).toBe('good');
    expect(ladderLevel({ rtt: 0, packetLoss: 1.01 })).toBe('good');
    expect(ladderLevel({ rtt: 300, packetLoss: 3 })).toBe('good');
    expect(ladderLevel({ rtt: 301, packetLoss: 0 })).toBe('fair');
    expect(ladderLevel({ rtt: 0, packetLoss: 3.5 })).toBe('fair');
    expect(ladderLevel({ rtt: 500, packetLoss: 5 })).toBe('fair');
    expect(ladderLevel({ rtt: 501, packetLoss: 0 })).toBe('poor');
    expect(ladderLevel({ rtt: 0, packetLoss: 5.5 })).toBe('poor');
    expect(ladderLevel({ rtt: 800, packetLoss: 10 })).toBe('poor');
    expect(ladderLevel({ rtt: 801, packetLoss: 0 })).toBe('critical');
    expect(ladderLevel({ rtt: 0, packetLoss: 10.5 })).toBe('critical');
  });

  test('un lien intercontinental sain (250-450 ms, sans perte) reste « fair », pas orange vif', () => {
    expect(ladderLevel({ rtt: 450, packetLoss: 0 })).toBe('fair');
  });
});

describe('bweLevel — VideoQualityLevel.from(availableOutgoingBitrateBps:)', () => {
  test('lit chaque frontière de débit, et 0 comme critique', () => {
    expect(bweLevel(2_000_000)).toBe('excellent');
    expect(bweLevel(1_999_999)).toBe('good');
    expect(bweLevel(1_000_000)).toBe('good');
    expect(bweLevel(999_999)).toBe('fair');
    expect(bweLevel(400_000)).toBe('fair');
    expect(bweLevel(399_999)).toBe('poor');
    expect(bweLevel(150_000)).toBe('poor');
    expect(bweLevel(149_999)).toBe('critical');
    expect(bweLevel(0)).toBe('critical');
  });
});

describe('effectiveLevel — le BWE ne contraint que vidéo envoyée et convergé', () => {
  const base = { heuristic: 'excellent', bwe: 'fair', sendingVideo: true, sinceStartMs: 30_000 } as const;
  test('prend le pire des deux une fois convergé', () => {
    expect(effectiveLevel(base)).toBe('fair');
  });
  test('ignore le BWE avant 30 s, sans vidéo, ou sans estimation', () => {
    expect(effectiveLevel({ ...base, sinceStartMs: 29_999 })).toBe('excellent');
    expect(effectiveLevel({ ...base, sendingVideo: false })).toBe('excellent');
    expect(effectiveLevel({ ...base, bwe: null })).toBe('excellent');
  });
  test('ne relève jamais un niveau que l\'heuristique a baissé', () => {
    expect(effectiveLevel({ ...base, heuristic: 'poor', bwe: 'good' })).toBe('poor');
  });
});

describe('niveaux', () => {
  test('range critical avec poor pour l\'écran et le fil', () => {
    expect(foldLevel('critical')).toBe('poor');
    expect(foldLevel('fair')).toBe('fair');
  });
  test('worseLevel garde le pire', () => {
    expect(worseLevel('good', 'critical')).toBe('critical');
    expect(worseLevel('poor', 'good')).toBe('poor');
  });
});

describe('audioLadderBitrate — adjustBitrate (iOS)', () => {
  test('128 / 64 / 24 kb/s sur les seuils 100-250 ms et 1-5 %', () => {
    expect(audioLadderBitrate({ rtt: 100, packetLoss: 1 })).toBe(128_000);
    expect(audioLadderBitrate({ rtt: 101, packetLoss: 0 })).toBe(64_000);
    expect(audioLadderBitrate({ rtt: 250, packetLoss: 5 })).toBe(64_000);
    expect(audioLadderBitrate({ rtt: 251, packetLoss: 0 })).toBe(24_000);
    expect(audioLadderBitrate({ rtt: 0, packetLoss: 5.1 })).toBe(24_000);
  });
});

describe('stepJitterCap — JitterBitrateCapTracker (iOS)', () => {
  test('plafonne au deuxième relevé consécutif au-dessus de 30 ms, jamais au premier', () => {
    const one = stepJitterCap(initialJitterCap(), 31);
    expect(one.capped).toBe(false);
    expect(stepJitterCap(one, 31).capped).toBe(true);
  });
  test('lève le plafond au premier relevé sous le seuil, et 30 ms pile n\'est pas haut', () => {
    const capped = stepJitterCap(stepJitterCap(initialJitterCap(), 40), 40);
    expect(stepJitterCap(capped, 30)).toEqual(initialJitterCap());
  });
  test('un relevé sous le seuil entre deux hauts remet le compte à zéro', () => {
    const afterDip = stepJitterCap(stepJitterCap(stepJitterCap(initialJitterCap(), 40), 10), 40);
    expect(afterDip.capped).toBe(false);
  });
});
