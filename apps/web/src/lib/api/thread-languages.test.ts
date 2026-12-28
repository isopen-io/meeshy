import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import type { TranslationRequest, TranslationTarget } from '@meeshy/shared/types/translation-request';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { createTranslationRequestStore } from '@/lib/translation/request-store';
import { createTranslationRequests } from '@/lib/translation/requests';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { liveQueryClient } from '@/test-support/live-query-client';
import { deferred, settle } from '@/test-support/live-relecture';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { httpTransport } from './client';
import type { ConversationsDeps } from './conversations';
import { createHttpTransport, type HttpRequest, type HttpTransport } from './http';
import { loadMessages, messagesInfiniteOptions, messagesQueryKey, patchThreadMessages } from './messages';
import { flattenMessagePages, type MessagesInfiniteData, type MessagesPage } from './messages-pages';
import { anchoredMessagesQuery, loadMessagesWindow } from './messages-window';
import { served } from './prism';
import { sessionStore, type SessionState } from './session';
import {
  askThreadLanguage,
  askedThreadLanguageStore,
  coversThreadLanguages,
  currentThreadLanguages,
  requestedThreadLanguages,
  sessionThreadLanguages,
  threadLanguagesOf,
  watchThreadLanguages,
  type ThreadLanguages,
} from './thread-languages';

/**
 * **LES FENÊTRES DE MESSAGES NE REÇOIVENT QUE LES TRADUCTIONS DES LANGUES DU
 * LECTEUR** (#26651). La passerelle joignait toutes les traductions de chaque
 * message — texte, transcriptions et pistes audio — à chaque lecture de
 * fenêtre. Le web demande désormais `?languages=` : ce que la personne sait
 * lire, dans l'ordre de son Prisme, puis la langue de son interface.
 *
 * La passerelle de ces témoins répond comme la vraie : l'enveloppe
 * `{ success, data, cursorPagination }`, les traductions en tableau, et le
 * filtre appliqué aux seules langues demandées.
 */
isolateSessionStore();

const account = (languages: { readonly systemLanguage?: string; readonly regionalLanguage?: string; readonly customDestinationLanguage?: string }, id = 'u-ada'): SessionState =>
  ({ status: 'authenticated', user: { id, username: 'ada', displayName: 'Ada', ...languages }, token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER }) as SessionState;

const PAGE = 50;
const at = (n: number): string => new Date(Date.UTC(2026, 11, 27, 8, 0, n)).toISOString();
const id = (n: number): string => n.toString(16).padStart(24, '0');
/** Ce que la base tient de chaque message : écrit en japonais, traduit en cinq langues — jamais en français. L'italien, personne ici ne le demande. */
const HELD: Readonly<Record<string, string>> = { pt: 'Olá', en: 'Hello', es: 'Hola', de: 'Hallo', it: 'Ciao' };

const servedRow = (n: number, wanted: readonly string[] | null) => ({
  id: id(n),
  conversationId: 'c-a',
  senderId: 'p-other',
  content: `こんにちは ${n}`,
  originalLanguage: 'ja',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  isEncrypted: false,
  deliveredCount: 0,
  readCount: 0,
  reactionCount: 0,
  createdAt: at(n),
  timestamp: at(n),
  attachments: [],
  translations: Object.entries(HELD)
    .filter(([language]) => wanted === null || wanted.includes(language))
    .map(([language, word]) => ({ id: `${id(n)}-${language}`, messageId: id(n), targetLanguage: language, translatedContent: `${word} ${n}`, isEncrypted: false })),
});

/** Ce que `POST /translation-requests` répond ; 404 : une passerelle d'avant cette route (production du 2026-12-24). */
type Asking = 'ready' | 'running' | 404;

const servedRequest = ({ target, targetLanguage }: { readonly target: TranslationTarget; readonly targetLanguage: string }, state: 'ready' | 'running'): TranslationRequest => ({
  target,
  sourceLanguage: 'ja',
  targetLanguage,
  contentVersion: 'v1',
  engine: 'meeshy',
  stages: [{ kind: 'text', state }],
  state,
  failure: null,
  requestedAt: at(0),
  updatedAt: at(1),
});

