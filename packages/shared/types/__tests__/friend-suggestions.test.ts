import { describe, expect, it } from 'vitest';
import {
  FRIEND_SUGGESTIONS_DAILY_MAX,
  FRIEND_SUGGESTIONS_DAILY_MIN,
  FRIEND_SUGGESTIONS_POOL_MAX,
  FriendSuggestionSchema,
  FriendSuggestionsResponseSchema,
  dailyRandomPickCount,
  dailySuggestionQuota,
  FRIEND_SUGGESTION_REASON_KINDS,
  FriendSuggestionReasonSchema,
  friendSuggestionDay,
  mayCrossAgeClass,
  primarySuggestionReason,
} from '../friend-suggestions.js';

const suggestion = (overrides: Record<string, unknown> = {}) => ({
  id: '65f000000000000000000001',
  username: 'ada',
  displayName: 'Ada',
  avatarUrl: null,
  reasons: [{ kind: 'mutual-friends', count: 3 }],
  ...overrides,
});

describe('dailySuggestionQuota', () => {
  it('offre le maximum à un compte sans ami', () => {
    expect(dailySuggestionQuota({ friendCount: 0, pendingSentCount: 0 })).toBe(FRIEND_SUGGESTIONS_DAILY_MAX);
  });

  it('décroît quand le réseau grandit', () => {
    const quotas = [0, 5, 20, 50, 500].map((friendCount) => dailySuggestionQuota({ friendCount, pendingSentCount: 0 }));
    expect(quotas).toEqual([10, 6, 4, 2, 2]);
  });

  it('se réduit quand des demandes envoyées restent sans réponse', () => {
    const calm = dailySuggestionQuota({ friendCount: 0, pendingSentCount: 0 });
    const waiting = dailySuggestionQuota({ friendCount: 0, pendingSentCount: 12 });
    expect(waiting).toBeLessThan(calm);
  });

  it('ne descend jamais sous le minimum ni ne dépasse le maximum', () => {
    const extremes = [
      dailySuggestionQuota({ friendCount: 10_000, pendingSentCount: 10_000 }),
      dailySuggestionQuota({ friendCount: -3, pendingSentCount: -3 }),
    ];
    expect(extremes).toEqual([FRIEND_SUGGESTIONS_DAILY_MIN, FRIEND_SUGGESTIONS_DAILY_MAX]);
  });
});

describe('dailySuggestionQuota — la taille de la plateforme', () => {
  it('plafonne à une proposition par tranche de cinquante comptes', () => {
    const quotas = [0, 40, 120, 260, 500, 5000].map((platformUserCount) =>
      dailySuggestionQuota({ friendCount: 0, pendingSentCount: 0, platformUserCount }),
    );
    expect(quotas).toEqual([1, 1, 3, 6, 10, 10]);
  });

  it('ne relève jamais ce que le réseau du lecteur accorde', () => {
    expect(dailySuggestionQuota({ friendCount: 500, pendingSentCount: 0, platformUserCount: 100_000 })).toBe(2);
  });
});

describe('dailyRandomPickCount', () => {
  it('rend zéro, une ou deux personnes selon le tirage, jamais plus', () => {
    expect([0, 1, 2, 3, 4, 7, -3].map(dailyRandomPickCount)).toEqual([0, 1, 1, 2, 0, 2, 2]);
  });
});

describe('friendSuggestionDay', () => {
  it('rend le jour UTC de l’instant', () => {
    expect(friendSuggestionDay(new Date('2026-12-02T23:59:59.000Z'))).toBe('2026-12-02');
    expect(friendSuggestionDay(new Date('2026-12-03T00:00:00.000Z'))).toBe('2026-12-03');
  });
});

