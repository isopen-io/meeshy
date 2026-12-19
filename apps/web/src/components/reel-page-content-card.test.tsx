import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { REEL_STUDIO } from '@/lib/api/fixtures-reels';
import { postQueryKey } from '@/lib/api/publication-detail';
import type { SocialEventV2Input } from '@/lib/api/social-events-v2-types';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { readingTelemetry } from '@/lib/view/reading-telemetry';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ReelPage } from './reel-page';

/**
 * **LA LÉGENDE D'UN RÉEL SUIT LA LOI DE CELLE D'UNE STORY (#19363, décision
 * #21305).** Le lien d'un contenu Meeshy écrit dans la légende devient sa
 * carte sous la légende, et son adresse quitte le texte lu. La carte prend
 * ses gestes : la toucher ne met pas le réel en pause. Les autres liens
 * restent touchables, chacun à sa place (dans l'app, ou dans un nouvel onglet).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  /* Les modules chargés à la demande, résolus une fois avant les témoins : un
     premier import à froid ne tient pas dans les tours de `settle`. */
  await Promise.all([import('./caption-content-card'), import('./content-link-cards')]);
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly container: HTMLElement }[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, container }) => {
    act(() => root.unmount());
    container.remove();
  });
});

/** Les modules chargés à la demande (légende à carte, carte) se résolvent sur quelques tours de boucle. */
const settle = async (rounds = 8): Promise<void> => {
  if (rounds === 0) return;
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await settle(rounds - 1);
};

const NOW = new Date('2026-09-14T09:00:00.000Z');
const SHARED_ID = '66f0c0ffee0000000000c0de';
const REEL_ID = '66f0c0ffee0000000000feed';

const SHARED: FeedPost = {
  id: SHARED_ID,
  type: 'POST',
  createdAt: '2026-09-14T08:00:00.000Z',
  content: 'La recette du mafé',
  originalLanguage: 'fr',
  author: { id: 'u-kofi', username: 'kofi', displayName: 'Kofi Mensah', avatar: null },
  viewCount: 40,
};

async function reelWithCaption(content: string): Promise<HTMLElement> {
  const client = new QueryClient();
  client.setQueryData(postQueryKey(SHARED_ID), SHARED);
  const model = resolveFeedCardModel({ ...REEL_STUDIO, id: REEL_ID, content }, { preferredLanguages: ['fr'], now: NOW });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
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
        />
      </QueryClientProvider>,
    );
  });
  await settle();
  return container;
}

const captionOf = (el: ParentNode) => el.querySelector<HTMLElement>('[data-reel-caption]');
const cardSlotOf = (el: ParentNode) => el.querySelector<HTMLElement>('[data-reel-content-card]');