/** La passerelle : les messages 1 à `newest`, du plus récent au plus ancien ; `ignoresLanguages` = une passerelle qui ne connaît pas le paramètre. */
function gateway(newest: number, behaviour: { readonly ignoresLanguages?: boolean; readonly asking?: Asking } = {}) {
  const urls: URL[] = [];
  const line: { held: Promise<void> | null; down: 'network' | number | null } = { held: null, down: null };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://gate.test');
    if (init?.method === 'POST') {
      const asking = behaviour.asking ?? 404;
      return asking === 404
        ? new Response(JSON.stringify({ message: `Route POST:${url.pathname} not found`, error: 'Not Found', statusCode: 404 }), { status: 404 })
        : new Response(JSON.stringify({ success: true, data: servedRequest(JSON.parse(String(init.body)), asking) }), { status: 200 });
    }
    urls.push(url);
    const { down } = line;
    if (line.held !== null) await line.held;
    if (down === 'network') throw new TypeError('Failed to fetch');
    if (down !== null) return new Response(JSON.stringify({ success: false, error: 'refus' }), { status: down });
    const asked = url.searchParams.get('languages');
    const wanted = behaviour.ignoresLanguages === true || asked === null ? null : asked.split(',');
    const before = url.searchParams.get('before');
    const ceiling = before === null ? newest + 1 : Number.parseInt(before, 16);
    const from = Math.max(1, ceiling - PAGE);
    const rows = Array.from({ length: Math.max(0, ceiling - from) }, (_, i) => servedRow(ceiling - 1 - i, wanted));
    const hasMore = from > 1;
    return new Response(JSON.stringify({ success: true, data: rows, cursorPagination: { limit: PAGE, hasMore, nextCursor: hasMore ? id(from) : null }, hasNewer: false }), { status: 200 });
  }) as typeof fetch;
  return {
    transport: createHttpTransport({ base: '', fetchImpl }),
    urls,
    languagesAsked: (from = 0): readonly (string | null)[] => urls.slice(from).map((url) => url.searchParams.get('languages')),
    /** Les lectures parties ensuite échouent : le réseau, ou ce statut ; `null` : elles aboutissent de nouveau. */
    breaks: (down: 'network' | number | null): void => void (line.down = down),
    /** Les réponses attendent, jusqu'à ce qu'on les rende. */
    hold: (): (() => void) => {
      const gate = deferred<void>();
      line.held = gate.promise;
      return () => {
        line.held = null;
        gate.resolve();
      };
    },
  };
}

/** Qui lit : ses langues changent comme celles d'une session, et qui s'y abonne le sait. */
function reader(initial: ThreadLanguages) {
  const listeners = new Set<() => void>();
  let languages = initial;
  return {
    read: (): ThreadLanguages => languages,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    become: (next: ThreadLanguages): void => {
      languages = next;
      listeners.forEach((listener) => listener());
    },
  };
}

const depsOf = (transport: ConversationsDeps['transport'], read: (conversationId: string) => ThreadLanguages): ConversationsDeps => ({ source: 'gateway', transport, threadLanguages: read });

function openThread(queryClient: QueryClient, deps: ConversationsDeps, conversationId = 'c-a') {
  const observer = new InfiniteQueryObserver(queryClient, { ...messagesInfiniteOptions(deps, conversationId), staleTime: 60_000 });
  return { observer, stop: observer.subscribe(() => undefined) };
}

const cached = (queryClient: QueryClient): MessagesInfiniteData | undefined => queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey('c-a'));
const pages = (queryClient: QueryClient): readonly MessagesPage[] => cached(queryClient)?.pages ?? [];

/** Ce que la rangée d'un message montre à qui lit ces langues — le résolveur du fil, sur le message décodé. */
const shown = (queryClient: QueryClient, n: number, prism: readonly string[]): { readonly text: string; readonly language: string } => {
  const message = flattenMessagePages(cached(queryClient) ?? { pages: [] }).find((m) => m.id === id(n));
  if (message === undefined) throw new Error(`message ${n} absent du fil`);
  const { text, language } = served({ preferredLanguages: prism, originalLanguage: message.originalLanguage, translations: message.translations, original: message.content });
  return { text, language };
};

async function loadedPages(count: number, api: ReturnType<typeof gateway>, read: () => ThreadLanguages) {
  const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const thread = openThread(queryClient, depsOf(api.transport, read));
  await settle(queryClient);
  for (let page = 1; page < count; page += 1) await thread.observer.fetchNextPage();
  await settle(queryClient);
  return { queryClient, thread };
}

