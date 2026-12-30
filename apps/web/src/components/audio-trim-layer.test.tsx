import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, lazy } from 'react';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { pendingAttachmentOf } from '@/lib/send/attachments';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AudioTrimLayer } from './audio-trim-layer';

/** #26814 — « Éditer » un son montre un cercle dès le geste : l'éditeur vit dans son propre morceau, qu'un réseau lent fait attendre. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const vocal = () => pendingAttachmentOf(new File([new Uint8Array([1, 2])], 'vocal.webm', { type: 'audio/webm' }));

describe('l’éditeur d’un son, tant qu’il se charge', () => {
  test('un cercle nommé paraît, et ✕ en sort', async () => {
    const waiting = lazy(() => new Promise<never>(() => undefined));
    let left = 0;
    await mount(<AudioTrimLayer attachment={vocal()} onDone={() => undefined} onCancel={() => (left += 1)} editor={waiting} />);
    const ring = document.querySelector('[data-studio-opening] [data-kit-progress-ring]');
    expect(ring?.getAttribute('aria-label')).toBe('vocal.webm');
    expect(ring?.getAttribute('aria-valuetext')).toBe('Chargement…');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-studio-opening-cancel]')?.click());
    expect(left).toBe(1);
  });
});
