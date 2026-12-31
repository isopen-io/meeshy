import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { Announcer } from './use-live-announcer';
import { useLoadedAnnouncement } from './use-loaded-announcement';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

type Step = { readonly loading: boolean; readonly message: string | null; readonly busy?: boolean };

const said = (steps: readonly Step[]): readonly Parameters<Announcer['announce']>[] => {
  const calls: Parameters<Announcer['announce']>[] = [];
  const announce: Announcer['announce'] = (...args) => void calls.push(args);
  function Probe(step: Step) {
    useLoadedAnnouncement({ ...step, announce });
    return null;
  }
  root = createRoot(document.createElement('div'));
  steps.forEach((step) => act(() => root?.render(<Probe {...step} />)));
  return calls;
};

/** LA FIN D'UN CHARGEMENT SE DIT (#5791) : `aria-busy` retiré, un lecteur d'écran n'entendait rien. */
describe('useLoadedAnnouncement', () => {
  test('le contenu arrivé après le squelette se dit une fois, à l’oreille seulement', () => {
    expect(
      said([
        { loading: true, message: null },
        { loading: false, message: '3 conversations' },
        { loading: false, message: '3 conversations' },
        { loading: false, message: '4 conversations' },
      ]),
    ).toEqual([['3 conversations', 'neutral', 'ambient']]);
  });

  test('un contenu déjà en cache ne s’annonce pas : rien n’a chargé', () => {
    expect(said([{ loading: false, message: '3 conversations' }])).toEqual([]);
  });

  test('un échec se tait, et la reprise qui aboutit s’annonce', () => {
    expect(
      said([
        { loading: true, message: null },
        { loading: false, message: null },
        { loading: false, message: 'Fil chargé' },
      ]),
    ).toEqual([['Fil chargé', 'neutral', 'ambient']]);
  });

  test('un second chargement s’annonce à son tour', () => {
    expect(
      said([
        { loading: true, message: null },
        { loading: false, message: 'Fil chargé' },
        { loading: true, message: null },
        { loading: false, message: 'Fil chargé' },
      ]),
    ).toHaveLength(2);
  });

  /** #26868 — le fil ouvert sur un favori se disait « chargé » pendant « Recherche… ». */
  test('tant qu’un autre chargement court, la fin du premier attend', () => {
    const opening: readonly Step[] = [
      { loading: true, message: null },
      { loading: false, message: 'Fil chargé', busy: true },
    ];
    expect(said(opening)).toEqual([]);
    act(() => root?.unmount());
    expect(said([...opening, { loading: false, message: 'Fil chargé', busy: false }])).toEqual([['Fil chargé', 'neutral', 'ambient']]);
  });

  test('un chargement qui reprend retire l’annonce de fin, et sa propre fin reste muette', () => {
    expect(
      said([
        { loading: true, message: null },
        { loading: false, message: 'Fil chargé', busy: false },
        { loading: false, message: 'Fil chargé', busy: true },
        { loading: false, message: 'Fil chargé', busy: false },
      ]),
    ).toEqual([
      ['Fil chargé', 'neutral', 'ambient'],
      ['', 'neutral', 'ambient'],
    ]);
  });
});