describe('les langues qu’une fenêtre de messages demande (#26651)', () => {
  const ada = account({ systemLanguage: 'fr', regionalLanguage: 'pt-BR', customDestinationLanguage: 'DE' });

  test('le Prisme du lecteur dans son ordre, puis la langue de son interface', () => {
    expect(threadLanguagesOf({ session: ada, deviceLocale: 'en-US', interfaceLanguage: 'es', asked: [] })).toEqual(['fr', 'pt', 'de', 'en', 'es']);
  });

  test('une langue déjà dans le Prisme n’y entre pas deux fois, quelle que soit sa graphie', () => {
    expect(requestedThreadLanguages({ readerLanguages: ['fr', 'pt-BR', 'EN'], interfaceLanguage: 'pt', asked: ['en-GB', 'es'] })).toEqual(['fr', 'pt', 'en', 'es']);
  });

  test('un invité ou une personne sans session : aucune liste, la fenêtre part sans filtre', () => {
    const guest = { status: 'guest', sessionToken: 's', guest: { language: 'pt' }, expiresAt: Number.MAX_SAFE_INTEGER } as unknown as SessionState;
    expect(threadLanguagesOf({ session: guest, deviceLocale: 'en-US', interfaceLanguage: 'fr', asked: [] })).toBeNull();
    expect(threadLanguagesOf({ session: { status: 'anonymous' }, deviceLocale: 'en-US', interfaceLanguage: 'fr', asked: [] })).toBeNull();
  });

  test('la liste tient dans ce que la passerelle lit : vingt langues, celles du lecteur d’abord', () => {
    const asked = ['es', 'it', 'nl', 'sv', 'da', 'fi', 'pl', 'cs', 'hu', 'ro', 'bg', 'el', 'tr', 'ar', 'he', 'hi', 'th', 'ko'];
    const languages = requestedThreadLanguages({ readerLanguages: ['fr', 'pt', 'de', 'en'], interfaceLanguage: 'ja', asked });
    expect(languages).toHaveLength(20);
    expect(languages.slice(0, 5)).toEqual(['fr', 'pt', 'de', 'en', 'ja']);
  });
});

describe('GET …/messages porte les langues du lecteur (#26651)', () => {
  const ada = account({ systemLanguage: 'fr', regionalLanguage: 'pt-BR', customDestinationLanguage: 'DE' });
  const read = (): ThreadLanguages => threadLanguagesOf({ session: ada, deviceLocale: 'en-US', interfaceLanguage: 'es', asked: [] });

  test('la page récente, une page d’historique et la fenêtre autour d’un message les portent dans l’ordre du Prisme', async () => {
    const api = gateway(120);
    const deps = depsOf(api.transport, read);
    await loadMessages({ ...deps, conversationId: 'c-a' });
    await loadMessages({ ...deps, conversationId: 'c-a', before: id(71) });
    await loadMessagesWindow({ ...deps, conversationId: 'c-a', param: { around: id(40) } });
    await loadMessagesWindow({ ...deps, conversationId: 'c-a', param: { before: id(40) } });
    await loadMessagesWindow({ ...deps, conversationId: 'c-a', param: { after: at(40) } });
    expect(api.languagesAsked()).toEqual(Array.from({ length: 5 }, () => 'fr,pt,de,en,es'));
    expect(api.urls[0]?.searchParams.get('languages')?.split(',')[1]).toBe('pt');
  });

  test('le message se lit dans la langue de RANG 2 : la passerelle n’a joint que ce qui était demandé, et c’en faisait partie', async () => {
    const api = gateway(3);
    const { queryClient } = await loadedPages(1, api, read);
    expect(shown(queryClient, 3, ['fr', 'pt', 'de', 'en'])).toEqual({ text: 'Olá 3', language: 'pt' });
    expect(pages(queryClient)[0]?.messages[0]?.translations.map((t) => t.targetLanguage)).toEqual(['pt', 'en', 'es', 'de']);
    expect(Object.keys(HELD)).toContain('it');
  });

  test('sans compte, l’adresse ne porte pas le paramètre', async () => {
    const api = gateway(3);
    await loadMessages({ ...depsOf(api.transport, () => null), conversationId: 'c-a' });
    expect(api.urls[0]?.searchParams.has('languages')).toBe(false);
    expect(`${api.urls[0]?.pathname}${api.urls[0]?.search}`).toBe('/api/v1/conversations/c-a/messages?limit=50&total=false');
  });
});

