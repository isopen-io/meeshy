import { describe, expect, test } from 'bun:test';

import { clockOf, type Disc, type Polygon } from './clock';

const ink = { fill: '#1c1941', stroke: '#1c1941', sw: 1, opacity: 1 };
const polygon = (d: string, points: readonly (readonly [number, number])[], over: Partial<Polygon> = {}): Polygon => ({ d, points, layer: ink, animated: ['boil'], spins: false, ...over });
const digest = (d: string): string => `#${d}`;
const pivot: Disc = { cx: 120, cy: 120, r: 6.5, fill: '#1c1941' };

// Les aiguilles du dessin « Heure · cadran · 18:42 » (fait-main/heure-cadran-0).
const hour = polygon('h', [[118.6, 109.8], [104, 158.4], [106.2, 159.3], [127.8, 113.4]]);
const minute = polygon('m', [[127.5, 114], [58.9, 139], [59.4, 140.6], [129.6, 120.5]]);
const seconds = polygon('s', [[121.3, 129], [120.3, 54], [119.7, 54], [118.7, 129]], { spins: true, animated: ['spin'] });
const tick = polygon('t', [[182.4, 121.8], [194.4, 121.4], [194.4, 118.6], [182.4, 118.2]]);

describe('un cadran à aiguilles montre l’heure de son titre (#23606)', () => {
  test('les aiguilles de 18:42 sont relevées, la courte aux heures, la longue aux minutes', () => {
    const found = clockOf('Heure · cadran · 18:42', [tick, hour, seconds, minute], [pivot], 'ligne.1', digest);
    expect(found?.clock.text).toBe('18:42');
    expect(found?.clock.slot).toBe('ligne.1');
    expect([found?.clock.cx, found?.clock.cy]).toEqual([120, 120]);
    expect(found?.clock.hands.map((h) => [h.unit, h.pd])).toEqual([
      ['heure', '#h'],
      ['minute', '#m'],
    ]);
    expect(Math.abs((found?.clock.hands[0]?.angle ?? 0) - 201)).toBeLessThan(3);
    expect(Math.abs((found?.clock.hands[1]?.angle ?? 0) - 252)).toBeLessThan(3);
    expect(found?.clock.cap).toEqual({ r: 6.5, fill: '#1c1941' });
    expect(found?.animated).toEqual(['boil']);
  });

  test('un titre qui ne dit pas l’heure que montrent les aiguilles ne fait pas de cadran', () => {
    expect(clockOf('Heure · cadran · 07:15', [hour, minute], [pivot], 'ligne.1', digest)).toBeNull();
    expect(clockOf('Heure · cadran', [hour, minute], [pivot], 'ligne.1', digest)).toBeNull();
  });

  test('la trotteuse qui tourne et les graduations ne sont pas des aiguilles', () => {
    expect(clockOf('Heure · cadran · 18:42', [tick, seconds], [pivot], 'ligne.1', digest)).toBeNull();
  });
});
