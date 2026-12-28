import { act } from 'react';
import { QueryClientProvider, useInfiniteQuery } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';
import * as messagesEndpoints from '@meeshy/shared/api/endpoints/messages';

import { apiDeps } from '@/lib/api/deps';
import { createHttpTransport, type HttpTransport } from '@/lib/api/http';
import { findCachedThreadMessage, messagesQuery, messagesQueryKey } from '@/lib/api/messages';
import { prismFor, served } from '@/lib/api/prism';
import { appQueryClient } from '@/lib/api/query-client';
import { applyMessageEdited } from '@/lib/api/realtime-message-mutations';
import { sessionStore } from '@/lib/api/session';
import { askedThreadLanguageStore, currentThreadLanguages } from '@/lib/api/thread-languages';
import type { Conversation, Message } from '@/lib/api/types';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { clearTranslationChoices } from '@/lib/translation/choices';
import { closeTranslationSheet } from '@/lib/translation/sheet-opener';
import { useDisplayLanguageOf } from '@/lib/view/message-translation';
import { useThreadTranslation } from '@/lib/view/use-thread-translation';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { stubOnline } from '@/test-support/navigator-online';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { MessageTranslationSheet } from './message-translation-sheet';

/**
 * **LE FIL NE TIENT QUE MES LANGUES, LA FEUILLE LES MONTRE TOUTES** (#26651) — la page d'un fil part avec `?languages=` :
 * ses messages n'ont plus que ces traductions-là. Un message qu'on ne peut pas redemander (éphémère, flouté, d'avant le
 * bout en bout) perdait donc les autres pour de bon. La chaîne est jouée entière : la page, la feuille, la relecture.
 */
isolateInterfaceLanguage();
isolateSessionStore();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const real = { ...apiDeps };

const THREAD_PATH = conversationsEndpoints.byIdMessages('c-a');
const LANGUAGES_PATH = messagesEndpoints.byMessageIdTranslations('m-1');
const TEXTS: Readonly<Record<string, string>> = { fr: 'Bonjour', sv: 'Hej', de: 'Hallo' };
const SENT_AT = '2026-12-28T09:00:00.000Z';

/** Une traduction telle que la passerelle la compose, au fil comme sur la route d'un message (`transformTranslationsToArray`). */
const servedTranslation = (language: string) => ({
  id: `m-1-${language}`,
  messageId: 'm-1',
  targetLanguage: language,
  translatedContent: TEXTS[language],
  translationModel: 'medium',
  confidenceScore: 0.9,
  isEncrypted: false,
  createdAt: SENT_AT,
});
const EPHEMERAL = { ephemeralDuration: 86_400, expiresAt: '2099-01-01T00:00:00.000Z' };
const ok = (body: object) => new Response(JSON.stringify({ success: true, ...body }), { status: 200 });
const refused = (status: number) => new Response(JSON.stringify({ success: false, error: 'refusé' }), { status });

type Gateway = { row: Record<string, unknown>; readonly asked: string[]; readonly signals: AbortSignal[]; answerLanguages: () => Promise<Response> };
const allLanguages = async (): Promise<Response> =>
  ok({ data: { messageId: 'm-1', originalContent: 'Hello', originalLanguage: 'en', translations: Object.keys(TEXTS).map(servedTranslation) } });
const gateway: Gateway = { row: {}, asked: [], signals: [], answerLanguages: allLanguages };