describe('le transport de l’application demande les langues de la session (#26651)', () => {
  let restore: RendreGlobal = () => {};
  afterEach(() => {
    restore();
    askedThreadLanguageStore.setState(askedThreadLanguageStore.getInitialState());
    sessionStore.setState({ session: { status: 'anonymous' } });
  });

  test('un compte : ses langues ; un autre transport, sans port posé : aucune', () => {
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    expect(sessionThreadLanguages(httpTransport, 'c-a')?.slice(0, 2)).toEqual(['fr', 'pt']);
    expect(sessionThreadLanguages(httpTransport, 'c-a')).toEqual(currentThreadLanguages());
    expect(sessionThreadLanguages(createHttpTransport({ base: '' }), 'c-a')).toBeNull();
  });

  test('la lecture du fil part avec elles', async () => {
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const sent: HttpRequest[] = [];
    restore = stubGlobal(httpTransport, 'request', (async (request: HttpRequest) => {
      sent.push(request);
      return { ok: true, data: [], cursorPagination: { limit: PAGE, hasMore: false, nextCursor: null } };
    }) as typeof httpTransport.request);
    await loadMessages({ source: 'gateway', transport: httpTransport, conversationId: 'c-a' });
    const languages = new URL(sent[0]?.path ?? '', 'https://gate.test').searchParams.get('languages')?.split(',') ?? [];
    expect(languages.slice(0, 2)).toEqual(['fr', 'pt']);
    expect(languages).toEqual([...(currentThreadLanguages() ?? [])]);
  });

  /* Une langue que ce poste ne lit pas déjà, quelle que soit sa locale, et que la passerelle de ces témoins tient. */
  const outside = (base: readonly string[]): string => ['es', 'de'].find((language) => !base.includes(language)) ?? 'es';

  test('une langue demandée au geste rejoint les langues de SA conversation, pour le compte qui l’a demandée', () => {
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const base = currentThreadLanguages() ?? [];
    const other = outside(base);
    askThreadLanguage('c-a', `${other}-XX`);
    askThreadLanguage('c-a', 'fr');
    askThreadLanguage('c-a', other);
    expect(currentThreadLanguages('c-a')).toEqual([...base, other]);
    expect(currentThreadLanguages('c-b')).toEqual(base);
    expect(currentThreadLanguages()).toEqual(base);
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }, 'u-bob') });
    expect(currentThreadLanguages('c-a')).toEqual(base);
  });

  test('la demander ne relit rien d’elle-même : une version déjà là, ou que le temps réel apporte, ne coûte aucune fenêtre', async () => {
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const other = outside(currentThreadLanguages() ?? []);
    const api = gateway(3);
    const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
    const here = openThread(queryClient, depsOf(api.transport, currentThreadLanguages), 'c-a');
    const stop = watchThreadLanguages(queryClient);
    await settle(queryClient);
    const before = api.urls.length;
    askThreadLanguage('c-a', other);
    await settle(queryClient);
    expect(api.urls.length).toBe(before);
    stop();
    here.stop();
  });
});

