import { InfiniteQueryObserver } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { currentInterfaceLanguage, setInterfaceLanguage } from '@/lib/interface-language';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { liveQueryClient } from '@/test-support/live-query-client';
import { settle } from '@/test-support/live-relecture';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { createHttpTransport } from './http';
import { messagesInfiniteOptions } from './messages';
import { sessionStore, type SessionState } from './session';
import { currentThreadLanguages, watchThreadLanguages } from './thread-languages';

/**
 * **CHANGER DE LANGUE RELIT LE FIL OUVERT, DE LA SESSION À LA REQUÊTE** (#26651) — `thread-languages.test.ts` joue la règle
 * sur un lecteur de laboratoire ; ici c'est la source que l'application pose : le profil de la session et la langue de
 * l'interface.
 */
isolateSessionStore();
isolateInterfaceLanguage();
beforeAll(() => {
  ensureHappyDomRegistered();
});
afterAll(async () => {
  localStorage.clear();
  await releaseHappyDomIfRegistered();
});

const signedIn = (languages: { readonly systemLanguage: string; readonly regionalLanguage: string }): SessionState =>
  ({ status: 'authenticated', user: { id: 'u-ada', username: 'ada', displayName: 'Ada', ...languages }, token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER }) as SessionState;

function openedThread() {
  const asked: (readonly string[])[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    asked.push(new URL(String(input), 'https://gate.test').searchParams.get('languages')?.split(',') ?? []);
    return new Response(JSON.stringify({ success: true, data: [], cursorPagination: { limit: 50, hasMore: false, nextCursor: null }, hasNewer: false }), { status: 200 });
  }) as typeof fetch;
  const queryClient = liveQueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl }), threadLanguages: currentThreadLanguages } as const;
  const close = new InfiniteQueryObserver(queryClient, { ...messagesInfiniteOptions(deps, 'c-a'), staleTime: 60_000 }).subscribe(() => undefined);
  const stopWatching = watchThreadLanguages(queryClient);
  return {
    asked,
    settled: () => settle(queryClient),
    stop: (): void => {
      stopWatching();
      close();
    },
  };
}

describe('la source que l’application pose : le profil et l’interface', () => {
  const running: (() => void)[] = [];
  afterEach(() => running.splice(0).forEach((stop) => stop()));

  test('une langue ajoutée au profil, puis une autre interface : à chaque fois le fil ouvert se relit, une fois, avec elle', async () => {
    await setInterfaceLanguage('fr');
    sessionStore.setState({ session: signedIn({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const thread = openedThread();
    running.push(thread.stop);
    await thread.settled();
    expect(thread.asked).toHaveLength(1);
    expect(thread.asked[0]).not.toContain('sv');

    sessionStore.setState({ session: signedIn({ systemLanguage: 'fr', regionalLanguage: 'sv' }) });
    await thread.settled();
    expect(thread.asked).toHaveLength(2);
    expect(thread.asked[1]?.slice(0, 2)).toEqual(['fr', 'sv']);

    expect(thread.asked[1]).not.toContain('de');
    await setInterfaceLanguage('de');
    expect(currentInterfaceLanguage()).toBe('de');
    await thread.settled();
    expect(thread.asked).toHaveLength(3);
    expect(thread.asked[2]).toContain('de');
  });

  test('un profil relu à l’identique ne relit aucun fil', async () => {
    await setInterfaceLanguage('fr');
    sessionStore.setState({ session: signedIn({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    const thread = openedThread();
    running.push(thread.stop);
    await thread.settled();
    sessionStore.setState({ session: signedIn({ systemLanguage: 'fr', regionalLanguage: 'pt' }) });
    await thread.settled();
    expect(thread.asked).toHaveLength(1);
  });

  /* Le module ouvre une connexion dès qu'on l'importe : son branchement se lit, il ne se joue pas. */
  test('la connexion de l’application branche la règle sur le cache des fils', () => {
    const lines = readFileSync(new URL('./realtime.ts', import.meta.url), 'utf8').split('\n');
    expect(lines).toContain('watchThreadLanguages(appQueryClient);');
  });
});