describe('le lien d’un contenu dans la légende d’un réel devient sa carte', () => {
  test('la carte du post paraît sous la légende, et l’adresse quitte le texte lu', async () => {
    const el = await reelWithCaption(`La recette de Kofi https://meeshy.me/post/${SHARED_ID}`);
    const slot = cardSlotOf(el);
    expect(slot?.querySelector('[data-content-card="card"]') ?? null).not.toBeNull();
    expect(captionOf(el)?.textContent).toBe('La recette de Kofi');
    expect(el.querySelector('[data-reel-chrome]')?.textContent).not.toContain(`/post/${SHARED_ID}`);
  });

  test('la carte prend ses gestes : la toucher ne met pas le réel en pause', async () => {
    const el = await reelWithCaption(`La recette de Kofi https://meeshy.me/post/${SHARED_ID}`);
    const slot = cardSlotOf(el);
    expect(slot?.hasAttribute('data-claims-gesture')).toBe(true);
    expect(slot?.className).toContain('pointer-events-auto');
    expect(slot?.closest('[data-reel-surface]')).toBeNull();
  });

  test('la carte suit la légende, sous elle, dans la colonne du chrome', async () => {
    const el = await reelWithCaption(`La recette de Kofi https://meeshy.me/post/${SHARED_ID}`);
    const caption = captionOf(el);
    const slot = cardSlotOf(el);
    expect(caption === null || slot === null ? 0 : caption.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(slot?.closest('[data-reel-chrome]')).not.toBeNull();
  });

  test('seule la carte prend le geste : son cadre ne s’étire pas sur la largeur du chrome', async () => {
    const el = await reelWithCaption(`La recette de Kofi https://meeshy.me/post/${SHARED_ID}`);
    expect(cardSlotOf(el)?.className ?? '').toMatch(/\bself-start\b/);
  });

  test('un partage nu n’est plus que sa carte : aucune légende vide ne reste', async () => {
    const el = await reelWithCaption(`https://meeshy.me/post/${SHARED_ID}`);
    expect(cardSlotOf(el)?.querySelector('[data-content-card="card"]') ?? null).not.toBeNull();
    expect(captionOf(el)).toBeNull();
  });

  test('le réel ne se cite pas lui-même', async () => {
    const el = await reelWithCaption(`Mon réel https://meeshy.me/reel/${REEL_ID}`);
    expect(cardSlotOf(el)).toBeNull();
    expect(el.querySelector('[data-content-card]')).toBeNull();
  });

  test('une légende sans lien de contenu ne monte aucune carte', async () => {
    const el = await reelWithCaption('Premier essai de la chorégraphie.');
    expect(captionOf(el)?.textContent).toBe('Premier essai de la chorégraphie.');
    expect(cardSlotOf(el)).toBeNull();
  });
});

describe('les autres liens de la légende d’un réel restent touchables', () => {
  test('un lien externe s’ouvre dans un nouvel onglet, sans prise sur la page', async () => {
    const el = await reelWithCaption('Le tuto https://example.com/mafe');
    const link = captionOf(el)?.querySelector<HTMLAnchorElement>('a[href="https://example.com/mafe"]');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noopener');
    expect(link?.hasAttribute('data-claims-gesture')).toBe(true);
    expect(cardSlotOf(el)).toBeNull();
  });

  test('un lien meeshy.me qui n’est pas un contenu s’ouvre dans l’app', async () => {
    const el = await reelWithCaption('Mon profil https://meeshy.me/u/kofi');
    const link = captionOf(el)?.querySelector<HTMLAnchorElement>('a');
    expect(link?.getAttribute('href')).toBe('/u/kofi');
    expect(link?.hasAttribute('target')).toBe(false);
    expect(cardSlotOf(el)).toBeNull();
  });
});

/** Le chemin de la légende jusqu'à la colonne du chrome : chaque niveau et sa disposition. */
const layoutPathOf = (el: ParentNode): readonly string[] => {
  const climb = (node: Element | null, path: readonly string[]): readonly string[] =>
    node === null || node.hasAttribute('data-viewer-caption') ? path : climb(node.parentElement, [...path, node.className]);
  return climb(el.querySelector('[data-reel-caption-frame]'), []);
};

describe('une légende qui porte un lien se dispose comme une légende sans lien', () => {
  test('la légende garde sa place dans la colonne du chrome, sa pastille au bord', async () => {
    const plain = layoutPathOf(await reelWithCaption('Premier essai de la chorégraphie.'));
    const linked = layoutPathOf(await reelWithCaption('Le tuto https://example.com/mafe'));
    expect(plain.length).toBeGreaterThan(0);
    expect(linked).toEqual(plain);
  });
});

describe('un tap dans la carte appartient au contenu cité, pas au réel', () => {
  test('toucher l’auteur du post cité n’émet aucun profile_tap au nom du réel', async () => {
    const recorded: SocialEventV2Input[] = [];
    const original = readingTelemetry.recordV2;
    const keepHere = (event: Event) => event.preventDefault();
    readingTelemetry.recordV2 = (event) => void recorded.push(event);
    window.addEventListener('click', keepHere, true);
    try {
      const el = await reelWithCaption(`La recette de Kofi https://meeshy.me/post/${SHARED_ID}`);
      const author = cardSlotOf(el)?.querySelector<HTMLElement>('a[href="/u/kofi"]') ?? null;
      expect(author).not.toBeNull();
      await act(async () => author?.click());
      expect(recorded.filter((event) => event.type === 'interaction' && event.target.id === REEL_ID)).toHaveLength(0);
    } finally {
      window.removeEventListener('click', keepHere, true);
      readingTelemetry.recordV2 = original;
    }
  });
});