describe('une langue hors des siennes, demandée sur un message (#26651, #26310)', () => {
  afterEach(() => {
    askedThreadLanguageStore.setState(askedThreadLanguageStore.getInitialState());
    sessionStore.setState({ session: { status: 'anonymous' } });
  });

  /** Deux pages d'un fil ouvert et un autre fil, la langue demandée comme le fait le geste, et de vraies demandes. */
  const asking = async (reply: Asking) => {
    sessionStore.setState({ session: account({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const mine = currentThreadLanguages() ?? [];
    const other = ['es', 'de'].find((language) => !mine.includes(language)) ?? 'es';
    const api = gateway(80, { asking: reply });
    const deps = depsOf(api.transport, currentThreadLanguages);
    const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
    const here = openThread(queryClient, deps, 'c-a');
    const elsewhere = openThread(queryClient, deps, 'c-b');
    const stopWatching = watchThreadLanguages(queryClient);
    await settle(queryClient);
    await here.observer.fetchNextPage();
    await settle(queryClient);
    const kept = new Map<string, string>();
    const requests = createTranslationRequestStore({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) });
    requests.bind('u-ada');
    const grace: (() => void)[] = [];
    /** Ce que la personne apprend de la fin de sa demande, et si le texte était déjà à l'écran à cet instant. */
    const told: { readonly state: string; readonly reads: string }[] = [];
    const announce = ({ request }: TranslationEntry): void => void told.push({ state: request.state, reads: shown(queryClient, 5, [other]).language });
    const translations = createTranslationRequests({ requests, transport: api.transport, queryClient, announce, now: () => Date.parse(at(0)), afterTextGrace: (run) => void grace.push(run) });
    const before = api.urls.length;
    const target = { kind: 'message', id: id(5) } as const;
    const place = { kind: 'message', conversationId: 'c-a', messageId: id(5) } as const;
    return {
      queryClient,
      other,
      mine,
      translations,
      told,
      states: (): readonly string[] => Object.values(requests.store.getState().entries).map(({ request }) => request.state),
      hold: api.hold,
      breaks: api.breaks,
      target,
      place,
      asked: (): readonly (readonly [string, string | null])[] => api.urls.slice(before).map((url) => [url.pathname.split('/')[4] ?? '', url.searchParams.get('languages')]),
      /** Le geste de la feuille : le fil demande la langue, et la version manquante part. */
      ask: async (): Promise<void> => {
        askThreadLanguage('c-a', other);
        translations.request({ target, language: other, place });
        for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
        await settle(queryClient);
      },
      elapse: async (): Promise<void> => {
        grace.splice(0).forEach((run) => run());
        await settle(queryClient);
      },
      stop: (): void => [stopWatching, here.stop, elsewhere.stop].forEach((end) => end()),
    };
  };

  test('elle existait déjà : les deux pages de CE fil se relisent une fois, et le message ancien se lit dedans', async () => {
    const thread = await asking('ready');
    expect(shown(thread.queryClient, 5, [thread.other]).language).toBe('ja');
    await thread.ask();
    const wanted = [...thread.mine, thread.other].join(',');
    expect(thread.asked()).toEqual([['c-a', wanted], ['c-a', wanted]]);
    expect(shown(thread.queryClient, 5, [thread.other])).toEqual({ text: `${HELD[thread.other]} 5`, language: thread.other });
    thread.stop();
  });

  test('elle se calcule et arrive par le temps réel : aucune fenêtre ne se relit', async () => {
    const thread = await asking('running');
    await thread.ask();
    patchThreadMessages(thread.queryClient, 'c-a', (messages) =>
      messages.map((m) => (m.id === id(5) ? { ...m, translations: [...m.translations, { id: 't', messageId: m.id, targetLanguage: thread.other, translatedContent: 'arrivé' } as never] } : m)),
    );
    thread.translations.receive(servedRequest({ target: thread.target, targetLanguage: thread.other }, 'ready'));
    await thread.elapse();
    expect(thread.asked()).toEqual([]);
    expect(shown(thread.queryClient, 5, [thread.other])).toEqual({ text: 'arrivé', language: thread.other });
    thread.stop();
  });

  test('une passerelle sans `POST /translation-requests` (404) : ce qu’elle tient en base revient quand même, en une relecture (#9223)', async () => {
    const thread = await asking(404);
    askThreadLanguage('c-b', thread.other);
    await thread.ask();
    const wanted = [...thread.mine, thread.other].join(',');
    expect(thread.asked()).toEqual([['c-a', wanted], ['c-a', wanted]]);
    expect(shown(thread.queryClient, 5, [thread.other])).toEqual({ text: `${HELD[thread.other]} 5`, language: thread.other });
    expect(thread.told).toEqual([{ state: 'ready', reads: thread.other }]);
    expect(thread.states()).toEqual(['ready']);
    await thread.ask();
    expect(thread.asked()).toHaveLength(2);
    thread.stop();
  });

  test('la même passerelle, pendant la relecture : la demande reste en cours, aucun échec ne paraît (#9223)', async () => {
    const thread = await asking(404);
    const release = thread.hold();
    askThreadLanguage('c-a', thread.other);
    thread.translations.request({ target: thread.target, language: thread.other, place: thread.place });
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(thread.asked()).toHaveLength(1);
    expect(thread.told).toEqual([]);
    expect(thread.states()).toEqual(['pending']);
    release();
    await settle(thread.queryClient);
    expect(thread.told).toEqual([{ state: 'ready', reads: thread.other }]);
    thread.stop();
  });

  test('une version que rien ne tient : l’échec se dit, une fois, après la relecture', async () => {
    const thread = await asking(404);
    thread.translations.request({ target: thread.target, language: 'nl', place: thread.place });
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(thread.queryClient);
    expect(thread.asked()).toHaveLength(2);
    expect(thread.told).toEqual([{ state: 'failed', reads: 'ja' }]);
    expect(thread.states()).toEqual(['failed']);
    thread.stop();
  });

  test('la relecture elle-même échoue : l’échec se dit, sans la tenter deux fois', async () => {
    const thread = await asking(404);
    thread.breaks('network');
    await thread.ask();
    expect(thread.asked()).toHaveLength(1);
    expect(thread.told).toEqual([{ state: 'failed', reads: 'ja' }]);
    thread.stop();
  });

  test('redemandée pendant la relecture : l’échec d’avant ne dit plus rien, la nouvelle demande suit son cours', async () => {
    const thread = await asking('running');
    await thread.ask();
    const release = thread.hold();
    const stages = [{ kind: 'text', state: 'failed', failure: 'timeout' }] as const;
    thread.translations.receive({ ...servedRequest({ target: thread.target, targetLanguage: thread.other }, 'running'), state: 'failed', failure: 'timeout', stages });
    thread.translations.request({ target: thread.target, language: thread.other, place: thread.place });
    release();
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(thread.queryClient);
    expect(thread.told).toEqual([]);
    expect(thread.states()).toEqual(['running']);
    thread.stop();
  });

  test('un échec appris de la passerelle attend la relecture lui aussi : le texte y était, c’est lui qui s’annonce', async () => {
    const thread = await asking('running');
    await thread.ask();
    const stages = [{ kind: 'text', state: 'failed', failure: 'timeout' }] as const;
    thread.translations.receive({ ...servedRequest({ target: thread.target, targetLanguage: thread.other }, 'running'), state: 'failed', failure: 'timeout', stages });
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(thread.queryClient);
    expect(thread.told).toEqual([{ state: 'ready', reads: thread.other }]);
    expect(thread.states()).toEqual(['ready']);
    thread.stop();
  });

  test('conclue après un rechargement, où le geste est oublié : la relecture la demande et la rapporte', async () => {
    const thread = await asking('running');
    thread.translations.request({ target: thread.target, language: thread.other, place: thread.place });
    await settle(thread.queryClient);
    expect(currentThreadLanguages('c-a')).toEqual(thread.mine);
    thread.translations.receive(servedRequest({ target: thread.target, targetLanguage: thread.other }, 'ready'));
    await thread.elapse();
    expect(shown(thread.queryClient, 5, [thread.other]).language).toBe(thread.other);
    expect(currentThreadLanguages('c-b')).toEqual(thread.mine);
    thread.stop();
  });

  test('refusée après un rechargement, où le geste est oublié : ce que la passerelle tient en base revient quand même', async () => {
    const thread = await asking(404);
    thread.translations.request({ target: thread.target, language: thread.other, place: thread.place });
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(thread.queryClient);
    expect(thread.asked()).toHaveLength(2);
    expect(shown(thread.queryClient, 5, [thread.other]).language).toBe(thread.other);
    thread.stop();
  });

  test('traduite par l’appareil dans une conversation chiffrée : la passerelle n’apprend pas la langue demandée', async () => {
    const thread = await asking('running');
    thread.translations.followDevice({ target: thread.target, language: thread.other, place: thread.place, mayLeaveDevice: false });
    thread.translations.deviceDelivered(id(5), thread.other);
    await settle(thread.queryClient);
    expect(currentThreadLanguages('c-a')).toEqual(thread.mine);
    expect(thread.asked().every(([, languages]) => languages === thread.mine.join(','))).toBe(true);
    thread.stop();
  });

  test('sur une publication : aucun fil ne la demande', async () => {
    const thread = await asking('ready');
    thread.translations.request({ target: { kind: 'post', id: 'p-1' }, language: thread.other, place: { kind: 'post', postId: 'p-1' } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(currentThreadLanguages('c-a')).toEqual(thread.mine);
    expect(thread.asked()).toEqual([]);
    thread.stop();
  });
});

describe('une page tenue ne vaut que pour les langues dans lesquelles elle a été lue (#26651)', () => {
  test('lue sans filtre, elle vaut pour toute liste ; lue filtrée, pour ce qu’elle contient', () => {
    expect(coversThreadLanguages(undefined, 'fr,en')).toBe(true);
    expect(coversThreadLanguages(undefined, undefined)).toBe(true);
    expect(coversThreadLanguages('fr,en,es', 'fr,en')).toBe(true);
    expect(coversThreadLanguages('fr,en', 'en,fr')).toBe(true);
    expect(coversThreadLanguages('fr,en', 'es,en')).toBe(false);
    expect(coversThreadLanguages('fr,en', undefined)).toBe(false);
  });

  test('mêmes langues : revenir sur un fil de trois pages ne relit que sa tête', async () => {
    const api = gateway(140);
    const { queryClient, thread } = await loadedPages(3, api, () => ['fr', 'en']);
    const before = api.urls.length;
    await thread.observer.refetch();
    expect(api.languagesAsked(before)).toEqual(['fr,en']);
    expect(pages(queryClient)).toHaveLength(3);
    thread.stop();
  });

  test('langue changée entre deux lectures : les trois pages se relisent, chacune dans les langues du lecteur', async () => {
    const api = gateway(140);
    const source = reader(['fr', 'en']);
    const { queryClient, thread } = await loadedPages(3, api, source.read);
    expect(shown(queryClient, 5, ['es', 'en'])).toEqual({ text: 'Hello 5', language: 'en' });
    const before = api.urls.length;
    source.become(['es', 'en']);
    await thread.observer.refetch();
    expect(api.languagesAsked(before)).toEqual(['es,en', 'es,en', 'es,en']);
    expect(shown(queryClient, 5, ['es', 'en'])).toEqual({ text: 'Hola 5', language: 'es' });
    thread.stop();
  });

  test('une relecture interrompue puis reprise relit encore tout : la décision se lit sur les pages, pas sur une demande consommée', async () => {
    const api = gateway(140);
    const source = reader(['fr', 'en']);
    const { queryClient, thread } = await loadedPages(3, api, source.read);
    source.become(['es', 'en']);
    const before = api.urls.length;
    const release = api.hold();
    void thread.observer.refetch();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.languagesAsked(before)).toEqual(['es,en']);
    const again = queryClient.invalidateQueries({ queryKey: messagesQueryKey('c-a') });
    release();
    await again;
    await settle(queryClient);
    expect(api.languagesAsked(before)).toEqual(['es,en', 'es,en', 'es,en', 'es,en']);
    expect(pages(queryClient).map((page) => page.languages)).toEqual(['es,en', 'es,en', 'es,en']);
    expect(shown(queryClient, 5, ['es', 'en'])).toEqual({ text: 'Hola 5', language: 'es' });
    thread.stop();
  });

  test('une langue retirée ne relit rien de plus : ce qui est tenu la contient déjà', async () => {
    const api = gateway(140);
    const source = reader(['fr', 'en', 'es']);
    const { queryClient, thread } = await loadedPages(3, api, source.read);
    const before = api.urls.length;
    source.become(['fr', 'en']);
    await thread.observer.refetch();
    expect(api.languagesAsked(before)).toEqual(['fr,en']);
    expect(shown(queryClient, 5, ['es', 'en'])).toEqual({ text: 'Hola 5', language: 'es' });
    thread.stop();
  });

  test('un cache d’avant le filtre, sans marque, se recolle comme avant', async () => {
    const api = gateway(140);
    const { queryClient, thread } = await loadedPages(3, api, () => null);
    expect(pages(queryClient).every((page) => page.languages === undefined)).toBe(true);
    thread.stop();
    const again = openThread(queryClient, depsOf(api.transport, () => ['fr', 'en']));
    const before = api.urls.length;
    await again.observer.refetch();
    expect(api.languagesAsked(before)).toEqual(['fr,en']);
    expect(pages(queryClient)).toHaveLength(3);
    again.stop();
  });
});

describe('changer de langue relit ce qui est ouvert (#26651)', () => {
  test('le fil ouvert se relit de lui-même dès que les langues du lecteur changent, et se lit dans la nouvelle', async () => {
    const api = gateway(120);
    const source = reader(['fr', 'en']);
    const { queryClient, thread } = await loadedPages(2, api, source.read);
    const stop = watchThreadLanguages(queryClient, source);
    await settle(queryClient);
    const before = api.urls.length;
    expect(before).toBe(2);

    source.become(['es', 'en']);
    await settle(queryClient);

    expect(api.languagesAsked(before)).toEqual(['es,en', 'es,en']);
    expect(pages(queryClient).map((page) => page.languages)).toEqual(['es,en', 'es,en']);
    expect(shown(queryClient, 25, ['es', 'en'])).toEqual({ text: 'Hola 25', language: 'es' });
    stop();
    thread.stop();
  });

  test('la PREMIÈRE lecture du fil est en vol quand les langues changent (profil relu au démarrage) : elle repart dans les nouvelles', async () => {
    const api = gateway(120);
    const source = reader(['fr', 'en']);
    const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
    const stop = watchThreadLanguages(queryClient, source);
    const release = api.hold();
    const thread = openThread(queryClient, depsOf(api.transport, source.read));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.languagesAsked()).toEqual(['fr,en']);

    source.become(['es', 'en']);
    release();
    await settle(queryClient);

    expect(api.languagesAsked()).toEqual(['fr,en', 'es,en']);
    expect(pages(queryClient).map((page) => page.languages)).toEqual(['es,en']);
    expect(shown(queryClient, 100, ['es', 'en'])).toEqual({ text: 'Hola 100', language: 'es' });
    stop();
    thread.stop();
  });

  /** La première lecture est en vol dans `fr,en` ; les langues changent, et la seconde échoue ainsi. */
  const secondReadFails = async (down: 'network' | number) => {
    const api = gateway(120);
    const source = reader(['fr', 'en']);
    const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
    const release = api.hold();
    const thread = openThread(queryClient, depsOf(api.transport, source.read));
    await new Promise((resolve) => setTimeout(resolve, 0));
    source.become(['es', 'en']);
    api.breaks(down);
    release();
    await settle(queryClient);
    expect(api.languagesAsked()).toEqual(['fr,en', 'es,en']);
    return { api, queryClient, thread };
  };

  for (const down of ['network', 503, 429] as const) test(`la seconde lecture ne passe pas (${down}) : la page déjà reçue s’affiche, et la suivante la relit dans les nouvelles`, async () => {
    const { api, queryClient, thread } = await secondReadFails(down);
    expect(thread.observer.getCurrentResult().isError).toBe(false);
    expect(pages(queryClient).map((page) => page.languages)).toEqual(['fr,en']);
    expect(shown(queryClient, 100, ['es', 'en'])).toEqual({ text: 'Hello 100', language: 'en' });

    api.breaks(null);
    await thread.observer.refetch();
    expect(pages(queryClient).map((page) => page.languages)).toEqual(['es,en']);
    expect(shown(queryClient, 100, ['es', 'en'])).toEqual({ text: 'Hola 100', language: 'es' });
    thread.stop();
  });

  test('un refus de la seconde lecture (403) est un refus : la page d’avant ne le cache pas', async () => {
    const { queryClient, thread } = await secondReadFails(403);
    expect(thread.observer.getCurrentResult().isError).toBe(true);
    expect(pages(queryClient)).toEqual([]);
    thread.stop();
  });

  test('ni le lecteur parti, ni le fil refermé pendant la seconde lecture ne reçoivent la page d’avant', async () => {
    const outcomeOf = async (interrupt: (stage: { readonly close: AbortController; readonly who: { identity: string } }) => void) => {
      const languages = { now: ['fr', 'en'] as ThreadLanguages };
      const stage = { close: new AbortController(), who: { identity: 'u:ada' } };
      const { transport } = gateway(3);
      const calls = { count: 0 };
      const request = async (sent: HttpRequest) => {
        calls.count += 1;
        if (calls.count === 1) {
          languages.now = ['es', 'en'];
          return transport.request(sent);
        }
        interrupt(stage);
        return { ok: false, status: 0, error: 'coupé', ...(stage.close.signal.aborted ? { code: 'ABORTED' } : {}) };
      };
      const interrupted = { identity: () => stage.who.identity, request } as unknown as HttpTransport;
      const { ok } = await loadMessages({ ...depsOf(interrupted, () => languages.now), conversationId: 'c-a', signal: stage.close.signal });
      expect(calls.count).toBe(2);
      return ok ? 'page' : 'échec';
    };
    expect(await outcomeOf(() => undefined)).toBe('page');
    expect(await outcomeOf(({ close }) => close.abort())).toBe('échec');
    expect(await outcomeOf(({ who }) => void (who.identity = 'u:bob'))).toBe('échec');
  });

  test('la fenêtre ancrée autour d’un message, jamais relue d’elle-même, l’est aussi', async () => {
    const api = gateway(120);
    const source = reader(['fr', 'en']);
    const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
    const observer = new InfiniteQueryObserver(queryClient, anchoredMessagesQuery(depsOf(api.transport, source.read), 'c-a', id(100)));
    const unsubscribe = observer.subscribe(() => undefined);
    const stop = watchThreadLanguages(queryClient, source);
    await settle(queryClient);
    const before = api.urls.length;

    source.become(['es', 'en']);
    await settle(queryClient);

    expect(api.urls.slice(before).map((url) => [url.searchParams.get('around'), url.searchParams.get('languages')])).toEqual([[id(100), 'es,en']]);
    stop();
    unsubscribe();
  });

  test('rien ne change, ou une langue s’en va : aucune requête', async () => {
    const api = gateway(120);
    const source = reader(['fr', 'en', 'es']);
    const { queryClient, thread } = await loadedPages(2, api, source.read);
    const stop = watchThreadLanguages(queryClient, source);
    await settle(queryClient);
    const before = api.urls.length;

    source.become(['fr', 'en', 'es']);
    source.become(['fr', 'en']);
    source.become(null);
    await settle(queryClient);

    expect(api.urls.length).toBe(before);
    stop();
    thread.stop();
  });
});

describe('une passerelle qui ignore le paramètre sert toutes les traductions : ce qui se lit ne change pas (#9223)', () => {
  const read = (): ThreadLanguages => ['fr', 'pt', 'en'];

  test('le même texte, dans la même langue, que derrière une passerelle qui filtre', async () => {
    const filtering = await loadedPages(1, gateway(3), read);
    const ignoring = await loadedPages(1, gateway(3, { ignoresLanguages: true }), read);
    expect(pages(filtering.queryClient)[0]?.messages[0]?.translations.map((t) => t.targetLanguage)).toEqual(['pt', 'en']);
    expect(pages(ignoring.queryClient)[0]?.messages[0]?.translations.map((t) => t.targetLanguage)).toEqual(['pt', 'en', 'es', 'de', 'it']);
    for (const prism of [[], ['fr'], ['fr', 'pt', 'en'], ['en', 'pt']] as const) {
      for (const n of [1, 2, 3]) expect(shown(ignoring.queryClient, n, prism)).toEqual(shown(filtering.queryClient, n, prism));
    }
    expect(shown(ignoring.queryClient, 3, ['fr', 'pt', 'en'])).toEqual({ text: 'Olá 3', language: 'pt' });
    expect(shown(ignoring.queryClient, 3, [])).toEqual({ text: 'こんにちは 3', language: 'ja' });
  });

  test('et revenir sur le fil ne relit toujours que sa tête', async () => {
    const api = gateway(140, { ignoresLanguages: true });
    const { queryClient, thread } = await loadedPages(3, api, read);
    const before = api.urls.length;
    await thread.observer.refetch();
    expect(api.urls.length - before).toBe(1);
    expect(pages(queryClient)).toHaveLength(3);
    thread.stop();
  });
});
