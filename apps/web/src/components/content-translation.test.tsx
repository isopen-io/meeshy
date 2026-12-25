import { act, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { PostComment } from '@/lib/api/publication-comments';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { chooseContentLanguage, clearTranslationChoices, translationChoiceStore } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { openTranslationSheet, translationSheetOpener } from '@/lib/translation/sheet-opener';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentRow } from './comment-row';
import { FeedPostCard } from './feed-post-card';

/**
 * « VOIR EN FRANÇAIS » SOUS UNE PUBLICATION ET UN COMMENTAIRE (#26315) — par
 * défaut l'original se lit ; un geste mène au français et en ramène ; ce qui
 * n'existe pas encore se demande ; la feuille s'ouvre de partout.
 */
const mounter = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadTranslationSheetCatalog('fr');
  await import('./content-translation-sheet');
  await import('@/lib/translation/live');
});
beforeEach(() => translationRequestStore.bind('u-me'));
afterEach(async () => {
  await mounter.unmountAll();
  clearTranslationChoices();
  translationRequestStore.bind(null);
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const postOf = (over: Partial<FeedPost> = {}): FeedPost =>
  ({
    id: 'p-1',
    type: 'POST',
    createdAt: '2026-12-24T09:00:00.000Z',
    author: { id: 'u-ana', displayName: 'Ana', username: 'ana' },
    content: 'See you tomorrow',
    originalLanguage: 'en',
    translations: { fr: { text: 'À demain' } },
    ...over,
  }) as FeedPost;

function Card({ post }: { readonly post: FeedPost }) {
  const preferredLanguages = useDisplayLanguages();
  const chosen = useContentChoices();
  return <FeedPostCard model={resolveFeedCardModel(post, { preferredLanguages, chosen, now: new Date('2026-12-24T10:00:00.000Z') })} />;
}

function Row({ comment }: { readonly comment: PostComment }) {
  return (
    <ul>
      <CommentRow comment={comment} postId="p-1" language="fr" preferredLanguages={useDisplayLanguages()} locale="fr" now={new Date('2026-12-24T10:00:00.000Z')} />
    </ul>
  );
}

const commentOf = (over: Partial<PostComment> = {}): PostComment =>
  ({
    id: 'c-1',
    content: 'See you tomorrow',
    createdAt: '2026-12-24T09:00:00.000Z',
    author: { id: 'u-ana', displayName: 'Ana', username: 'ana' },
    originalLanguage: 'en',
    translations: { fr: { text: 'À demain' } },
    ...over,
  }) as PostComment;

const SURFACES: Readonly<Record<string, { readonly id: string; readonly kind: string; readonly ready: () => ReactElement; readonly bare: () => ReactElement; readonly french: () => ReactElement }>> = {
  publication: {
    id: 'p-1',
    kind: 'post',
    ready: () => <Card post={postOf()} />,
    bare: () => <Card post={postOf({ translations: null })} />,
    french: () => <Card post={postOf({ content: 'À demain', originalLanguage: 'fr', translations: null })} />,
  },
  commentaire: {
    id: 'c-1',
    kind: 'comment',
    ready: () => <Row comment={commentOf()} />,
    bare: () => <Row comment={commentOf({ translations: null })} />,
    french: () => <Row comment={commentOf({ content: 'À demain', originalLanguage: 'fr', translations: null })} />,
  },
};

const actionOf = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-content-translation] button');
const press = (button: HTMLButtonElement | null) => act(async () => button?.click());

for (const [name, surface] of Object.entries(SURFACES))
  describe(`« Voir en français » — ${name}`, () => {
    test('par défaut l’original se lit, puis un geste mène au français et un autre en ramène', async () => {
      const host = await mounter.mount(surface.ready());
      expect(host.textContent).toContain('See you tomorrow');
      expect(host.textContent).not.toContain('À demain');
      expect(actionOf(host)?.textContent).toBe('Voir en français');

      await press(actionOf(host));
      expect(host.textContent).toContain('À demain');
      expect(host.querySelector('[lang="fr"]')?.textContent).toContain('À demain');
      expect(actionOf(host)?.textContent).toBe('Voir l’original');

      await press(actionOf(host));
      expect(host.textContent).toContain('See you tomorrow');
      expect(Object.keys(translationRequestStore.store.getState().entries)).toEqual([]);
    });

    test('ce qui n’existe pas encore se demande, l’original restant lisible', async () => {
      const host = await mounter.mount(surface.bare());
      await press(actionOf(host));
      await mounter.settleUntil(() => Object.keys(translationRequestStore.store.getState().entries).length === 1, 'la demande posée');
      const [entry] = Object.values(translationRequestStore.store.getState().entries);
      expect(entry?.request.target).toEqual({ kind: surface.kind, id: surface.id } as never);
      expect(entry?.request.targetLanguage).toBe('fr');
      expect(entry?.place).toMatchObject({ kind: 'post', postId: 'p-1' });
      expect(host.textContent).toContain('See you tomorrow');
    });

    test('« Traduction incorrecte » ne paraît que sous une traduction affichée (#26319)', async () => {
      const mayReport = async () => {
        const host = await mounter.mount(surface.ready());
        await act(async () => openTranslationSheet(surface.id));
        await mounter.settleUntil(() => host.ownerDocument.querySelector('[data-translation-sheet]') !== null, 'la feuille ouverte');
        const offered = host.ownerDocument.querySelector('[data-translation-report]') !== null;
        await mounter.unmountAll();
        return offered;
      };
      expect(await mayReport()).toBe(false);
      chooseContentLanguage(surface.id, 'fr');
      expect(await mayReport()).toBe(true);
    });

    test('rien sous un contenu que la personne sait lire', async () => {
      const host = await mounter.mount(surface.french());
      expect(actionOf(host)).toBeNull();
    });

    test('la feuille s’ouvre depuis le menu ou la pilule d’échec, une seule fois', async () => {
      const host = await mounter.mount(surface.french());
      await act(async () => openTranslationSheet(surface.id));
      await mounter.settleUntil(() => document.querySelector('[data-kit-translation-sheet], .kit-translate') !== null, 'la feuille ouverte');
      expect(translationSheetOpener.getState().target).toBeNull();
      expect(host.textContent).toContain('À demain');
    });
  });

describe('ce qui se traduit avec une publication', () => {
  test('la légende d’un média suit le texte, dans la même langue', async () => {
    const media = [{ id: 'm-1', mimeType: 'image/jpeg', fileUrl: '/a.jpg', caption: 'The harbour', captionLanguage: 'en', captionTranslations: { fr: { text: 'Le port' } } }];
    const host = await mounter.mount(<Card post={postOf({ media } as unknown as Partial<FeedPost>)} />);
    expect(host.textContent).toContain('The harbour');
    await press(actionOf(host));
    expect(host.textContent).toContain('Le port');
    expect(host.textContent).toContain('À demain');
  });

  test('la publication citée a sa propre action, la carte qui la cite garde la sienne', async () => {
    const host = await mounter.mount(<Card post={postOf({ content: 'Bonjour', originalLanguage: 'fr', translations: null, repostOf: { id: 'p-0', content: 'Good night', originalLanguage: 'en', translations: { fr: { text: 'Bonne nuit' } } } })} />);
    await press(actionOf(host));
    expect(translationChoiceStore.getState().byContent.get('p-0')).toBe('fr');
    expect(host.textContent).toContain('Bonne nuit');
    expect(host.textContent).toContain('Bonjour');
  });
});

describe('ce qui ne se traduit pas', () => {
  for (const effect of ['BLURRED', 'VIEW_ONCE', 'EPHEMERAL'] as const)
    test(`un commentaire protégé (${effect}) ne propose rien : sa langue ne se devine pas`, async () => {
      const host = await mounter.mount(<Row comment={commentOf({ effectFlags: MESSAGE_EFFECT_FLAGS[effect] })} />);
      expect(actionOf(host)).toBeNull();
      expect(host.querySelector('[data-content-translation]')).toBeNull();
    });

  test('un commentaire en vol ne se demande pas', async () => {
    const host = await mounter.mount(<Row comment={commentOf({ pending: true })} />);
    expect(actionOf(host)).toBeNull();
  });
});
