import { InfiniteQueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { chooseContentLanguage, clearTranslationChoices } from '@/lib/translation/choices';
import { knownTranslationLanguagesOf, translatedLanguagesOf } from '@/lib/view/message';
import { rereadForReaderLanguages } from '@/lib/view/message-translation-request';
import { settle } from '@/test-support/live-relecture';
import { liveQueryClient } from '@/test-support/live-query-client';
import { routedTransport } from '@/test-support/routed-transport';
import { localMessage } from '@/test-support/thread-cache';

import type { ConversationsDeps } from './conversations';
import { readHeldTranslations } from './held-translations';
import type { ApiResult } from './http';
import { messagesInfiniteOptions, messagesQueryKey } from './messages';
import type { MessagesInfiniteData } from './messages-pages';
import { loadMessagesWindow } from './messages-window';
import { applyMessageEdited } from './realtime-message-mutations';
import type { Message } from './types';

/**
 * UN FIL NE TÉLÉCHARGE QUE LES TRADUCTIONS QU'IL PEUT MONTRER (#26684) — la passerelle de ce témoin suit le contrat C17 :
 * sous `?languages=`, elle retire les autres textes et dit leur code ; une ancienne les retire sans rien dire.
 */
const TEXTS: Readonly<Record<string, string>> = { de: 'Hallo', en: 'Hello', es: 'Hola' };
const base = (id: string, createdAt: string): Message => localMessage({ id, conversationId: 'c-a', senderId: 'u-2', content: 'Bonjour', createdAt: new Date(createdAt) });

function rowOf(row: Message, languages: readonly string[] | undefined, old: boolean): unknown {
  const held = Object.entries(TEXTS).filter(([code]) => languages === undefined || languages.includes(code));
  return {
    ...row,
    originalLanguage: 'fr',
    translations: held.map(([code, text]) => ({ id: `${row.id}-${code}`, messageId: row.id, targetLanguage: code, translatedContent: text })),
    ...(languages === undefined || old ? {} : { availableLanguages: Object.keys(TEXTS) }),
  };
}

function opened(params: { readonly old?: boolean; readonly conversationId?: string } = {}) {
  const { old = false, conversationId = 'c-a' } = params;
  let reader: readonly string[] = ['fr', 'en'];
  const { transport, calls } = routedTransport((req): ApiResult<unknown> | undefined => {
    const url = new URL(req.path, 'https://banc.invalid');
    if (!url.pathname.endsWith('/messages')) return undefined;
    const data = [rowOf(base('m1', '2026-12-28T10:00:00.000Z'), url.searchParams.get('languages')?.split(','), old)];
    return { ok: true, data, cursorPagination: { limit: 50, hasMore: false, nextCursor: null } } as ApiResult<unknown>;
  });
  const deps: ConversationsDeps = { source: 'gateway', transport, threadLanguages: () => reader };
  const queryClient: QueryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new InfiniteQueryObserver(queryClient, { ...messagesInfiniteOptions(deps, conversationId), enabled: false });
  const held = (): Message => queryClient.getQueryData<MessagesInfiniteData>(messagesQueryKey(conversationId))?.pages[0]?.messages[0] as Message;
  const read = async (): Promise<Message> => {
    await observer.refetch();
    await settle(queryClient);
    return held();
  };
  const asked = (): readonly (string | null)[] => calls().map(({ path }) => new URL(path, 'https://banc.invalid').searchParams.get('languages'));
  return { deps, queryClient, read, held, asked, readIn: (languages: readonly string[]) => (reader = languages) };
}

afterEach(() => clearTranslationChoices());

describe('le fil ne demande que les langues du lecteur (#26684)', () => {
  test('ses textes seuls arrivent, et les autres langues restent proposées', async () => {
    const { read, asked } = opened();
    const message = await read();
    expect(asked()).toEqual(['en,fr']);
    expect(translatedLanguagesOf(message)).toEqual(['en']);
    expect([...knownTranslationLanguagesOf(message)].sort()).toEqual(['de', 'en', 'es']);
  });

  test('la fenêtre ouverte autour d’un message suit la même règle', async () => {
    const { deps, asked } = opened();
    await loadMessagesWindow({ ...deps, conversationId: 'c-a', param: { around: 'm1' } });
    expect(asked()).toEqual(['en,fr']);
  });

  test('une passerelle qui tait les langues retirées est relue sans filtre, et le reste de la session aussi', async () => {
    const { read, asked } = opened({ old: true });
    expect([...translatedLanguagesOf(await read())].sort()).toEqual(['de', 'en', 'es']);
    await read();
    expect(asked()).toEqual(['en,fr', null, null]);
  });

  test('un fil chiffré garde sa lecture entière', async () => {
    endToEndRegimeLedger.getState().learnEndToEnd('c-scelle');
    const { read, asked } = opened({ conversationId: 'c-scelle' });
    await read();
    expect(asked()).toEqual([null]);
  });
});

describe('une langue que le fil ne tient pas se lit au geste (#26684)', () => {
  test('une lecture d’un seul message la ramène, et la relecture suivante la garde', async () => {
    const { deps, queryClient, read, held, asked } = opened();
    await read();
    chooseContentLanguage('m1', 'es');
    expect(await readHeldTranslations({ deps, queryClient, conversationId: 'c-a', messageId: 'm1', languages: ['es'] })).toBe(true);
    expect([...translatedLanguagesOf(held())].sort()).toEqual(['en', 'es']);
    expect([...translatedLanguagesOf(await read())].sort()).toEqual(['en', 'es']);
    expect(asked()).toEqual(['en,fr', 'es', 'en,es,fr']);
  });

  test('un message modifié entre-temps ne reçoit pas la traduction de son ancien texte', async () => {
    const { deps, queryClient, read, held } = opened();
    await read();
    applyMessageEdited(queryClient, { id: 'm1', conversationId: 'c-a', content: 'Bonsoir', isEdited: true });
    expect(knownTranslationLanguagesOf(held())).toEqual([]);
    await readHeldTranslations({ deps, queryClient, conversationId: 'c-a', messageId: 'm1', languages: ['es'] });
    expect(held()).toMatchObject({ content: 'Bonsoir', translations: [] });
  });

  test('changer de langue relit le fil ; sans changement, rien ne part', async () => {
    const { deps, queryClient, read, readIn, asked } = opened();
    await read();
    rereadForReaderLanguages('c-a', deps, queryClient);
    expect(queryClient.getQueryState(messagesQueryKey('c-a'))?.isInvalidated).toBe(false);
    readIn(['de', 'fr']);
    rereadForReaderLanguages('c-a', deps, queryClient);
    expect(queryClient.getQueryState(messagesQueryKey('c-a'))?.isInvalidated).toBe(true);
    expect(translatedLanguagesOf(await read())).toEqual(['de']);
    expect(asked().at(-1)).toBe('de,fr');
  });
});
