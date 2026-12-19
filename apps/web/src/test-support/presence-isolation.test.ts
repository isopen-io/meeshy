import { describe, expect, test } from 'bun:test';

import { presenceStore } from '@/lib/api/presence-store';

import { clearLeakedPresence } from './presence-isolation';

/**
 * UN ABONNÉ LAISSÉ MONTÉ NE FAIT PAS TOMBER LE TÉMOIN SUIVANT (#21424).
 *
 * `presenceStore` est un magasin de module partagé par tout le processus
 * `bun test` (#18644). Un composant qu'un fichier précédent a laissé abonné
 * (son `unmount()` n'a pas désinscrit `usePresence`, ou le DOM global qu'il
 * utilisait a déjà été désenregistré) lève au prochain `clear()` — mesuré en
 * CI le 2026-12-03 : une `TypeError` dans React (`resolveUpdatePriority`,
 * `window.event`) a fait tomber 1367 témoins sans rapport en cascade. Ce
 * témoin simule l'abonné fautif par un abonné qui lève n'importe quoi — la
 * cause exacte de son échec n'importe pas, seul compte que `clearLeakedPresence`
 * ne la laisse jamais remonter.
 */
describe('clearLeakedPresence', () => {
  test('un abonné qui lève à la notification ne fait pas lever le nettoyage', () => {
    presenceStore.getState().put('u-leak', { isOnline: true, lastActiveAt: null });
    const unsubscribe = presenceStore.subscribe(() => {
      throw new TypeError("undefined is not an object (evaluating 'window.event')");
    });

    try {
      expect(() => clearLeakedPresence()).not.toThrow();
    } finally {
      unsubscribe();
    }
  });

  test('la carte est vidée même quand un abonné lève', () => {
    presenceStore.getState().put('u-leak', { isOnline: true, lastActiveAt: null });
    const unsubscribe = presenceStore.subscribe(() => {
      throw new Error('abonné fautif');
    });

    try {
      clearLeakedPresence();
    } finally {
      unsubscribe();
    }

    expect(presenceStore.getState().byUser).toEqual({});
  });

  test('sans abonné fautif, la carte se vide normalement', () => {
    presenceStore.getState().put('u-ok', { isOnline: true, lastActiveAt: null });
    clearLeakedPresence();
    expect(presenceStore.getState().byUser).toEqual({});
  });
});
