import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { useState } from 'react';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FeedCarouselChrome } from './feed-carousel-chrome';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const labels = { previous: 'Média précédent', next: 'Média suivant' };

function Host({ count }: { readonly count: number }) {
  const [page, setPage] = useState(0);
  return (
    <div className="relative">
      <FeedCarouselChrome page={page} count={count} labels={labels} onPrevious={() => setPage((p) => p - 1)} onNext={() => setPage((p) => p + 1)} />
    </div>
  );
}

describe('le chrome d’un carrousel du fil', () => {
  test('les flèches posées sur le média sont des boutons de verre du kit, cible de 44', async () => {
    const host = await mounter.mount(<Host count={3} />);
    const next = host.querySelector<HTMLElement>('[data-feed-carousel-arrow="forward"]');
    expect(next).not.toBeNull();
    expect(next?.closest('button')?.classList.contains('kit-btn')).toBe(true);
    expect(next?.closest('button')?.getAttribute('aria-label')).toBe('Média suivant');
    expect(next?.closest('button')?.outerHTML).not.toContain('var(--color-scrim)');
  });

  test('le chiffre courant roule quand la page change, le total reste immobile', async () => {
    const host = await mounter.mount(<Host count={3} />);
    const next = host.querySelector<HTMLElement>('[data-feed-carousel-arrow="forward"]')?.closest('button') ?? null;
    await mounter.click(next);
    const counter = host.querySelector('[data-feed-media-counter]');
    expect(counter?.textContent).toBe('2 / 3');
    expect(counter?.querySelector('.kit-count-roll')?.textContent).toBe('2');
    expect(counter?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('les flèches du carrousel ne masquent pas le média', () => {
  test('un disque de 36 dans une cible de 44', async () => {
    const host = await mounter.mount(<Host count={3} />);
    const button = host.querySelector<HTMLElement>('[data-feed-carousel-arrow="forward"]')?.closest('button') ?? null;
    expect(button?.style.getPropertyValue('--kit-btn-d')).toBe('36px');
    expect(button?.style.getPropertyValue('--kit-btn-slack')).toBe('4px');
  });
});
