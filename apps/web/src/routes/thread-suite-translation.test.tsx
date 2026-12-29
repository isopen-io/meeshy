import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Virtualizer } from '@tanstack/react-virtual';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { TranslationFailureCode, TranslationRequest } from '@meeshy/shared/types/translation-request';

import { message, translation } from '@/lib/api/fixtures-base';
import { apiDeps } from '@/lib/api/deps';
import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import type { Conversation, Message } from '@/lib/api/types';
import type { Viewer } from '@/lib/api/viewer';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { ThreadScene } from '@/lib/reading-mode/scene';
import { useThreadStickerDuos } from '@/lib/stickers/use-sticker-duos';
import { chooseContentLanguage, clearTranslationChoices, translationChoiceStore } from '@/lib/translation/choices';
import { translationRequestStore } from '@/lib/translation/request-store';
import { closeTranslationSheet, translationSheetOpener } from '@/lib/translation/sheet-opener';
import { displayPrism } from '@/lib/view/display-prism';
import { MessageTranslationContext, useDisplayLanguageOf } from '@/lib/view/message-translation';
import { useThreadTranslation } from '@/lib/view/use-thread-translation';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { stubOnline } from '@/test-support/navigator-online';

import { ThreadModes } from './thread-modes';

/**
 * LA MARQUE D'UNE SUITE, SUR LE CHEMIN PRODUIT (#26433) — le fil élit le porteur avec les demandes de
 * l'appareil, la marque dit l'échec d'un autre membre, et son toucher ne déplace que ceux qu'il concerne.
 */
