import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { REEL_STUDIO, REEL_SUNSET_EN } from '@/lib/api/fixtures-reels';
import { resolveFeedCardModel, type FeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ReelPage } from './reel-page';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const NOW = new Date('2026-09-14T09:00:00.000Z');
const modelOf = (post: FeedPost): FeedCardModel => resolveFeedCardModel(post, { preferredLanguages: ['fr'], now: NOW });
const LONG = `${Array.from({ length: 34 }, (_, i) => `mot${i}`).join(' ')} @nour #voyage`;

const mounted: { readonly root: Root; readonly container: HTMLElement }[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, container }) => {
    act(() => root.unmount());
    container.remove();
  });
});

async function mount(model: FeedCardModel): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(
      <ReelPage
        model={model}
        index={0}
        count={1}
        mode="warm"
        soundOn={false}
        language="fr"
        preferredLanguages={['fr']}
        onToggleSound={() => undefined}
        onGesture={() => undefined}
        onShare={() => undefined}
        onSoundBlocked={() => undefined}
      />,
    );
  });
  return container;
}

const caption = (el: ParentNode) => el.querySelector<HTMLElement>('[data-reel-caption]');

describe('la légende d’un réel se lit en entier', () => {
  test('une longue légende montre ses 15 premiers mots et une invite à déplier', async () => {
    const el = await mount(modelOf({ ...REEL_STUDIO, content: LONG }));
    expect(caption(el)?.textContent).toBe(`${Array.from({ length: 15 }, (_, i) => `mot${i}`).join(' ')}…`);
    const more = el.querySelector<HTMLButtonElement>('[data-reel-caption-more]');
    expect(more?.textContent).toBe('voir plus');
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    expect(more?.style.minHeight).toBe('44px');
  });

  test('déplier rend le texte entier, défilable dans une hauteur bornée, avec ses mentions et hashtags', async () => {
    const el = await mount(modelOf({ ...REEL_STUDIO, content: LONG }));
    await act(async () => el.querySelector<HTMLButtonElement>('[data-reel-caption-more]')?.click());
    expect(caption(el)?.textContent).toContain('mot33');
    expect(caption(el)?.querySelector('a[href*="hashtag"]')).not.toBeNull();
    const frame = el.querySelector<HTMLElement>('[data-reel-caption-frame]');
    expect(frame?.style.overflowY).toBe('auto');
    expect(frame?.style.maxHeight).not.toBe('');
    expect(el.querySelector('[data-reel-caption-more]')?.textContent).toBe('voir moins');
    expect(el.querySelector('[data-reel-caption-more]')?.getAttribute('aria-expanded')).toBe('true');
  });

  test('une légende courte n’offre rien à déplier', async () => {
    const el = await mount(modelOf(REEL_STUDIO));
    expect(caption(el)?.textContent).toBe('Premier essai de la chorégraphie, on garde le rythme.');
    expect(el.querySelector('[data-reel-caption-more]')).toBeNull();
  });
});

describe('la légende traduite d’un réel ouvre son original', () => {
  test('la pastille du Prisme bascule le texte et sa langue', async () => {
    const el = await mount(modelOf(REEL_SUNSET_EN));
    expect(caption(el)?.textContent).toBe('L’heure dorée sur le port, avec le son.');
    expect(caption(el)?.getAttribute('lang')).toBe('fr');
    const toggle = el.querySelector<HTMLButtonElement>('[data-reel-caption-prism] [data-prism-toggle]');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
    await act(async () => toggle?.click());
    expect(caption(el)?.textContent).toBe('Golden hour on the harbour, sound on.');
    expect(caption(el)?.getAttribute('lang')).toBe('en');
  });

  test('une légende non traduite n’annonce rien', async () => {
    const el = await mount(modelOf(REEL_STUDIO));
    expect(el.querySelector('[data-reel-caption-prism] [data-prism-toggle]')).toBeNull();
  });
});
