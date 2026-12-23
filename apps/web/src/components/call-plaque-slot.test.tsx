import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from 'bun:test';

import { ANNOUNCEMENT_MS, type CallPlaque } from '@/lib/calls/call-plaque';
import { callPlaqueStore, clearPlaques, postPlaque } from '@/lib/calls/call-plaque-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallPlaqueSlot } from './call-plaque-slot';

/**
 * #24219 — LA PLAQUE de la pilule, rendue : une à la fois, une demande passe devant les annonces qui attendent,
 * l'annonce part seule à 4 s, la demande attend sa réponse, le lecteur d'écran l'entend poliment (alerte pour
 * un échec), dans les sept langues pour la croix. Mêmes vecteurs que `CallPlaqueQueueTests` d'iOS.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];

beforeAll(async () => {
  await Promise.all(LANGUAGES.map((language) => loadCallControlsCatalog(language)));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await import('./call-plaque-row');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => clearPlaques());
  jest.useRealTimers();
});

const announcement = (id: string, text: string, urgent = false): CallPlaque => ({ id, text, what: { kind: 'announcement' }, urgent });
const request = (id: string, text: string): CallPlaque => ({ id, text, what: { kind: 'request', accept: 'Autoriser', decline: 'Refuser' } });
const waiting = (id: string, text: string): CallPlaque => ({ id, text, what: { kind: 'waiting', cancel: 'Annuler' } });

const mount = async (language: InterfaceLanguage = 'fr') => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<CallPlaqueSlot language={language} />));
  const words = () => host.querySelector('[data-call-plaque-words]')?.textContent ?? null;
  const press = (action: string) => act(() => host.querySelector<HTMLElement>(`[data-call-plaque-action="${action}"]`)?.click());
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, words, press, done };
};

describe('la plaque dans la pilule', () => {
  test('`captions.bubble` (iOS) est dessiné en pictogramme masqué au lecteur d’écran, jamais écrit en toutes lettres (#25691)', async () => {
    const view = await mount();
    await act(async () => postPlaque({ ...request('transcription.permission', 'Transcrire votre voix ?'), symbol: 'captions.bubble' }));
    expect(view.host.querySelector('[data-call-plaque-symbol="captions.bubble"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(view.words()).not.toContain('captions.bubble');
    view.done();
  });

  test('aucune plaque ⇒ rien à voir, et deux régions muettes déjà posées pour le lecteur d’écran', async () => {
    const view = await mount();
    expect(view.host.querySelector('[data-call-plaque]')).toBeNull();
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe('');
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe('');
    view.done();
  });

  test('une plaque à la fois ; la suivante paraît quand la première se ferme', async () => {
    const view = await mount();
    await act(async () => {
      postPlaque(announcement('a', 'Un'));
      postPlaque(announcement('b', 'Deux'));
    });
    expect(view.words()).toBe('Un');
    await view.press('close');
    expect(view.words()).toBe('Deux');
    view.done();
  });

  test('une demande passe devant les annonces qui attendent, jamais devant celle qui est montrée', async () => {
    const view = await mount();
    await act(async () => {
      postPlaque(announcement('a', 'Un'));
      postPlaque(announcement('b', 'Deux'));
      postPlaque(request('r', 'Autoriser ?'));
    });
    expect(view.words()).toBe('Un');
    await view.press('close');
    expect(view.words()).toBe('Autoriser ?');
    view.done();
  });

  test('une annonce part seule au bout de 4 s ; reposée, elle repart pour 4 s', async () => {
    jest.useFakeTimers();
    const view = await mount();
    await act(async () => postPlaque(announcement('a', 'Un')));
    act(() => jest.advanceTimersByTime(ANNOUNCEMENT_MS - 1));
    expect(view.words()).toBe('Un');
    await act(async () => postPlaque(announcement('a', 'Un')));
    act(() => jest.advanceTimersByTime(ANNOUNCEMENT_MS - 1));
    expect(view.words()).toBe('Un');
    act(() => jest.advanceTimersByTime(1));
    expect(view.words()).toBeNull();
    view.done();
  });

  test('une plaque posée derrière l’annonce montrée ne relance pas ses 4 s (`.task(id: plaque)` d’iOS)', async () => {
    jest.useFakeTimers();
    const view = await mount();
    await act(async () => postPlaque(announcement('a', 'Un')));
    act(() => jest.advanceTimersByTime(ANNOUNCEMENT_MS - 1_000));
    await act(async () => postPlaque(request('r', 'Autoriser ?')));
    await act(async () => postPlaque(announcement('b', 'Deux')));
    expect(view.words()).toBe('Un');
    act(() => jest.advanceTimersByTime(1_000));
    expect(view.words()).toBe('Autoriser ?');
    view.done();
  });

  test('une demande attend sa réponse : refuser répond faux, accepter vrai, et la plaque se ferme', async () => {
    jest.useFakeTimers();
    const view = await mount();
    const answers: boolean[] = [];
    await act(async () => postPlaque(request('r', 'Autoriser ?'), (accepted) => answers.push(accepted)));
    act(() => jest.advanceTimersByTime(60_000));
    expect(view.words()).toBe('Autoriser ?');
    await view.press('accept');
    expect(answers).toEqual([true]);
    expect(view.words()).toBeNull();
    await act(async () => postPlaque(request('r', 'Autoriser ?'), (accepted) => answers.push(accepted)));
    await view.press('decline');
    expect(answers).toEqual([true, false]);
    view.done();
  });

  test('une attente n’offre qu’« Annuler », et reste', async () => {
    jest.useFakeTimers();
    const view = await mount();
    const answers: boolean[] = [];
    await act(async () => postPlaque(waiting('w', 'En attente…'), (accepted) => answers.push(accepted)));
    act(() => jest.advanceTimersByTime(60_000));
    expect(view.words()).toBe('En attente…');
    expect(view.host.querySelector('[data-call-plaque-action="cancel"]')?.textContent).toBe('Annuler');
    expect(view.host.querySelector('[data-call-plaque-action="close"]')).toBeNull();
    await view.press('cancel');
    expect(answers).toEqual([false]);
    view.done();
  });

  test('le lecteur d’écran entend l’annonce en statut poli, l’échec en alerte, une seule fois', async () => {
    const view = await mount();
    await act(async () => postPlaque(announcement('a', 'Nadia a coupé votre micro')));
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe('Nadia a coupé votre micro');
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe('');
    expect(view.host.querySelector('[data-call-plaque-words]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => postPlaque(announcement('a', 'Impossible d’inviter Bruno', true)));
    expect(view.host.querySelector('[role="alert"]')?.textContent).toBe('Impossible d’inviter Bruno');
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe('');
    view.done();
  });

  test('la croix d’une annonce a sa cible de 44 px et son nom dans la langue, les sept', async () => {
    const names: Record<string, string> = {};
    for (const language of LANGUAGES) {
      const view = await mount(language);
      await act(async () => postPlaque(announcement('a', 'x')));
      const close = view.host.querySelector('[data-call-plaque-action="close"]');
      expect(close?.className).toContain('size-11');
      names[language] = close?.getAttribute('aria-label') ?? '';
      view.done();
      act(() => clearPlaques());
    }
    expect(Object.values(names).every((name) => name !== '' && !name.startsWith('callControls.'))).toBe(true);
    expect(names.fr).toBe('Fermer');
    expect(new Set(Object.values(names)).size).toBeGreaterThan(5);
  });

  test('chaque action de la plaque s’enfonce sous le doigt, comme les puces d’iOS (`CallPressButtonStyle`, #21935)', async () => {
    const view = await mount();
    const pressed = () => [...view.host.querySelectorAll('[data-call-plaque-action]')].map((node) => node.classList.contains('call-button-press'));
    await act(async () => postPlaque(announcement('a', 'Un')));
    expect(pressed()).toEqual([true]);
    act(() => clearPlaques());
    await act(async () => postPlaque(request('r', 'Autoriser ?')));
    expect(pressed()).toEqual([true, true]);
    act(() => clearPlaques());
    await act(async () => postPlaque(waiting('w', 'En attente…')));
    expect(pressed()).toEqual([true]);
    view.done();
  });

  test('« Autoriser » se peint aux jetons de la charte, comme `CallPlaqueChip` d’iOS : fond `on-media`, encre `indigo-950` (#25630)', async () => {
    const view = await mount();
    await act(async () => postPlaque(request('r', 'Autoriser ?')));
    const face = (action: string) => view.host.querySelector(`[data-call-plaque-action="${action}"] span`)?.className.split(/\s+/) ?? [];
    expect(['bg-on-media', 'text-[var(--ios-indigo-950)]'].filter((name) => !face('accept').includes(name))).toEqual([]);
    expect(face('accept').filter((name) => /^(bg-white|bg-black|text-neutral-|text-white)/.test(name))).toEqual([]);
    expect(['glass-call-disc', 'text-on-media'].filter((name) => !face('decline').includes(name))).toEqual([]);
    view.done();
  });

  test('le magasin vide, la pilule ne garde rien', async () => {
    const view = await mount();
    await act(async () => postPlaque(announcement('a', 'Un')));
    act(() => clearPlaques());
    expect(view.words()).toBeNull();
    expect(callPlaqueStore.getState().queue).toEqual([]);
    view.done();
  });
});

describe('le siège de la plaque (#24229) : la pilule dit qu’elle porte la file, la feuille hors pilule lit ce siège', () => {
  test('montrée, la place tient un siège ; rangée autour des sous-titres, puis partie, elle le rend', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    expect(callPlaqueStore.getState().seats).toBe(0);
    await act(async () => root.render(<CallPlaqueSlot language="fr" />));
    expect(callPlaqueStore.getState().seats).toBe(1);
    await act(async () => root.render(<CallPlaqueSlot language="fr" shown={false} />));
    expect(callPlaqueStore.getState().seats).toBe(0);
    await act(async () => root.render(<CallPlaqueSlot language="fr" />));
    expect(callPlaqueStore.getState().seats).toBe(1);
    act(() => root.unmount());
    host.remove();
    expect(callPlaqueStore.getState().seats).toBe(0);
  });
});