isolateInterfaceLanguage();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
let restore: readonly RendreGlobal[] = [];
const realSession = sessionStore.getState().session;
/** Une personne dont l'interface est en français et qui lit aussi l'anglais. */
const READS_FRENCH_AND_ENGLISH = { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr', regionalLanguage: 'en' }, token: 't' } as never;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await import('@/lib/translation/live');
  /* Le premier « Réessayer » le charge à la demande : une machine lente le rendrait après l'assertion. */
  await import('@/lib/view/message-translation-request');
});
beforeEach(() => {
  document.documentElement.lang = 'fr';
  clearTranslationChoices();
  sessionStore.setState({ session: READS_FRENCH_AND_ENGLISH });
  translationRequestStore.bind('u-me');
  restore = [stubGlobal(apiDeps, 'source', 'gateway'), stubGlobal(apiDeps.transport, 'request', () => new Promise<never>(() => {}))];
});
afterEach(async () => {
  await mounter.unmountAll();
  restore.forEach((undo) => undo());
  closeTranslationSheet();
  appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
  sessionStore.setState({ session: realSession });
  translationRequestStore.bind(null);
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const AT = Date.parse('2026-12-24T09:00:00.000Z');
const row = (id: string, minute: number, over: Partial<Message> = {}): Message =>
  message({ id, conversationId: 'c-a', senderId: 'u-ana', content: `Hola ${id}`, originalLanguage: 'es', translations: [], createdAt: new Date(AT + minute * 60_000), ...over });
const inFrench = (id: string) => ({ translations: [translation(id, 'fr', `Bonjour ${id}`)] });

const requestOf = (id: string, over: Partial<TranslationRequest> = {}): TranslationRequest => ({
  target: { kind: 'message', id },
  sourceLanguage: 'es',
  targetLanguage: 'fr',
  contentVersion: 'v1',
  engine: 'meeshy',
  stages: [{ kind: 'text', state: 'running' }],
  state: 'running',
  failure: null,
  requestedAt: new Date(AT + 3_600_000).toISOString(),
  updatedAt: new Date(AT + 3_600_000).toISOString(),
  ...over,
});
const failedOf = (id: string, failure: TranslationFailureCode = 'timeout'): TranslationRequest => requestOf(id, { state: 'failed', failure, stages: [{ kind: 'text', state: 'failed', failure }] });

const CONVERSATION = { id: 'c-a', type: 'group', encryptionMode: null } as unknown as Conversation;
const VIEWER = { id: 'u-me', username: 'moi', displayName: 'Vous' } as unknown as Viewer;
const SCENE = { elected: null, noteProgrammaticScroll: () => {} } as unknown as ThreadScene;
const virtualizerOf = (count: number) =>
  ({
    getTotalSize: () => count * 88,
    getVirtualItems: () => Array.from({ length: count }, (_unused, index) => ({ index, start: index * 88, end: (index + 1) * 88, size: 88, key: index, lane: 0 })),
    measureElement: () => {},
  }) as unknown as Virtualizer<HTMLElement, Element>;

for (const mode of ['bubbles', 'focal', 'script'] as const)
  describe(`la marque d’une suite — ${mode} (#26433)`, () => {
    const open = async (messages: readonly Message[], hasAccount = true) => {
      function Thread() {
        const translation = useThreadTranslation({ conversationId: 'c-a', conversation: CONVERSATION, messages, viewerId: 'u-me', hasAccount, probe: async () => 'unavailable' });
        const displayLanguageOf = useDisplayLanguageOf((id) => messages.find((message) => message.id === id));
        const { placed } = useThreadStickerDuos({ messages, translationOf: translation.translationOf, interfaceLanguage: 'fr', readerLanguage: 'fr', viewerId: 'u-me' });
        return (
          <MessageTranslationContext.Provider value={translation.host}>
            <ThreadModes
              mode={mode}
              viewer={VIEWER}
              placed={placed}
              virtualizer={virtualizerOf(placed.length)}
              scene={SCENE}
              readerLanguages={displayPrism(translation.host)}
              group
              highlightedId={null}
              expiredIds={new Set()}
              jumpToMessage={() => {}}
              typists={[]}
              unreadSeparatorMessageId={null}
              unreadCount={0}
              selection={null}
              displayLanguageOf={displayLanguageOf}
            />
          </MessageTranslationContext.Provider>
        );
      }
      const host = await mounter.mount(
        <QueryClientProvider client={new QueryClient()}>
          <Thread />
        </QueryClientProvider>,
      );
      const marks = () => [...host.querySelectorAll('[data-message]')].flatMap((node) => {
        const label = [...node.querySelectorAll('[data-kit-translation-mark] button')].find((button) => button.closest('[data-flags-vanishing]') === null)?.getAttribute('aria-label');
        return label == null ? [] : [[node.getAttribute('data-message'), label]];
      });
      const buttonOf = (id: string) => host.querySelector<HTMLButtonElement>(`[data-message="${id}"] [data-kit-translation-mark] button`);
      const explore = (id: string) => act(() => void buttonOf(id)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      const tap = async (id: string) => {
        await act(async () => {
          buttonOf(id)?.click();
          await new Promise((resolve) => setTimeout(resolve, 5));
        });
      };
      const textOf = (id: string) => host.querySelector(`[data-message="${id}"]`)?.textContent ?? '';
      const rings = () => [...host.querySelectorAll('[data-kit-progress-ring]')].map((ring) => ring.getAttribute('data-form'));
      const said = () => [...host.querySelectorAll('[data-kit-translation-mark] [role="status"]')].map((region) => region.textContent).filter((text) => text !== '');
      const spokenIn = (selector: string) => host.querySelector(selector)?.closest('[lang]')?.getAttribute('lang');
      return { marks, tap, explore, textOf, rings, said, spokenIn };
    };
    const receive = (...requests: readonly TranslationRequest[]) => act(() => requests.forEach((request) => translationRequestStore.receive(request)));
    const choose = (...choices: readonly (readonly [string, string])[]) => act(() => choices.forEach(([id, language]) => chooseContentLanguage(id, language)));
    const choices = () => Object.fromEntries(translationChoiceStore.getState().byContent);
    const states = () => Object.fromEntries(Object.values(translationRequestStore.store.getState().entries).map(({ request }) => [request.target.id, request.state]));

    test('une demande que plus aucun moteur ne peut refaire porte la marque de sa suite', async () => {
      const { marks } = await open([row('m-1', 1), row('m-2', 2)], false);
      expect(marks()).toEqual([]);
      receive(failedOf('m-2'));
      expect(marks()).toEqual([['m-2', 'Indisponible en français']]);
    });

    test('une langue de la feuille en route se dit, même sur un message qu’on sait lire', async () => {
      const { marks } = await open([row('m-1', 1), row('m-2', 2, { originalLanguage: 'en', content: 'Hello' })]);
      expect(marks()).toEqual([['m-1', 'Voir en français']]);
      choose(['m-2', 'de']);
      receive(requestOf('m-2', { targetLanguage: 'de' }));
      expect(marks()).toEqual([['m-2', 'Traduction en cours…']]);
    });

    test('un membre non porteur a échoué : la marque le dit, « Réessayer » ne relance que lui et montre que c’est reparti', async () => {
      const { marks, tap } = await open([row('m-1', 1), row('m-2', 2, inFrench('m-2')), row('m-3', 3, inFrench('m-3'))]);
      choose(['m-1', 'fr'], ['m-3', 'fr']);
      receive(failedOf('m-1'));
      expect(marks()).toEqual([['m-3', 'Réessayer']]);
      await tap('m-3');
      expect(states()).toEqual({ 'm-1': 'pending' });
      expect(choices()).toEqual({ 'm-1': 'fr', 'm-3': 'fr' });
      expect(marks()).toEqual([['m-3', 'Traduction en cours…']]);
    });

    test('la demande d’un membre non porteur se dit avec son étape et sa mesure, qui avancent sous les yeux', async () => {
      const { marks, tap, explore, rings } = await open([row('m-1', 1), row('m-2', 2, inFrench('m-2'))]);
      const at = (second: number, over: Partial<TranslationRequest>) => requestOf('m-1', { updatedAt: new Date(AT + 3_600_000 + second * 1000).toISOString(), ...over });
      choose(['m-1', 'fr'], ['m-2', 'fr']);
      receive(at(0, {}));
      expect([marks(), rings()]).toEqual([[['m-2', 'Traduction en cours…']], ['indeterminate']]);
      receive(at(1, { stages: [{ kind: 'text', state: 'running', progress: 0.6 }] }));
      expect(rings()).toEqual(['determinate']);
      receive(at(2, { stages: [{ kind: 'text', state: 'ready' }, { kind: 'voice', state: 'running' }] }));
      expect(marks()).toEqual([['m-2', 'Traduction de la voix…']]);
      await tap('m-2');
      expect(choices()).toEqual({ 'm-1': 'fr', 'm-2': 'fr' });
      explore('m-2');
      expect(translationSheetOpener.getState().target).toEqual({ contentId: 'm-1' });
    });

    test('hors ligne, la demande gardée d’un membre non porteur attend le réseau, avant tout échec', async () => {
      restore = [...restore, stubOnline(false)];
      const { marks } = await open([row('m-1', 1), row('m-2', 2), row('m-3', 3, inFrench('m-3'))]);
      choose(['m-1', 'fr'], ['m-2', 'fr'], ['m-3', 'fr']);
      receive(failedOf('m-2'));
      act(() => translationRequestStore.begin({ target: { kind: 'message', id: 'm-1' }, language: 'fr', place: null, engine: 'meeshy', mayReachServer: true, now: Date.now() }));
      expect(marks()).toEqual([['m-3', 'En attente du réseau']]);
    });

    test('mode automatique : après l’échec d’une autre langue, le texte et la marque reviennent au réglage', async () => {
      appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
      const { marks, textOf } = await open([row('m-1', 1, inFrench('m-1'))]);
      expect([textOf('m-1').includes('Bonjour m-1'), marks()]).toEqual([true, [['m-1', 'Voir l’original']]]);
      choose(['m-1', 'de']);
      receive(requestOf('m-1', { targetLanguage: 'de' }));
      expect([textOf('m-1').includes('Hola m-1'), marks()]).toEqual([true, [['m-1', 'Traduction en cours…']]]);
      receive({ ...failedOf('m-1'), targetLanguage: 'de' });
      expect([textOf('m-1').includes('Bonjour m-1'), marks()]).toEqual([true, [['m-1', 'Voir l’original']]]);
    });

    test('tenir la marque d’un échec ouvre la feuille du membre qui a échoué, où se lit la raison', async () => {
      const { explore } = await open([row('m-1', 1), row('m-2', 2, inFrench('m-2'))]);
      receive(failedOf('m-1'));
      explore('m-2');
      expect(translationSheetOpener.getState().target).toEqual({ contentId: 'm-1' });
    });

    test('tant qu’un membre court, l’échec d’un autre attend', async () => {
      const { marks } = await open([row('m-1', 1), row('m-2', 2)]);
      choose(['m-1', 'fr'], ['m-2', 'fr']);
      receive(failedOf('m-1'), requestOf('m-2'));
      expect(marks()).toEqual([['m-2', 'Traduction en cours…']]);
    });

    test('« Voir l’original » rend à chaque membre SA langue, et ne demande rien', async () => {
      const { marks, tap } = await open([row('m-1', 1, { originalLanguage: 'it', ...inFrench('m-1') }), row('m-2', 2, inFrench('m-2'))]);
      choose(['m-1', 'fr'], ['m-2', 'fr']);
      await tap('m-2');
      expect(choices()).toEqual({ 'm-1': 'it', 'm-2': 'es' });
      expect(states()).toEqual({});
      expect(marks()).toEqual([['m-2', 'Voir en français']]);
    });

    test('le geste d’une suite se dit une fois, à l’aller comme au retour (#26430)', async () => {
      const { tap, said } = await open([row('m-1', 1, inFrench('m-1')), row('m-2', 2, inFrench('m-2'))]);
      expect(said()).toEqual([]);
      await tap('m-2');
      expect(said()).toEqual(['Traduit en français']);
      await tap('m-2');
      expect(said()).toEqual(['Original affiché']);
    });

    test('la demande d’une suite se dit en cours, puis son échec (#26430)', async () => {
      const { tap, said } = await open([row('m-1', 1)]);
      await tap('m-1');
      expect(said()).toEqual(['Traduction en cours…']);
      receive(failedOf('m-1'));
      expect(said()).toEqual(['Réessayer']);
    });

    test('le texte se lit dans sa langue, la marque dans celle de l’interface (#26430)', async () => {
      const { spokenIn } = await open([row('m-1', 1, inFrench('m-1'))]);
      expect(spokenIn('[data-row="m-1"]')).toBe('es');
      expect(spokenIn('[data-message="m-1"] [data-rich-text]')).toBe('es');
      expect(spokenIn('[data-message="m-1"] [data-kit-translation-mark] button')).toBe('fr');
      expect(spokenIn('[data-message="m-1"] [data-kit-translation-mark] [role="status"]')).toBe('fr');
    });

    test('un message voilé ne suit pas le geste, même déjà traduit', async () => {
      const { tap } = await open([row('m-1', 1, { isBlurred: true, ...inFrench('m-1') }), row('m-2', 2, inFrench('m-2'))]);
      await tap('m-2');
      expect(choices()).toEqual({ 'm-2': 'fr' });
    });

    test('un message que le lecteur sait lire ne suit pas le geste', async () => {
      const { tap } = await open([row('m-1', 1, { originalLanguage: 'en', content: 'Hello' }), row('m-2', 2, inFrench('m-2'))]);
      await tap('m-2');
      expect(choices()).toEqual({ 'm-2': 'fr' });
      expect(states()).toEqual({});
    });
  });
