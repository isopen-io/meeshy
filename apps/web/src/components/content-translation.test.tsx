import { act, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import * as translationRequestsEndpoints from '@meeshy/shared/api/endpoints/translation-requests';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { TranslationFailureCode, TranslationRequest, TranslationTarget } from '@meeshy/shared/types/translation-request';
import { translationEntryKey, type TranslationPlace } from '@meeshy/shared/utils/translation-request-ledger';

import { apiDeps } from '@/lib/api/deps';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { HttpRequest, HttpTransport } from '@/lib/api/http';
import type { PostComment } from '@/lib/api/publication-comments';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { chooseContentLanguage, clearTranslationChoices, translationChoiceStore } from '@/lib/translation/choices';
import { GROUPING_MS } from '@/lib/translation/announcer';
import { translationRequestStore } from '@/lib/translation/request-store';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import { openTranslationSheet, translationSheetOpener } from '@/lib/translation/sheet-opener';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubOnline } from '@/test-support/navigator-online';
import { scriptedTransport } from '@/test-support/scripted-transport';

import { CommentRow } from './comment-row';
import { FeedPostCard } from './feed-post-card';

/**
 * « VOIR EN FRANÇAIS » SOUS UNE PUBLICATION ET UN COMMENTAIRE (#26315) — par
 * défaut l'original se lit ; un geste mène au français et en ramène ; ce qui
 * n'existe pas encore se demande ; la feuille s'ouvre de partout.
 */
const mounter = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/*
 * Aucun témoin ne joint la passerelle : une demande posée par un geste part par le transport de l'app, qui
 * vise la production sous `bun test`. Il répond ici « réseau absent » (la demande reste gardée sur
 * l'appareil) et retient ce qui serait parti.
 */
const gateway = scriptedTransport({ [`POST ${translationRequestsEndpoints.root}`]: { ok: false, status: 0, error: 'réseau absent' } });
const transport = apiDeps.transport as { request: HttpTransport['request'] };
const realRequest = transport.request;
const askedOf = (target: TranslationTarget): readonly HttpRequest[] =>
  gateway.calls().filter(({ body }) => (body as { readonly target?: TranslationTarget } | undefined)?.target?.id === target.id);

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  transport.request = gateway.transport.request;
  await loadTranslationSheetCatalog('fr');
  await import('./content-translation-sheet');
  await import('@/lib/translation/live');
});
beforeEach(() => translationRequestStore.bind('u-me'));
let restoreNetwork: RendreGlobal = () => {};
const setOnline = (isOnline: boolean): void => {
  restoreNetwork();
  restoreNetwork = stubOnline(isOnline);
  window.dispatchEvent(new Event(isOnline ? 'online' : 'offline'));
};

