import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { mayHaveOtherLanguages } from '@/lib/view/message-translation';
import { knownTranslationLanguagesOf, translatedLanguagesOf } from '@/lib/view/message';
import { settle } from '@/test-support/live-relecture';
import { liveQueryClient } from '@/test-support/live-query-client';
import { routedTransport } from '@/test-support/routed-transport';
import { isolateSessionStore } from '@/test-support/session-isolation';
import { localMessage } from '@/test-support/thread-cache';

import type { ConversationsDeps } from './conversations';
import { apiDeps } from './deps';
import { readHeldTranslations } from './held-translations';
import type { ApiResult } from './http';
import { messagesInfiniteOptions, messagesQueryKey } from './messages';
import type { MessagesInfiniteData } from './messages-pages';
import { applyMessageEdited } from './realtime-message-mutations';
import { sessionStore } from './session';
import { currentThreadLanguages } from './thread-languages';
import type { Message } from './types';

/**
 * UNE LANGUE QUE LA PASSERELLE NOMME SANS EN JOINDRE LE TEXTE (#26684) — sous `?languages=`, elle retire les autres textes et
 * dit leur code (`availableLanguages`) : elles restent proposées, et la version choisie se lit au geste.
 */
isolateSessionStore();
const TEXTS: Readonly<Record<string, string>> = { de: 'Hallo', en: 'Hello', es: 'Hola' };
const base: Message = localMessage({ id: 'm1', conversationId: 'c-a', senderId: 'u-2', content: 'Bonjour', createdAt: new Date('2026-12-28T10:00:00.000Z') });

function rowOf(languages: readonly string[] | undefined): unknown {
  const held = Object.entries(TEXTS).filter(([code]) => languages === undefined || languages.includes(code));
  return {
    ...base,
    originalLanguage: 'fr',
    translations: held.map(([code, text]) => ({ id: `m1-${code}`, messageId: 'm1', targetLanguage: code, translatedContent: text })),
    ...(languages === undefined ? {} : { availableLanguages: Object.keys(TEXTS) }),
  };
}

function opened() {
  const { transport, calls } = routedTransport((req): ApiResult<unknown> | undefined => {
    const url = new URL(req.path, 'https://banc.invalid');
    if (!url.pathname.endsWith('/messages')) return undefined;
    return { ok: true, data: [rowOf(url.searchParams.get('languages')?.split(','))], cursorPagination: { limit: 50, hasMore: false, nextCursor: null } } as ApiResult<unknown>;
  });
  const deps: ConversationsDeps = { source: 'gateway', transport, threadLanguages: () => ['fr', 'en'] };
  const queryClient: QueryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new InfiniteQueryObserver(queryClient, { ...messagesInfiniteOptions(deps, 'c-a'), enabled: false });
  const held = (): Message => queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey('c-a'))?.pages[0]?.messages[0] as Message;
  const read = async (): Promise<Message> => {
    await observer.refetch();
    await settle(queryClient);
    return held();
  };
  const asked = (): readonly (string | null)[] => calls().map(({ path }) => new URL(path, 'https://banc.invalid').searchParams.get('languages'));
  return { deps, queryClient, read, held, asked };
}

describe('une langue nommée sans son texte (#26684)', () => {
  test('les textes du lecteur seuls arrivent, et les autres langues restent proposées', async () => {
    const { read, asked } = opened();
    const message = await read();
    expect(asked()).toEqual(['fr,en']);
    expect(translatedLanguagesOf(message)).toEqual(['en']);
    expect([...knownTranslationLanguagesOf(message)].sort()).toEqual(['de', 'en', 'es']);
  });

  test('une lecture d’un seul message la ramène, et la relecture suivante la garde', async () => {
    const { deps, queryClient, read, held, asked } = opened();
    await read();
    expect(await readHeldTranslations({ deps, queryClient, conversationId: 'c-a', messageId: 'm1', languages: ['es'] })).toBe(true);
    expect([...translatedLanguagesOf(held())].sort()).toEqual(['en', 'es']);
    expect([...translatedLanguagesOf(await read())].sort()).toEqual(['en', 'es']);
    expect(asked()).toEqual(['fr,en', 'es', 'fr,en']);
  });

  test('un message modifié entre-temps ne reçoit pas la traduction de son ancien texte', async () => {
    const { deps, queryClient, read, held } = opened();
    await read();
    applyMessageEdited(queryClient, { id: 'm1', conversationId: 'c-a', content: 'Bonsoir', isEdited: true });
    expect(knownTranslationLanguagesOf(held())).toEqual([]);
    await readHeldTranslations({ deps, queryClient, conversationId: 'c-a', messageId: 'm1', languages: ['es'] });
    expect(held()).toMatchObject({ content: 'Bonsoir', translations: [] });
  });
});

describe('ce que la session demande et propose (#26684)', () => {
  const deps = apiDeps as { source: typeof apiDeps.source };
  const source = apiDeps.source;
  const signIn = () => sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
  afterEach(() => {
    deps.source = source;
    endToEndRegimeLedger.getState().reset();
  });

  test('un fil chiffré de bout en bout garde sa lecture entière, un autre part filtré', () => {
    signIn();
    endToEndRegimeLedger.getState().learnEndToEnd('c-scelle');
    expect(currentThreadLanguages('c-scelle')).toBeNull();
    expect(currentThreadLanguages('c-a')).toContain('fr');
  });

  test('la passerelle nomme les langues tenues : « Traduire » s’offre s’il en manque une au fil, et pas sinon', () => {
    signIn();
    deps.source = 'gateway';
    const message = rowOf(['en']) as Message;
    expect(mayHaveOtherLanguages('c-a', message)).toBe(true);
    expect(mayHaveOtherLanguages('c-a', { ...message, availableLanguages: ['en'] })).toBe(false);
  });
});
