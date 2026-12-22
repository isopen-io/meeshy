import { describe, expect, test } from 'bun:test';

import { budgetCap, budgetCapPath, buildTarget } from './budget-cap.mjs';

/**
 * UN PLAFOND PAR CIBLE, ET SEULEMENT LÀ OÙ L'ÉCART EST DÉCLARÉ (#25751) — la coque Capacitor charge ce que le web ne
 * charge pas (le pont natif d'un appel) : un plafond PROPRE à la cible s'y écrit à côté du plafond web, jamais à sa
 * place. Sans déclaration, la coque tient le plafond web.
 */

const entry = { value: 66, capacitor: { value: 67 } };

describe('budgetCap', () => {
  test('la cible web lit le plafond web, même quand la coque déclare le sien', () => {
    expect(budgetCap(entry, 'web')).toBe(66);
  });

  test('la coque lit son plafond déclaré', () => {
    expect(budgetCap(entry, 'capacitor')).toBe(67);
  });

  test('sans déclaration, la coque tient le plafond web', () => {
    expect(budgetCap({ value: 126 }, 'capacitor')).toBe(126);
  });

  test('aucun plafond : rien à tenir', () => {
    expect(budgetCap(undefined, 'capacitor')).toBeUndefined();
    expect(budgetCap({ capacitor: { value: 3 } }, 'web')).toBeUndefined();
  });

  test('un plafond de coque illisible ne remplace jamais le plafond web', () => {
    expect(budgetCap({ value: 66, capacitor: { value: '67' } }, 'capacitor')).toBe(66);
  });
});

describe('buildTarget', () => {
  test('MEESHY_TARGET=capacitor désigne la coque, tout le reste le web', () => {
    expect(buildTarget({ MEESHY_TARGET: 'capacitor' })).toBe('capacitor');
    expect(buildTarget({})).toBe('web');
    expect(buildTarget({ MEESHY_TARGET: 'ios' })).toBe('web');
  });
});

describe('budgetCapPath', () => {
  test('un dépassement désigne la clé qui l’a jugé : celle de la coque quand elle est déclarée', () => {
    expect(budgetCapPath('on_demand_chunks.call_overlay.preload_entries', entry, 'capacitor')).toBe(
      'on_demand_chunks.call_overlay.preload_entries.capacitor',
    );
    expect(budgetCapPath('on_demand_chunks.call_overlay.preload_entries', entry, 'web')).toBe('on_demand_chunks.call_overlay.preload_entries');
    expect(budgetCapPath('first_paint.kb', { value: 89 }, 'capacitor')).toBe('first_paint.kb');
  });
});
