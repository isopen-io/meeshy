import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapPlaceTitle } from './unified-map-place-title';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();
const render = async (node: Parameters<typeof mount>[0]) => ({ container: await mount(node) });

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

describe('le titre de lieu imprimé sur la carte (#24074)', () => {
  test('un en-tête nommé du lieu, à son grain, sans bloc ni bouton, qui ne prend pas le doigt', async () => {
    const { container } = await render(<UnifiedMapPlaceTitle title={{ level: 'city', text: 'Paris' }} />);
    const heading = container.querySelector('[data-unified-map-place-title]');
    expect(heading?.getAttribute('role')).toBe('heading');
    expect(heading?.getAttribute('aria-level')).toBe('2');
    expect(heading?.getAttribute('data-unified-map-place-title')).toBe('city');
    expect(heading?.textContent).toBe('Paris');
    expect(heading?.className).toBe('map-place-title');
    expect(heading?.querySelector('button, a, [style*="background"]')).toBeNull();
  });

  test('sans nom connu, rien n’est monté : ni vide, ni attente', async () => {
    const { container } = await render(<UnifiedMapPlaceTitle title={null} />);
    expect(container.innerHTML).toBe('');
  });

  test('la taille suit la longueur du nom', async () => {
    const { container } = await render(<UnifiedMapPlaceTitle title={{ level: 'region', text: 'Provence-Alpes-Côte d’Azur' }} />);
    const heading = container.querySelector<HTMLElement>('[data-unified-map-place-title]');
    expect(heading?.style.getPropertyValue('--map-title-chars')).toBe('26');
  });
});
