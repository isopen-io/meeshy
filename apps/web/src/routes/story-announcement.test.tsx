import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoryAnnouncement } from './story-announcement';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

describe('StoryAnnouncement — l’issue d’un geste se VOIT, et ne se dit qu’une fois', () => {
  test('au repos, seule la région vivante existe, vide, et aucune capsule', async () => {
    const host = await mounter.mount(<StoryAnnouncement text="" />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
    expect(host.querySelector('[data-story-notice-capsule]')).toBeNull();
  });

  test('une annonce paraît dans une capsule de verre visible, masquée au lecteur d’écran, sous la barre haute', async () => {
    const host = await mounter.mount(<StoryAnnouncement text="Commentaires désactivés" />);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Commentaires désactivés');
    const capsule = host.querySelector<HTMLElement>('[data-story-notice-capsule]');
    expect(capsule?.textContent).toBe('Commentaires désactivés');
    expect(capsule?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(capsule?.hasAttribute('data-layer-motion')).toBe(true);
    expect(capsule?.className).toContain('glass');
  });

  test('l’annonce effacée, la capsule sort en fondu puis disparaît', async () => {
    const host = await mounter.mount(<StoryAnnouncement text="Contenu retiré" />);
    await mounter.rerender(host, <StoryAnnouncement text="" />);
    expect(host.querySelector('[data-story-notice-capsule]')?.hasAttribute('data-leaving')).toBe(true);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 50)));
    expect(host.querySelector('[data-story-notice-capsule]')).toBeNull();
  });
});
