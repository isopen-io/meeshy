import { describe, expect, test } from 'bun:test';

import { ANNOUNCEMENT_MS, currentPlaque, dismissPlaqueFrom, EMPTY_PLAQUE_QUEUE, enqueuePlaque, isPlaqueRequest, plaqueAutoDismissMs, type CallPlaque } from './call-plaque';

/** Les mêmes vecteurs que `CallPlaqueQueueTests` d'iOS (#24192) : ordre, priorité d'une demande, dédoublonnage, retrait à 4 s. */
const announcement = (id: string, text = 'Info'): CallPlaque => ({ id, text, what: { kind: 'announcement' } });
const request = (id: string): CallPlaque => ({ id, text: 'Autoriser ?', what: { kind: 'request', accept: 'Autoriser', decline: 'Refuser' } });
const waiting = (id: string): CallPlaque => ({ id, text: 'En attente…', what: { kind: 'waiting', cancel: 'Annuler' } });
const queueOf = (...plaques: readonly CallPlaque[]) => plaques.reduce(enqueuePlaque, EMPTY_PLAQUE_QUEUE);
const idsOf = (queue: readonly CallPlaque[]) => queue.map((plaque) => plaque.id);

describe('la file de plaques', () => {
  test('vide ⇒ aucune plaque', () => {
    expect(currentPlaque(EMPTY_PLAQUE_QUEUE)).toBeNull();
  });

  test('une plaque à la fois : la suivante attend son tour', () => {
    const queue = queueOf(announcement('a'), announcement('b'));
    expect(currentPlaque(queue)?.id).toBe('a');
    expect(currentPlaque(dismissPlaqueFrom(queue, 'a'))?.id).toBe('b');
  });

  test('la même plaque deux fois ⇒ une seule, avec les derniers mots', () => {
    const queue = queueOf(announcement('a', 'Un'), announcement('a', 'Deux'));
    expect(queue).toHaveLength(1);
    expect(currentPlaque(queue)?.text).toBe('Deux');
  });

  test('une demande passe devant les annonces qui attendent, jamais devant la plaque montrée', () => {
    const queue = queueOf(announcement('a'), announcement('b'), request('r'));
    expect(currentPlaque(queue)?.id).toBe('a');
    expect(idsOf(queue)).toEqual(['a', 'r', 'b']);
    expect(currentPlaque(dismissPlaqueFrom(queue, 'a'))?.id).toBe('r');
  });

  test('une demande qui arrive sur une file vide, ou derrière des demandes, se range à la suite', () => {
    expect(idsOf(queueOf(request('r1')))).toEqual(['r1']);
    expect(idsOf(queueOf(request('r1'), request('r2'), announcement('a')))).toEqual(['r1', 'r2', 'a']);
    expect(idsOf(queueOf(announcement('a'), request('r1'), request('r2')))).toEqual(['a', 'r1', 'r2']);
  });

  test('une attente se range comme une demande', () => {
    expect(idsOf(queueOf(announcement('a'), announcement('b'), waiting('w')))).toEqual(['a', 'w', 'b']);
  });

  test('une plaque reposée garde sa place, même pour une demande qui attendait derrière', () => {
    const queue = queueOf(announcement('a'), announcement('b'), request('r'));
    expect(idsOf(enqueuePlaque(queue, { ...request('r'), text: 'Autre ?' }))).toEqual(['a', 'r', 'b']);
  });

  test('retirer une plaque inconnue ne change rien (même référence)', () => {
    const queue = queueOf(announcement('a'));
    expect(dismissPlaqueFrom(queue, 'z')).toBe(queue);
  });

  test('une annonce part seule au bout de 4 s ; une demande et une attente attendent leur réponse', () => {
    expect(plaqueAutoDismissMs(announcement('a'))).toBe(ANNOUNCEMENT_MS);
    expect(ANNOUNCEMENT_MS).toBe(4_000);
    expect(plaqueAutoDismissMs(request('r'))).toBeNull();
    expect(plaqueAutoDismissMs(waiting('w'))).toBeNull();
    expect(isPlaqueRequest(waiting('w'))).toBe(true);
    expect(isPlaqueRequest(announcement('a'))).toBe(false);
  });

  test('la file n’est jamais mutée', () => {
    const queue = queueOf(announcement('a'));
    const snapshot = [...queue];
    enqueuePlaque(queue, request('r'));
    dismissPlaqueFrom(queue, 'a');
    expect(queue).toEqual(snapshot);
  });
});
