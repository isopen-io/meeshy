import { describe, expect, test } from 'bun:test';

import { createGaugeMemory, GAUGE_MEMORY_LIMIT } from './gauge-memory';

describe('la mémoire des jauges du jeu reste bornée pendant la session (#25516)', () => {
  test('après cent jauges distinctes, la table n’en garde que la borne', () => {
    const memory = createGaugeMemory();
    Array.from({ length: 100 }, (_, index) => memory.remember(`mission-${index}`, index));
    expect(memory.size()).toBe(GAUGE_MEMORY_LIMIT);
    expect(memory.recall('mission-0')).toBeUndefined();
    expect(memory.recall('mission-99')).toBe(99);
  });

  test('la dernière jauge rejoue toujours depuis sa valeur précédente', () => {
    const memory = createGaugeMemory();
    memory.remember('saison', 40);
    Array.from({ length: GAUGE_MEMORY_LIMIT - 1 }, (_, index) => memory.remember(`mission-${index}`, index));
    memory.remember('saison', 55);
    memory.remember('mission-neuve', 10);
    expect(memory.recall('saison')).toBe(55);
    expect(memory.recall('mission-0')).toBeUndefined();
  });

  test('une jauge relue reste en tête : elle n’est pas la première oubliée', () => {
    const memory = createGaugeMemory();
    memory.remember('archive', 70);
    Array.from({ length: GAUGE_MEMORY_LIMIT - 1 }, (_, index) => memory.remember(`mission-${index}`, index));
    expect(memory.recall('archive')).toBe(70);
    memory.remember('mission-neuve', 10);
    expect(memory.recall('archive')).toBe(70);
    expect(memory.recall('mission-0')).toBeUndefined();
  });
});
