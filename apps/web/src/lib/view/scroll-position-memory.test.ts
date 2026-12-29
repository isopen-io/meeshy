import { describe, expect, test } from 'bun:test';

import { SCROLL_POSITION_CAPACITY, createScrollPositionMemory } from './scroll-position-memory';

/** UNE politique bornée pour toutes les mémoires de défilement (#6282). */
describe('createScrollPositionMemory — la plus ancienne adresse sort au-delà du plafond', () => {
  test('sans capacité injectée, le plafond partagé borne la mémoire', () => {
    const memory = createScrollPositionMemory();
    for (let index = 0; index <= SCROLL_POSITION_CAPACITY; index += 1) memory.set(`/adresse/${index}`, 100 + index);

    expect(memory.get('/adresse/0')).toBeUndefined();
    expect(memory.get('/adresse/1')).toBe(101);
    expect(memory.get(`/adresse/${SCROLL_POSITION_CAPACITY}`)).toBe(100 + SCROLL_POSITION_CAPACITY);
  });

  test('relire une position la protège de l’éviction suivante', () => {
    const memory = createScrollPositionMemory(2);
    memory.set('/a', 1);
    memory.set('/b', 2);
    expect(memory.get('/a')).toBe(1);
    memory.set('/c', 3);

    expect(memory.get('/b')).toBeUndefined();
    expect(memory.get('/a')).toBe(1);
    expect(memory.get('/c')).toBe(3);
  });

  test('remettre une adresse connue la met à jour et la protège, sans évincer personne', () => {
    const memory = createScrollPositionMemory(2);
    memory.set('/a', 1);
    memory.set('/b', 2);
    memory.set('/a', 42);
    expect(memory.get('/b')).toBe(2);
    memory.set('/a', 43);
    memory.set('/c', 3);

    expect(memory.get('/a')).toBe(43);
    expect(memory.get('/b')).toBeUndefined();
  });

  test('le haut de page est une position mémorisée, distincte d’une absence', () => {
    const memory = createScrollPositionMemory(2);
    memory.set('/zero', 0);
    expect(memory.get('/zero')).toBe(0);
    expect(memory.get('/absent')).toBeUndefined();
  });

  test('deux mémoires ne partagent rien', () => {
    const scrollport = createScrollPositionMemory();
    const router = createScrollPositionMemory();
    scrollport.set('/meme-adresse', 340);
    expect(router.get('/meme-adresse')).toBeUndefined();
  });
});