afterEach(async () => {
  await mounter.unmountAll();
  clearTranslationChoices();
  clearFeedbackPill();
  translationRequestStore.bind(null);
  restoreNetwork();
});
afterAll(async () => {
  transport.request = realRequest;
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

const SURFACES: Readonly<Record<string, { readonly id: string; readonly kind: 'post' | 'comment'; readonly place: TranslationPlace; readonly ready: () => ReactElement; readonly bare: () => ReactElement; readonly french: () => ReactElement }>> = {
  publication: {
    id: 'p-1',
    kind: 'post',
    place: { kind: 'post', postId: 'p-1' },
    ready: () => <Card post={postOf()} />,
    bare: () => <Card post={postOf({ translations: null })} />,
    french: () => <Card post={postOf({ content: 'À demain', originalLanguage: 'fr', translations: null })} />,
  },
  commentaire: {
    id: 'c-1',
    kind: 'comment',
    place: { kind: 'post', postId: 'p-1', commentId: 'c-1' },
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

const AT = Date.parse('2026-12-24T09:30:00.000Z');
const requestOf = (target: TranslationTarget, over: Partial<TranslationRequest> = {}): TranslationRequest => ({
  target, sourceLanguage: 'en', targetLanguage: 'fr', contentVersion: 'v1', engine: 'meeshy',
  stages: [{ kind: 'text', state: 'running' }], state: 'running', failure: null, requestedAt: new Date(AT).toISOString(), updatedAt: new Date(AT + 1000).toISOString(), ...over,
});
const failureOf = (target: TranslationTarget, failure: TranslationFailureCode): TranslationRequest =>
  requestOf(target, { stages: [{ kind: 'text', state: 'failed', failure }], state: 'failed', failure });
const pause = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const sheetIsOpen = () => document.querySelector('[data-translation-sheet], .kit-translate') !== null;

for (const [name, surface] of Object.entries(SURFACES))
  describe(`la marque dit ce qui se passe — ${name} (#26426)`, () => {
    const target: TranslationTarget = { kind: surface.kind, id: surface.id };
    const key = translationEntryKey(target, 'fr');
    const entry = () => translationRequestStore.store.getState().entries[key];
    const asked = async () => {
      const host = await mounter.mount(surface.bare());
      await act(async () => {
        chooseContentLanguage(surface.id, 'fr');
        translationRequestStore.begin({ target, language: 'fr', place: surface.place, engine: 'meeshy', mayReachServer: true, now: AT });
      });
      return host;
    };
    const failed = async (failure: TranslationFailureCode) => {
      const host = await asked();
      await act(async () => void translationRequestStore.receive(failureOf(target, failure)));
      return host;
    };
    /* Un compte par témoin : la réponse tardive d'une demande partie pour de bon chez un voisin ne conclut rien ici. */
    beforeEach(() => translationRequestStore.bind(`u-${crypto.randomUUID()}`));
    /* La pilule regroupe ce qui se conclut dans le même instant : ce qu'un voisin a pu annoncer passe d'abord. */
    const afterTheNeighbours = async () => {
      await pause(GROUPING_MS + 50);
      clearFeedbackPill();
    };

    test('la demande partie : « Traduction en cours… » avec un anneau, et le toucher ne relance rien', async () => {
      const host = await asked();
      expect(actionOf(host)?.textContent).toBe('Traduction en cours…');
      expect(actionOf(host)?.getAttribute('aria-busy')).toBe('true');
      expect(host.querySelector('[data-content-translation] [data-kit-progress-ring]')).not.toBeNull();
      const before = entry();
      const sent = askedOf(target).length;
      await press(actionOf(host));
      expect(entry()).toBe(before);
      expect(askedOf(target).length).toBe(sent);
      expect(host.textContent).toContain('See you tomorrow');
    });

    test('hors ligne : « En attente du réseau », rien ne repart au toucher, et l’état s’efface au retour du réseau', async () => {
      setOnline(false);
      const host = await asked();
      expect(actionOf(host)?.textContent).toBe('En attente du réseau');
      const before = entry();
      const sent = askedOf(target).length;
      await press(actionOf(host));
      expect(entry()).toBe(before);
      expect(askedOf(target).length).toBe(sent);
      await act(async () => setOnline(true));
      expect(actionOf(host)?.textContent).toBe('Traduction en cours…');
    });

    test('après un échec : « Réessayer », et la demande repart une seule fois, même touchée deux fois de suite', async () => {
      const host = await failed('timeout');
      expect(actionOf(host)?.textContent).toBe('Réessayer');
      expect(actionOf(host)?.hasAttribute('aria-disabled')).toBe(false);
      const sent = askedOf(target).length;
      await act(async () => {
        actionOf(host)?.click();
        actionOf(host)?.click();
      });
      await mounter.settleUntil(() => entry()?.request.contentVersion === 'local', 'la demande relancée');
      expect(entry()?.request.requestedAt).not.toBe(new Date(AT).toISOString());
      expect(askedOf(target).slice(sent).map(({ method, body }) => [method, body])).toEqual([['POST', { target, targetLanguage: 'fr' }]]);
      expect(actionOf(host)?.textContent).toBe('Traduction en cours…');
      expect(sheetIsOpen()).toBe(false);
    });

    test('après un échec définitif : « Indisponible en français », et un toucher ouvre la feuille sans rien redemander', async () => {
      const host = await failed('unsupported-pair');
      expect(actionOf(host)?.textContent).toBe('Indisponible en français');
      const before = entry();
      await press(actionOf(host));
      await mounter.settleUntil(sheetIsOpen, 'la feuille ouverte');
      expect(entry()).toBe(before);
    });

    test('un échec montré sous les yeux est tenu pour annoncé : la marque le dit, aucune pilule ne s’y ajoute', async () => {
      const { translationRequests } = await import('@/lib/translation/live');
      const host = await asked();
      const shown = host.querySelector<HTMLElement>('[data-content-translation]');
      if (shown === null) throw new Error('marque absente');
      shown.getBoundingClientRect = () => ({ top: 10, bottom: 50, left: 0, right: 100, width: 100, height: 40, x: 0, y: 10, toJSON: () => ({}) });
      await afterTheNeighbours();
      await act(async () => translationRequests.receive(failureOf(target, 'timeout')));
      await pause(GROUPING_MS + 100);
      expect(actionOf(host)?.textContent).toBe('Réessayer');
      expect(entry()?.isAnnounced).toBe(true);
      expect(feedbackPillStore.getState().current).toBeNull();
    });

    test('le même échec, le contenu quitté, se dit une fois par la pilule', async () => {
      const { translationRequests } = await import('@/lib/translation/live');
      await asked();
      await mounter.unmountAll();
      await afterTheNeighbours();
      await act(async () => translationRequests.receive(failureOf(target, 'timeout')));
      await pause(GROUPING_MS + 100);
      const pill = feedbackPillStore.getState().current;
      expect(pill?.kind).toBe('error');
      expect(pill?.id).toContain(key);
      expect(entry()?.isAnnounced).toBe(true);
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