/** La passerelle : elle ne joint au fil que les langues demandées, et rend tout sur la route d'un message. */
const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), 'https://gate.test');
  gateway.asked.push(url.pathname);
  if (url.pathname === LANGUAGES_PATH) {
    if (init?.signal != null) gateway.signals.push(init.signal);
    return gateway.answerLanguages();
  }
  if (url.pathname !== THREAD_PATH) return refused(404);
  const wanted = url.searchParams.get('languages')?.split(',');
  const letter = {
    id: 'm-1',
    conversationId: 'c-a',
    senderId: 'p-ana',
    sender: { id: 'p-ana', userId: 'u-ana', displayName: 'Ana' },
    content: 'Hello',
    originalLanguage: 'en',
    messageType: 'text',
    createdAt: SENT_AT,
    translations: Object.keys(TEXTS).filter((language) => wanted === undefined || wanted.includes(language)).map(servedTranslation),
    ...gateway.row,
  };
  return ok({ data: [letter], cursorPagination: { limit: 50, hasMore: false, nextCursor: null }, hasNewer: false });
}) as typeof fetch;

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  deps.source = 'gateway';
  deps.transport = createHttpTransport({ base: '', fetchImpl });
  await loadTranslationSheetCatalog('fr');
});
let restoreNetwork: RendreGlobal = () => {};
const signIn = () => sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
beforeEach(() => {
  document.documentElement.lang = 'fr';
  signIn();
  gateway.row = EPHEMERAL;
  gateway.answerLanguages = allLanguages;
});
afterEach(async () => {
  await mounter.unmountAll();
  restoreNetwork();
  restoreNetwork = () => {};
  closeTranslationSheet();
  clearTranslationChoices();
  askedThreadLanguageStore.setState(askedThreadLanguageStore.getInitialState());
  appQueryClient.clear();
  gateway.asked.splice(0);
  gateway.signals.splice(0);
});
afterAll(async () => {
  Object.assign(deps, real);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const threadDeps = () => ({ ...apiDeps, threadLanguages: currentThreadLanguages });
const conversationOf = (encryptionMode: string | null): Conversation => ({ id: 'c-a', type: 'group', encryptionMode, userPreferences: [] }) as unknown as Conversation;

function Thread({ encryptionMode, hasAccount, isSheetOpen }: { readonly encryptionMode: string | null; readonly hasAccount: boolean; readonly isSheetOpen: boolean }) {
  const { data } = useInfiniteQuery({ ...messagesQuery(threadDeps(), 'c-a'), staleTime: 60_000 });
  const messages: readonly Message[] = data?.messages ?? [];
  const { host } = useThreadTranslation({ conversationId: 'c-a', conversation: conversationOf(encryptionMode), messages, viewerId: 'u-me', hasAccount, probe: async () => 'unavailable' });
  const letter = messages.find(({ id }) => id === 'm-1');
  const displayLanguage = useDisplayLanguageOf(() => letter)('m-1');
  if (letter === undefined) return null;
  return (
    <>
      <p data-behind>
        {served({ preferredLanguages: prismFor({ readerLanguages: [], displayLanguage }), originalLanguage: letter.originalLanguage, translations: letter.translations, original: letter.content }).text}
      </p>
      {isSheetOpen ? <MessageTranslationSheet message={letter} conversationId="c-a" host={host} encryptionMode={encryptionMode} onTranscribe={() => {}} /> : null}
    </>
  );
}

type Opening = { readonly encryptionMode?: string | null; readonly hasAccount?: boolean };
const openSheet = async ({ encryptionMode = null, hasAccount = true }: Opening = {}) => {
  const screen = (isSheetOpen: boolean) => (
    <QueryClientProvider client={appQueryClient}>
      <Thread encryptionMode={encryptionMode} hasAccount={hasAccount} isSheetOpen={isSheetOpen} />
    </QueryClientProvider>
  );
  const host = await mounter.mount(screen(false));
  await settle();
  await mounter.rerender(host, screen(true));
  await settle();
  return { behind: () => host.querySelector('[data-behind]')?.textContent, close: () => mounter.rerender(host, screen(false)) };
};
const available = () => [...document.querySelectorAll('[data-translation-row="available"]')].map((row) => row.getAttribute('data-language')).sort();
const pick = (language: string) => act(async () => document.querySelector<HTMLButtonElement>(`button[data-language="${language}"], [data-language="${language}"] button`)?.click());
const heldTranslations = () => findCachedThreadMessage(appQueryClient, 'c-a', 'm-1')?.translations.map(({ targetLanguage }) => targetLanguage);
const languageReads = () => gateway.asked.filter((path) => path === LANGUAGES_PATH).length;
const rereadThread = async () => {
  await act(async () => void (await appQueryClient.invalidateQueries({ queryKey: messagesQueryKey('c-a') })));
  await settle();
};

describe('la feuille lit les langues que la page du fil n’a pas demandées', () => {
  test('un éphémère traduit hors du Prisme garde ses langues dans la feuille, d’une seule lecture', async () => {
    await openSheet();
    expect(available()).toEqual(['de', 'fr', 'sv']);
    expect(languageReads()).toBe(1);
    expect(heldTranslations()).toEqual(['fr', 'sv', 'de']);
  });

  test('un message d’avant le bout en bout, qu’aucun moteur ne retraduira, aussi', async () => {
    gateway.row = {};
    await openSheet({ encryptionMode: 'e2ee' });
    expect(available()).toEqual(['de', 'fr', 'sv']);
  });

  for (const encryptionMode of [null, 'e2ee']) {
    test(`choisie, la version s’affiche dans le fil et y reste quand il se relit (${encryptionMode ?? 'en clair'})`, async () => {
      gateway.row = encryptionMode === null ? EPHEMERAL : {};
      const { behind } = await openSheet({ encryptionMode });
      await pick('sv');
      expect(behind()).toBe('Hej');
      await rereadThread();
      expect(behind()).toBe('Hej');
    });
  }

  test('le fil se relit sous la feuille ouverte : aucune langue ne disparaît', async () => {
    await openSheet();
    await rereadThread();
    expect(available()).toEqual(['de', 'fr', 'sv']);
    expect(languageReads()).toBe(1);
  });

  test('le message est modifié pendant la lecture : les versions de l’ancien texte ne s’y posent pas', async () => {
    let answer: (response: Response) => void = () => {};
    gateway.answerLanguages = () => new Promise((resolve) => (answer = resolve));
    await openSheet();
    await act(async () => applyMessageEdited(appQueryClient, { id: 'm-1', conversationId: 'c-a', content: 'Goodbye', isEdited: true }));
    await act(async () => answer(await allLanguages()));
    await settle();
    expect(available()).toEqual([]);
  });
});

describe('ce que la feuille fait quand elle ne peut pas lire', () => {
  const failures: readonly (readonly [string, () => Promise<Response>])[] = [
    ['message introuvable (404)', async () => refused(404)],
    ['accès refusé (403)', async () => refused(403)],
    ['passerelle en panne (500)', async () => refused(500)],
    ['réseau coupé', async () => Promise.reject(new TypeError('Failed to fetch'))],
    ['réponse sans traductions', async () => ok({ data: { messageId: 'm-1' } })],
    ['versions sans texte ou sans langue', async () => ok({ data: { messageId: 'm-1', originalContent: 'Hello', translations: [{ ...servedTranslation('sv'), translatedContent: '' }, { translatedContent: 'Hallo' }, null] } })],
  ];
  for (const [name, answer] of failures) {
    test(`${name} : elle montre ce que le fil tient`, async () => {
      gateway.answerLanguages = answer;
      const { behind } = await openSheet();
      expect(available()).toEqual(['fr']);
      await pick('fr');
      expect(behind()).toBe('Bonjour');
    });
  }

  test('hors ligne, rien ne part ; au retour du réseau, la feuille encore ouverte se complète', async () => {
    restoreNetwork = stubOnline(false);
    await openSheet();
    expect(available()).toEqual(['fr']);
    expect(languageReads()).toBe(0);
    restoreNetwork();
    restoreNetwork = () => {};
    await act(async () => window.dispatchEvent(new Event('online')));
    await settle();
    expect(available()).toEqual(['de', 'fr', 'sv']);
  });

  test('refermée avant la réponse, la feuille arrête sa lecture', async () => {
    gateway.answerLanguages = () => new Promise(() => {});
    const { close } = await openSheet();
    expect(gateway.signals.map(({ aborted }) => aborted)).toEqual([false]);
    await close();
    expect(gateway.signals.map(({ aborted }) => aborted)).toEqual([true]);
  });

  test('un invité a tout reçu avec le fil : rien de plus ne part', async () => {
    sessionStore.setState({ session: { status: 'anonymous' } as never });
    await openSheet({ hasAccount: false });
    expect(available()).toEqual(['de', 'fr', 'sv']);
    expect(languageReads()).toBe(0);
  });

  test('un message sans texte n’a aucune traduction de texte à lire', async () => {
    gateway.row = { content: '', translations: [] };
    await openSheet();
    expect(languageReads()).toBe(0);
  });
});
