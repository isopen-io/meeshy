import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useDialogExit } from './dialog-exit';

/**
 * Une feuille remplacée par une autre se ferme en se démontant, et le navigateur
 * POSTE son `close` après coup. Sous Preact l'écouteur vit encore sur le nœud
 * parti : ce `close` annulait la feuille suivante (#26974, « Visibilité… » sur une story).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root; host: HTMLElement }[] = [];

function Dialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useDialogExit(ref, { kind: 'bottom' });
  return <dialog ref={ref} />;
}

const mount = () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(<Dialog />));
  mounted.push({ root, host });
  const dialog = host.querySelector('dialog');
  if (dialog === null) throw new Error('dialogue absent');
  const closes: string[] = [];
  dialog.addEventListener('close', (event) => closes.push(event.type));
  return { root, dialog, closes };
};

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

describe('le `close` d’un dialogue démonté par son hôte', () => {
  test('monté, il atteint l’hôte', () => {
    const { dialog, closes } = mount();
    dialog.dispatchEvent(new Event('close'));
    expect(closes.length).toBe(1);
  });

  test('démonté, il n’annule plus rien', () => {
    const { root, dialog, closes } = mount();
    act(() => root.unmount());
    dialog.dispatchEvent(new Event('close'));
    expect(closes.length).toBe(0);
  });
});
