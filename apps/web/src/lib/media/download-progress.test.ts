import { describe, expect, test } from 'bun:test';

import { createDownloadProgressStore } from './download-progress';

describe('la progression d’un téléchargement, par pièce (#25141)', () => {
  test('begin pose l’entrée, report la fait avancer, end la retire', () => {
    const store = createDownloadProgressStore();
    store.getState().begin('att-1', { total: 4_000, cancel: () => undefined });
    expect(store.getState().entries['att-1']).toMatchObject({ fraction: 0, total: 4_000 });
    store.getState().report('att-1', 0.5);
    expect(store.getState().entries['att-1']?.fraction).toBe(0.5);
    store.getState().end('att-1');
    expect(store.getState().entries).toEqual({});
  });

  test('un flux sans longueur passe en indéterminé (null)', () => {
    const store = createDownloadProgressStore();
    store.getState().begin('att-1', { total: 0, cancel: () => undefined });
    store.getState().report('att-1', null);
    expect(store.getState().entries['att-1']?.fraction).toBeNull();
  });

  test('un gain inférieur à 1 % ne notifie personne ; un report sans entrée ne crée rien', () => {
    const store = createDownloadProgressStore();
    store.getState().begin('att-1', { total: 10, cancel: () => undefined });
    store.getState().report('att-1', 0.5);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.getState().report('att-1', 0.504);
    store.getState().report('att-ghost', 0.2);
    expect(notified).toBe(0);
    expect(store.getState().entries['att-ghost']).toBeUndefined();
  });

  test('cancel appelle l’annulation de CETTE pièce seulement', () => {
    const store = createDownloadProgressStore();
    const cancelled: string[] = [];
    store.getState().begin('a', { total: 1, cancel: () => cancelled.push('a') });
    store.getState().begin('b', { total: 1, cancel: () => cancelled.push('b') });
    store.getState().cancel('b');
    expect(cancelled).toEqual(['b']);
  });
});
