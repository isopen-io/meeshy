import { describe, expect, test } from 'bun:test';

import type { CallPlaque } from './call-plaque';
import { answerPlaque, clearPlaques, createCallPlaqueStore, dismissPlaque, postPlaque, shownPlaque } from './call-plaque-store';

const announcement = (id: string, text = 'Info'): CallPlaque => ({ id, text, what: { kind: 'announcement' } });
const request = (id: string): CallPlaque => ({ id, text: 'Autoriser ?', what: { kind: 'request', accept: 'Autoriser', decline: 'Refuser' } });

describe('le magasin de la plaque', () => {
  test('poser, montrer la première, fermer : la suivante prend la place', () => {
    const store = createCallPlaqueStore();
    postPlaque(announcement('a'), undefined, store);
    postPlaque(announcement('b'), undefined, store);
    expect(shownPlaque(store.getState())?.id).toBe('a');
    dismissPlaque('a', store);
    expect(shownPlaque(store.getState())?.id).toBe('b');
  });

  test('reposer une annonce fait croître `seq` : sa minuterie repart', () => {
    const store = createCallPlaqueStore();
    postPlaque(announcement('a', 'Un'), undefined, store);
    const first = store.getState().seq;
    postPlaque(announcement('a', 'Un'), undefined, store);
    expect(store.getState().seq).toBeGreaterThan(first);
    expect(store.getState().queue).toHaveLength(1);
  });

  test('répondre à une demande lance SA réponse une fois et ferme la plaque', () => {
    const store = createCallPlaqueStore();
    const answers: boolean[] = [];
    postPlaque(request('r'), (accepted) => answers.push(accepted), store);
    answerPlaque('r', true, store);
    answerPlaque('r', false, store);
    expect(answers).toEqual([true]);
    expect(shownPlaque(store.getState())).toBeNull();
  });

  test('refuser répond faux', () => {
    const store = createCallPlaqueStore();
    const answers: boolean[] = [];
    postPlaque(request('r'), (accepted) => answers.push(accepted), store);
    answerPlaque('r', false, store);
    expect(answers).toEqual([false]);
  });

  test('fermer une demande sans y répondre oublie sa réponse', () => {
    const store = createCallPlaqueStore();
    const answers: boolean[] = [];
    postPlaque(request('r'), (accepted) => answers.push(accepted), store);
    dismissPlaque('r', store);
    postPlaque(request('r'), undefined, store);
    answerPlaque('r', true, store);
    expect(answers).toEqual([]);
  });

  test('la fin de l’appel vide tout, réponses comprises', () => {
    const store = createCallPlaqueStore();
    const answers: boolean[] = [];
    postPlaque(request('r'), (accepted) => answers.push(accepted), store);
    postPlaque(announcement('a'), undefined, store);
    clearPlaques(store);
    expect(store.getState().queue).toEqual([]);
    answerPlaque('r', true, store);
    expect(answers).toEqual([]);
  });
});