describe('FriendSuggestionSchema', () => {
  it('accepte une suggestion avec ses raisons', () => {
    expect(FriendSuggestionSchema.safeParse(suggestion()).success).toBe(true);
  });

  it('refuse tout champ voisin : aucune présence ne voyage à côté', () => {
    expect(FriendSuggestionSchema.safeParse(suggestion({ isOnline: true })).success).toBe(false);
    expect(FriendSuggestionSchema.safeParse(suggestion({ lastActiveAt: '2026-12-02T10:00:00.000Z' })).success).toBe(false);
  });

  it('porte de quoi dessiner la carte : langues, pays, bannière, accent, décor', () => {
    const parsed = FriendSuggestionSchema.parse(
      suggestion({
        languages: ['fr', 'en'],
        countryCode: 'PT',
        bannerUrl: 'https://cdn/b.jpg',
        accentColor: '#6366F1',
        profileDecor: { avatarRing: { pack: 'aurora', item: 'ring', origin: 'official', contract: null }, banner: null, bannerFrame: null },
      }),
    );
    expect(parsed.countryCode).toBe('PT');
    expect(parsed.profileDecor.avatarRing?.pack).toBe('aurora');
  });

  it('rend une carte nue quand rien n’est servi', () => {
    const parsed = FriendSuggestionSchema.parse(suggestion());
    expect(parsed).toMatchObject({ languages: [], countryCode: null, bannerUrl: null, accentColor: null });
    expect(parsed.profileDecor).toEqual({ avatarRing: null, banner: null, bannerFrame: null });
  });

  it('refuse une suggestion sans raison', () => {
    expect(FriendSuggestionSchema.safeParse(suggestion({ reasons: [] })).success).toBe(false);
  });
});

describe('FriendSuggestionsResponseSchema', () => {
  it('borne la liste au maximum du jour', () => {
    const many = Array.from({ length: FRIEND_SUGGESTIONS_POOL_MAX + 1 }, (_, index) => suggestion({ id: `id-${index}` }));
    const parsed = FriendSuggestionsResponseSchema.safeParse({
      day: '2026-12-02',
      dailyLimit: 10,
      refreshesAt: '2026-12-03T00:00:00.000Z',
      suggestions: many,
    });
    expect(parsed.success).toBe(false);
  });
});

describe('primarySuggestionReason', () => {
  it('élit la raison la plus forte, quel que soit l’ordre servi', () => {
    const reason = primarySuggestionReason([
      { kind: 'shared-language', languages: ['fr'] },
      { kind: 'mutual-friends', count: 2 },
      { kind: 'in-your-contacts' },
    ]);
    expect(reason?.kind).toBe('in-your-contacts');
  });

  it('rend null sans raison', () => {
    expect(primarySuggestionReason([])).toBeNull();
  });
});

describe('in-a-friends-contacts', () => {
  it('se range juste après les amis communs dans l’ordre de force', () => {
    const kinds = [...FRIEND_SUGGESTION_REASON_KINDS];
    expect(kinds.indexOf('in-a-friends-contacts')).toBe(kinds.indexOf('mutual-friends') + 1);
  });

  it('porte le nombre d’amis dont le carnet contient la personne', () => {
    expect(FriendSuggestionReasonSchema.safeParse({ kind: 'in-a-friends-contacts', count: 2 }).success).toBe(true);
    expect(FriendSuggestionReasonSchema.safeParse({ kind: 'in-a-friends-contacts', count: 0 }).success).toBe(false);
    expect(FriendSuggestionReasonSchema.safeParse({ kind: 'in-a-friends-contacts' }).success).toBe(false);
  });
});

describe('close-circle-chain', () => {
  it('se range après le carnet d’un ami et avant la communauté', () => {
    const kinds = [...FRIEND_SUGGESTION_REASON_KINDS];
    expect(kinds.indexOf('close-circle-chain')).toBe(kinds.indexOf('in-a-friends-contacts') + 1);
    expect(kinds.indexOf('close-circle-chain')).toBeLessThan(kinds.indexOf('shared-community'));
  });

  it('ne porte aucun champ voisin', () => {
    expect(FriendSuggestionReasonSchema.safeParse({ kind: 'close-circle-chain' }).success).toBe(true);
    expect(FriendSuggestionReasonSchema.safeParse({ kind: 'close-circle-chain', via: 'x' }).success).toBe(false);
  });
});

describe('mayCrossAgeClass', () => {
  it.each([
    [{ kind: 'in-your-contacts' }],
    [{ kind: 'has-you-in-contacts' }],
    [{ kind: 'mutual-friends', count: 1 }],
    [{ kind: 'in-a-friends-contacts', count: 1 }],
    [{ kind: 'close-circle-chain' }],
  ] as const)('ouvre le croisement de classe d’âge sur un lien réel : %j', (reason) => {
    expect(mayCrossAgeClass([{ kind: 'shared-language', languages: ['fr'] }, reason])).toBe(true);
  });

  it('ne l’ouvre ni sur une communauté, ni sur une langue, ni sans raison', () => {
    expect(
      mayCrossAgeClass([
        { kind: 'shared-community', count: 3, communityName: 'Lisbonne' },
        { kind: 'shared-language', languages: ['fr'] },
      ]),
    ).toBe(false);
    expect(mayCrossAgeClass([])).toBe(false);
  });
});
