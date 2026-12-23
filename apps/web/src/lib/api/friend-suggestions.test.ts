import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';
import * as directoryEndpoints from '@meeshy/shared/api/endpoints/directory';
import {
  FRIEND_SUGGESTION_REASON_KINDS,
  FriendSuggestionsResponseSchema,
  primarySuggestionReason,
  type FriendSuggestionReason,
} from '@meeshy/shared/types/friend-suggestions';

import { performDismissSuggestion, type FriendActionDeps } from './friend-actions';
import {
  FRIEND_SUGGESTIONS_QUERY_KEY,
  SUGGESTION_REASON_STRENGTH,
  decodeFriendSuggestions,
  dismissFriendSuggestion,
  loadFriendSuggestions,
  personOfSuggestion,
  primaryReasonOf,
  type FriendSuggestionsResponse,
} from './friend-suggestions';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * LE PORT DES SUGGESTIONS D'AMIS (#21316) — confronté au CONTRAT partagé
 * (`@meeshy/shared/types/friend-suggestions`), que ce témoin a le droit
 * d'importer à l'exécution quand le code livré ne l'a pas (`zod` classique).
 */
const wire = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  day: '2026-12-02',
  dailyLimit: 6,
  refreshesAt: '2026-12-03T00:00:00.000Z',
  suggestions: [
    {
      id: 'u-lea',
      username: 'lea.martin',
      displayName: 'Léa Martin',
      avatarUrl: null,
      reasons: [
        { kind: 'shared-language', languages: ['fr'] },
        { kind: 'mutual-friends', count: 3 },
      ],
    },
  ],
  ...overrides,
});

const transportServing = (answer: ApiResult<unknown>): { readonly transport: HttpTransport; readonly calls: HttpRequest[] } => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      calls.push(request);
      return answer;
    },
  } as unknown as HttpTransport;
  return { transport, calls };
};

