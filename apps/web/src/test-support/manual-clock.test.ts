import { describe, expect, test } from 'bun:test';

import { createManualClock } from './manual-clock';

describe('l’horloge que le témoin avance (#25826)', () => {
  test('rien ne passe sans elle, et chaque échéance part à sa date, les plus anciennes d’abord', () => {
    const clock = createManualClock();
    const seen: string[] = [];
    clock.schedule(() => seen.push('b'), 20);
    clock.schedule(() => seen.push('a'), 10);
    clock.schedule(() => seen.push('a bis'), 10);
    clock.advance(9);
    expect(seen).toEqual([]);
    clock.advance(1);
    expect(seen).toEqual(['a', 'a bis']);
    clock.advance(10);
    expect(seen).toEqual(['a', 'a bis', 'b']);
  });

  test('une échéance annulée ne part jamais', () => {
    const clock = createManualClock();
    const seen: string[] = [];
    const cancel = clock.schedule(() => seen.push('annulée'), 5);
    cancel();
    clock.advance(50);
    expect(seen).toEqual([]);
  });

  test('une échéance armée par une autre se compte depuis la date de celle-ci', () => {
    const clock = createManualClock();
    const seen: string[] = [];
    clock.schedule(() => {
      seen.push('présence');
      clock.schedule(() => seen.push('sortie'), 40);
    }, 40);
    clock.advance(79);
    expect(seen).toEqual(['présence']);
    clock.advance(1);
    expect(seen).toEqual(['présence', 'sortie']);
  });
});
