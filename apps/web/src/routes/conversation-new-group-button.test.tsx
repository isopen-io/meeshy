import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GroupCreateButton } from './conversation-new-group';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let mounted: { readonly host: HTMLDivElement; readonly root: Root } | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  if (mounted === null) return;
  const { host, root } = mounted;
  act(() => root.unmount());
  host.remove();
  mounted = null;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mount = (busy: boolean, ready = true): HTMLButtonElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted = { host, root };
  act(() => root.render(<GroupCreateButton formId="f" busy={busy} online ready={ready} />));
  return host.querySelector('button') as HTMLButtonElement;
};

describe('GroupCreateButton — l’envoi ne change pas la largeur du bouton de barre (#21704)', () => {
  test('pendant l’envoi, le libellé reste « Créer » et une attente se superpose', () => {
    const idle = mount(false);
    expect(idle.textContent).toBe('Créer');
    expect(idle.querySelector('[data-group-submit-pending]')).toBeNull();
    act(() => mounted?.root.unmount());
    mounted?.host.remove();
    mounted = null;
    const busy = mount(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.textContent).toBe('Créer');
    const pending = busy.querySelector('[data-group-submit-pending]');
    expect(pending?.getAttribute('aria-hidden')).toBe('true');
    expect(pending?.querySelector('.new-person-spinner')).not.toBeNull();
  });
});

describe('GroupCreateButton — « Créer » attend un nom de groupe, comme iOS (#21704)', () => {
  test('brouillon pas prêt : le bouton est désactivé', () => {
    expect(mount(false, false).disabled).toBe(true);
  });

  test('brouillon prêt : le bouton est actionnable', () => {
    expect(mount(false, true).disabled).toBe(false);
  });
});