describe('le décodeur du web lit ce que le contrat partagé accepte', () => {
  test('une réponse valide pour le contrat se décode à l’identique', () => {
    const served = wire();
    expect(FriendSuggestionsResponseSchema.safeParse(served).success).toBe(true);
    expect(decodeFriendSuggestions(served)).toEqual(FriendSuggestionsResponseSchema.parse(served) as FriendSuggestionsResponse);
  });

  test('la carte complète — langues, pays, bannière, accent, décor — se décode comme le contrat la lit', () => {
    const ring = { pack: 'meeshy-rings', item: 'aurora', origin: 'builtin', contract: null };
    const served = wire({
      suggestions: [
        {
          id: 'u-lea',
          username: 'lea.martin',
          displayName: 'Léa Martin',
          avatarUrl: 'https://cdn.meeshy.me/a.jpg',
          reasons: [{ kind: 'mutual-friends', count: 3 }],
          languages: ['fr', 'pt', 'wo'],
          countryCode: 'SN',
          bannerUrl: 'https://cdn.meeshy.me/b.jpg',
          accentColor: '#E91E63',
          profileDecor: { avatarRing: ring, banner: null, bannerFrame: null },
        },
      ],
    });
    expect(decodeFriendSuggestions(served)).toEqual(FriendSuggestionsResponseSchema.parse(served) as FriendSuggestionsResponse);
  });

  test('une passerelle d’avant la carte : champ absent ⇒ aucune langue, aucun pays, aucune bannière, aucun accent, décor vide', () => {
    const [person] = decodeFriendSuggestions(wire())?.suggestions ?? [];
    expect(person).toMatchObject({ languages: [], countryCode: null, bannerUrl: null, accentColor: null, profileDecor: { avatarRing: null, banner: null, bannerFrame: null } });
  });

  test('un champ de carte illisible se retire seul, la personne reste', () => {
    const served = wire({
      suggestions: [
        {
          id: 'u-1',
          username: 'a',
          displayName: 'A',
          avatarUrl: null,
          reasons: [{ kind: 'in-your-contacts' }],
          languages: ['fr', 7, '', ' EN ', 'fr'],
          countryCode: 'Sénégal',
          bannerUrl: '   ',
          accentColor: 'url(javascript:1)',
          profileDecor: { avatarRing: { pack: 'x' }, banner: 'nope' },
        },
      ],
    });
    const [person] = decodeFriendSuggestions(served)?.suggestions ?? [];
    expect(person).toMatchObject({ id: 'u-1', languages: ['fr', 'en'], countryCode: null, bannerUrl: null, accentColor: null, profileDecor: { avatarRing: null, banner: null, bannerFrame: null } });
  });

  test('le pays se range en capitales, l’accent sans dièse en reçoit un', () => {
    const served = wire({
      suggestions: [{ id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, reasons: [{ kind: 'in-your-contacts' }], countryCode: 'br', accentColor: '4ECDC4' }],
    });
    expect(decodeFriendSuggestions(served)?.suggestions[0]).toMatchObject({ countryCode: 'BR', accentColor: '#4ECDC4' });
  });

  test('le contour équipé voyage avec la personne des lignes et des gestes', () => {
    const ring = { pack: 'meeshy-rings', item: 'aurora', origin: 'builtin' as const, contract: null };
    const [person] = decodeFriendSuggestions(wire({ suggestions: [{ id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, reasons: [{ kind: 'in-your-contacts' }], profileDecor: { avatarRing: ring } }] }))?.suggestions ?? [];
    expect(person === undefined ? null : personOfSuggestion(person)).toMatchObject({ id: 'u-1', ring });
    const [bare] = decodeFriendSuggestions(wire())?.suggestions ?? [];
    expect(bare === undefined ? [] : Object.keys(personOfSuggestion(bare))).not.toContain('ring');
  });

  test('chaque raison du contrat, la sixième comprise, est lue', () => {
    const reasons: readonly FriendSuggestionReason[] = [
      { kind: 'in-your-contacts' },
      { kind: 'has-you-in-contacts' },
      { kind: 'mutual-friends', count: 2 },
      { kind: 'in-a-friends-contacts', count: 4 },
      { kind: 'shared-community', count: 1, communityName: 'Dakar Tech' },
      { kind: 'shared-language', languages: ['fr', 'en'] },
    ];
    const served = wire({ suggestions: [{ id: 'u-1', username: 'a', displayName: 'A', avatarUrl: 'https://x/a.png', reasons }] });
    expect(FriendSuggestionsResponseSchema.safeParse(served).success).toBe(true);
    expect(decodeFriendSuggestions(served)?.suggestions[0]?.reasons).toEqual([...reasons]);
  });

  test('une raison d’un `kind` inconnu est écartée, la personne et ses autres raisons restent', () => {
    const served = wire({
      suggestions: [
        { id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, reasons: [{ kind: 'same-school', school: 'X' }, { kind: 'mutual-friends', count: 1 }] },
        { id: 'u-2', username: 'b', displayName: 'B', avatarUrl: null, reasons: [{ kind: 'same-school', school: 'X' }] },
      ],
    });
    const decoded = decodeFriendSuggestions(served);
    expect(decoded?.suggestions.map((s) => s.id)).toEqual(['u-1', 'u-2']);
    expect(decoded?.suggestions[0]?.reasons).toEqual([{ kind: 'mutual-friends', count: 1 }]);
    expect(decoded?.suggestions[1]?.reasons).toEqual([]);
  });

  test('une raison connue mais mal formée est écartée ; une personne illisible aussi, jamais toutes', () => {
    const served = wire({
      suggestions: [
        { id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, reasons: [{ kind: 'mutual-friends', count: 0 }, { kind: 'in-your-contacts' }] },
        { username: 'sans-id', displayName: 'X', avatarUrl: null, reasons: [] },
        'pas un objet',
      ],
    });
    const decoded = decodeFriendSuggestions(served);
    expect(decoded?.suggestions).toHaveLength(1);
    expect(decoded?.suggestions[0]?.reasons).toEqual([{ kind: 'in-your-contacts' }]);
  });

  test('le jour où la personne a été proposée se lit ; un jour illisible se retire seul (#26118)', () => {
    const person = { id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, reasons: [{ kind: 'in-your-contacts' }] };
    const dayOf = (suggestedOn: unknown) => decodeFriendSuggestions(wire({ suggestions: [{ ...person, suggestedOn }] }))?.suggestions[0]?.suggestedOn;
    expect(dayOf('2026-12-01')).toBe('2026-12-01');
    expect(dayOf('hier')).toBeUndefined();
    expect(dayOf(null)).toBeUndefined();
  });

  test('aucune présence n’entre dans la projection, même servie', () => {
    const served = wire({
      suggestions: [{ id: 'u-1', username: 'a', displayName: 'A', avatarUrl: null, isOnline: true, lastActiveAt: '2026-12-02T10:00:00.000Z', reasons: [{ kind: 'in-your-contacts' }] }],
    });
    expect(Object.keys(decodeFriendSuggestions(served)?.suggestions[0] ?? {}).sort()).toEqual([
      'accentColor',
      'avatarUrl',
      'bannerUrl',
      'countryCode',
      'displayName',
      'id',
      'languages',
      'profileDecor',
      'reasons',
      'username',
    ]);
  });

  test('une enveloppe illisible rend `null`', () => {
    expect(decodeFriendSuggestions(null)).toBeNull();
    expect(decodeFriendSuggestions({ suggestions: [] })).toBeNull();
  });
});

