import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { typingStore, type TypingEntry } from './typing-store';
import { useTypists } from './use-typists';

/**
 * LE MAINTIEN D'UN FRAPPEUR NE RE-REND PAS LE FIL (#22414).
 *
 * Un pair qui écrit renvoie `typing:start` toutes les trois secondes. Chaque
 * maintien remplaçait son entrée (nouvelle échéance), donc le tableau du
 * magasin, donc tout l'écran du fil qui s'y abonne : profil du 2026-12-06
 * (Chromium, processeur ×4), deux à quatre images perdues à chaque maintien,
 * pendant que le lecteur écrit lui-même. Ce que l'écran MONTRE — qui écrit,
 * sous quel nom — ne change pas : il ne doit pas se re-rendre.
 *
 * `typingStore` est le magasin partagé : chaque témoin a sa conversation, et le
 * fichier le rend vide (une frappe laissée allumée arme la pastille des suivants).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  typingStore.setState({ byConversation: {} });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root; container: HTMLDivElement }[] = [];

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

function mount(conversationId: string): { readonly renders: () => number; readonly typists: () => readonly TypingEntry[] } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const seen = { renders: 0, typists: [] as readonly TypingEntry[] };
  function Harness() {
    seen.renders += 1;
    seen.typists = useTypists(conversationId, 'u-moi');
    return null;
  }
  act(() => root.render(<Harness />));
  return { renders: () => seen.renders, typists: () => seen.typists };
}

const start = (conversationId: string, userId: string, displayName: string) =>
  act(() => typingStore.getState().start(conversationId, { userId, displayName }, Date.now()));

test("le maintien d'un frappeur déjà affiché ne re-rend pas l'écran", () => {
  const probe = mount('c-maintien');
  start('c-maintien', 'u-amina', 'Amina Diallo');
  const afterAppearance = probe.renders();
  expect(probe.typists().map((t) => t.userId)).toEqual(['u-amina']);

  start('c-maintien', 'u-amina', 'Amina Diallo');
  start('c-maintien', 'u-amina', 'Amina Diallo');

  expect(probe.renders()).toBe(afterAppearance);
  expect(probe.typists().map((t) => t.displayName)).toEqual(['Amina Diallo']);
});

test("un second frappeur, un nom qui change et un arrêt re-rendent l'écran", () => {
  const probe = mount('c-roster');
  start('c-roster', 'u-amina', 'Amina Diallo');
  const first = probe.renders();

  start('c-roster', 'u-kwame', 'Kwame Mensah');
  expect(probe.renders()).toBe(first + 1);
  expect(probe.typists().map((t) => t.userId)).toEqual(['u-amina', 'u-kwame']);

  start('c-roster', 'u-amina', 'Amina D.');
  expect(probe.renders()).toBe(first + 2);
  expect(probe.typists().map((t) => t.displayName)).toEqual(['Amina D.', 'Kwame Mensah']);

  act(() => typingStore.getState().stop('c-roster', 'u-kwame'));
  expect(probe.renders()).toBe(first + 3);
  expect(probe.typists().map((t) => t.userId)).toEqual(['u-amina']);
});

test("le frappeur qui reparaît après un arrêt se montre, avec l'échéance de SON retour", () => {
  const probe = mount('c-retour');
  start('c-retour', 'u-amina', 'Amina Diallo');
  act(() => typingStore.getState().stop('c-retour', 'u-amina'));
  expect(probe.typists()).toEqual([]);
  const back = Date.now();
  start('c-retour', 'u-amina', 'Amina Diallo');
  expect(probe.typists().map((t) => t.userId)).toEqual(['u-amina']);
  expect(probe.typists()[0]?.expiresAt).toBeGreaterThanOrEqual(back);
});
