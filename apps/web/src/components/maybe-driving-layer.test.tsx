import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadMotionCatalog } from '@/lib/i18n-motion-catalog';
import { maybeDrivingStore } from '@/lib/motion/maybe-driving-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import MaybeDrivingLayer, { MaybeDrivingPanel } from './maybe-driving-layer';

/**
 * « PEUT-ÊTRE AU VOLANT » AVANT UN APPEL (#18754, ACT-02) — l'avertissement nomme la personne sans dire qu'elle
 * CONDUIT, dit pourquoi « peut-être », offre « Appeler quand même » et « Annuler » en cibles de 44 px, et ne bloque rien :
 * chaque bouton referme l'avertissement, un seul compose.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadMotionCatalog('fr'), loadMotionCatalog('ar')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  maybeDrivingStore.setState({ held: null });
});

describe('le panneau', () => {
  test('il nomme la personne, « peut-être au volant », dit pourquoi, et offre deux gestes de 44 px', () => {
    const html = renderToStaticMarkup(<MaybeDrivingPanel name="Awa" language="fr" onCall={noop} onCancel={noop} />);
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-label="Awa est peut-être au volant"');
    expect(html).toContain('Son téléphone indique un trajet en voiture, sans savoir qui tient le volant.');
    expect(html).not.toMatch(/condui/i);
    expect(html).toContain('>Appeler quand même<');
    expect(html).toContain('>Annuler<');
    expect(html.match(/min-h-11/g)?.length).toBe(2);
  });

  test('sans nom connu, il ne nomme personne', () => {
    const html = renderToStaticMarkup(<MaybeDrivingPanel name="" language="fr" onCall={noop} onCancel={noop} />);
    expect(html).toContain('aria-label="Cette personne est peut-être au volant"');
  });

  test('en arabe, la page se lit de droite à gauche', () => {
    const html = renderToStaticMarkup(<MaybeDrivingPanel name="Awa" language="ar" onCall={noop} onCancel={noop} />);
    expect(html).toContain('dir="rtl"');
  });
});

describe('la couche', () => {
  const held = { conversationId: 'conv-awa', media: 'audio' as const, title: 'Awa', avatar: null, isGroup: false, peerKey: 'b'.repeat(24) };

  test('rien tant qu’aucun appel n’est retenu', async () => {
    const host = await mount(<MaybeDrivingLayer language={() => 'fr'} />);
    expect(host.innerHTML).toBe('');
  });

  test('« Annuler » referme sans appeler', async () => {
    const placed: unknown[] = [];
    maybeDrivingStore.setState({ held });
    const host = await mount(<MaybeDrivingLayer language={() => 'fr'} call={(request) => placed.push(request)} />);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-maybe-driving-action="cancel"]')?.click());
    expect(maybeDrivingStore.getState().held).toBeNull();
    expect(placed).toEqual([]);
  });

  test('Échap vaut « Annuler »', async () => {
    const placed: unknown[] = [];
    maybeDrivingStore.setState({ held });
    await mount(<MaybeDrivingLayer language={() => 'fr'} call={(request) => placed.push(request)} />);
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(maybeDrivingStore.getState().held).toBeNull();
    expect(placed).toEqual([]);
  });

  test('« Appeler quand même » compose l’appel retenu, tel quel', async () => {
    const placed: unknown[] = [];
    maybeDrivingStore.setState({ held });
    const host = await mount(<MaybeDrivingLayer language={() => 'fr'} call={(request) => placed.push(request)} />);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-maybe-driving-action="call"]')?.click());
    expect(maybeDrivingStore.getState().held).toBeNull();
    expect(placed).toEqual([held]);
  });
});