describe('la raison principale est celle du contrat', () => {
  test('l’ordre de force du web est celui de `FRIEND_SUGGESTION_REASON_KINDS`', () => {
    expect([...SUGGESTION_REASON_STRENGTH]).toEqual([...FRIEND_SUGGESTION_REASON_KINDS]);
  });

  test('`primaryReasonOf` rend ce que `primarySuggestionReason` rend, sur un rang autre que le premier', () => {
    const cases: readonly (readonly FriendSuggestionReason[])[] = [
      [{ kind: 'shared-language', languages: ['fr'] }, { kind: 'mutual-friends', count: 3 }],
      [{ kind: 'shared-community', count: 2, communityName: null }, { kind: 'in-a-friends-contacts', count: 1 }],
      [{ kind: 'in-a-friends-contacts', count: 5 }, { kind: 'mutual-friends', count: 1 }, { kind: 'has-you-in-contacts' }],
      [],
    ];
    cases.forEach((reasons) => expect(primaryReasonOf(reasons)).toEqual(primarySuggestionReason(reasons)));
    expect(primaryReasonOf(cases[1] ?? [])).toEqual({ kind: 'in-a-friends-contacts', count: 1 });
  });
});

describe('les deux adresses', () => {
  test('lire et écarter appellent les entrées du catalogue `directory`, l’identifiant encodé', async () => {
    const reading = transportServing({ ok: true, data: wire() });
    const loaded = await loadFriendSuggestions({ source: 'gateway', transport: reading.transport });
    expect(loaded.ok && loaded.data.suggestions[0]?.id).toBe('u-lea');
    expect(reading.calls.map((call) => [call.method, call.path])).toEqual([['GET', directoryEndpoints.suggestions]]);

    const dismissing = transportServing({ ok: true, data: null });
    await dismissFriendSuggestion({ source: 'gateway', transport: dismissing.transport }, 'u/1');
    expect(dismissing.calls.map((call) => [call.method, call.path])).toEqual([['POST', directoryEndpoints.suggestionsByUserIdDismiss('u/1')]]);
    expect(dismissing.calls[0]?.path.endsWith('/directory/suggestions/u%2F1/dismiss')).toBe(true);
  });

  test('une charge illisible est un échec, jamais une liste vide inventée', async () => {
    const { transport } = transportServing({ ok: true, data: 'n’importe quoi' });
    expect((await loadFriendSuggestions({ source: 'gateway', transport })).ok).toBe(false);
  });
});

describe('écarter une suggestion est optimiste, et se défait sur échec', () => {
  const seeded = (): QueryClient => {
    const queryClient = new QueryClient();
    queryClient.setQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY, decodeFriendSuggestions(wire()) as FriendSuggestionsResponse);
    return queryClient;
  };
  const idsOf = (queryClient: QueryClient) => queryClient.getQueryData<FriendSuggestionsResponse>(FRIEND_SUGGESTIONS_QUERY_KEY)?.suggestions.map((s) => s.id);
  const depsOf = (queryClient: QueryClient, transport: HttpTransport, online = true): FriendActionDeps => ({
    source: 'gateway',
    transport,
    queryClient,
    isOnline: () => online,
    viewerId: () => 'u-me',
  });

  test('la carte part AVANT la réponse, et reste partie quand la passerelle confirme', async () => {
    const queryClient = seeded();
    let release: (answer: ApiResult<unknown>) => void = () => undefined;
    const transport = { request: () => new Promise<ApiResult<unknown>>((resolve) => (release = resolve)) } as unknown as HttpTransport;
    const outcome = performDismissSuggestion({ userId: 'u-lea', deps: depsOf(queryClient, transport) });
    await Promise.resolve();
    expect(idsOf(queryClient)).toEqual([]);
    release({ ok: true, data: null });
    expect(await outcome).toBe('done');
    expect(idsOf(queryClient)).toEqual([]);
  });

  test('un refus de la passerelle remet la carte à sa place', async () => {
    const queryClient = seeded();
    const { transport } = transportServing({ ok: false, status: 500, error: 'panne' });
    expect(await performDismissSuggestion({ userId: 'u-lea', deps: depsOf(queryClient, transport) })).toBe('failed');
    expect(idsOf(queryClient)).toEqual(['u-lea']);
  });

  test('hors ligne, rien ne part et rien ne bouge', async () => {
    const queryClient = seeded();
    const { transport, calls } = transportServing({ ok: true, data: null });
    expect(await performDismissSuggestion({ userId: 'u-lea', deps: depsOf(queryClient, transport, false) })).toBe('offline');
    expect(calls).toHaveLength(0);
    expect(idsOf(queryClient)).toEqual(['u-lea']);
  });
});
