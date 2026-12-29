import { describe, expect, test } from 'bun:test';

import { createSendProgressStore, trackPreparation, transferFraction } from './send-progress';

describe('la progression d’envoi par message (#16134)', () => {
  test('deux envois en vol gardent chacun SA fraction', () => {
    const store = createSendProgressStore();
    store.getState().report('cm-a', 0.25);
    store.getState().report('cm-b', 0.8);
    expect(store.getState().fractions).toEqual({ 'cm-a': 0.25, 'cm-b': 0.8 });
  });

  test('la fraction est bornée entre 0 et 1', () => {
    const store = createSendProgressStore();
    store.getState().report('cm-a', 7);
    store.getState().report('cm-b', -3);
    expect(store.getState().fractions).toEqual({ 'cm-a': 1, 'cm-b': 0 });
  });

  test('un gain inférieur à 1 % ne notifie personne', () => {
    const store = createSendProgressStore();
    let notified = 0;
    store.getState().report('cm-a', 0.5);
    store.subscribe(() => (notified += 1));
    store.getState().report('cm-a', 0.504);
    expect(notified).toBe(0);
    store.getState().report('cm-a', 0.52);
    expect(notified).toBe(1);
  });

  test('clear retire la fraction du seul message visé', () => {
    const store = createSendProgressStore();
    store.getState().report('cm-a', 0.5);
    store.getState().report('cm-b', 0.5);
    store.getState().clear('cm-a');
    expect(store.getState().fractions).toEqual({ 'cm-b': 0.5 });
  });

  test('la progression d’un message pondère chaque fichier par son poids', () => {
    expect(transferFraction([100, 300], [1, 0])).toBeCloseTo(0.25);
    expect(transferFraction([100, 300], [1, 0.5])).toBeCloseTo(0.625);
    expect(transferFraction([], [])).toBe(0);
  });
});

describe('la progression d’envoi PAR PIÈCE (#25141)', () => {
  test('chaque pièce garde ses octets partis et son total, sous son localId', () => {
    const store = createSendProgressStore();
    store.getState().reportPiece('cm-a', 'pending-1', 1_000, 4_000);
    store.getState().reportPiece('cm-a', 'pending-2', 0, 8_000);
    expect(store.getState().pieces).toEqual({
      'pending-1': { clientMessageId: 'cm-a', sent: 1_000, total: 4_000 },
      'pending-2': { clientMessageId: 'cm-a', sent: 0, total: 8_000 },
    });
  });

  test('les octets sont bornés au total ; un total nul ne publie rien', () => {
    const store = createSendProgressStore();
    store.getState().reportPiece('cm-a', 'p1', 9_000, 4_000);
    store.getState().reportPiece('cm-a', 'p0', 5, 0);
    expect(store.getState().pieces).toEqual({ p1: { clientMessageId: 'cm-a', sent: 4_000, total: 4_000 } });
  });

  test('un gain inférieur à 1 % de la pièce ne notifie personne', () => {
    const store = createSendProgressStore();
    store.getState().reportPiece('cm-a', 'p1', 1_000, 100_000);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.getState().reportPiece('cm-a', 'p1', 1_400, 100_000);
    expect(notified).toBe(0);
    store.getState().reportPiece('cm-a', 'p1', 3_000, 100_000);
    expect(notified).toBe(1);
  });

  test('clear retire les pièces du seul message visé', () => {
    const store = createSendProgressStore();
    store.getState().reportPiece('cm-a', 'p1', 1, 10);
    store.getState().reportPiece('cm-b', 'p2', 1, 10);
    store.getState().clear('cm-a');
    expect(Object.keys(store.getState().pieces)).toEqual(['p2']);
  });
});

describe('la préparation, avant le premier octet (#26812)', () => {
  const piece = (localId: string, bytes: number) => ({ localId, file: new File([new Uint8Array(bytes)], `${localId}.jpg`, { type: 'image/jpeg' }) });

  test('chaque pièce se montre dès l’envoi, sans fraction ; préparée, elle attend son tour à zéro', () => {
    const store = createSendProgressStore();
    const [a, b] = [piece('a', 400), piece('b', 800)];
    const prepared = trackPreparation(store, 'cm', [a, b]);
    expect(store.getState().pieces).toEqual({
      a: { clientMessageId: 'cm', sent: 0, total: 400, isPreparing: true },
      b: { clientMessageId: 'cm', sent: 0, total: 800, isPreparing: true },
    });
    prepared(piece('a', 100));
    expect(store.getState().pieces['a']).toEqual({ clientMessageId: 'cm', sent: 0, total: 100 });
    expect(store.getState().pieces['b']?.isPreparing).toBe(true);
  });

  test('une préparation qui finit après l’annulation ne ranime pas le cercle', () => {
    const store = createSendProgressStore();
    const prepared = trackPreparation(store, 'cm', [piece('a', 400)]);
    store.getState().clear('cm');
    prepared(piece('a', 100));
    expect(store.getState().pieces).toEqual({});
  });
});
