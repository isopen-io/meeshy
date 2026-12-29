import type { FriendSuggestion, FriendSuggestionsResponse } from '@meeshy/shared/types/friend-suggestions';

import type { ApiResult } from './http';

/**
 * **LE CORPUS DE RECETTE DES SUGGESTIONS** (#21316) — trois personnes que
 * `fixtures-friends.ts` ne connaît pas (aucune relation, et la recherche de
 * recette ne les rend pas : les gestes de la recherche et ceux des suggestions
 * ne se marchent pas dessus), une raison de chaque poids. Aucun nom ne contient
 * « am », la recherche que `check-list-actions.mjs` tape. `dismissed` mémorise,
 * le temps du processus, ce que la passerelle simulée a écarté.
 */
const FIXTURE_DAY = '2026-12-02';
const NO_DECOR: FriendSuggestion['profileDecor'] = { avatarRing: null, banner: null, bannerFrame: null };

/** Une « photo » de recette sans réseau : un dégradé SVG en adresse `data:`. */
const picture = (from: string, to: string, shape: string): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="320" height="120" fill="url(#g)"/>${shape}</svg>`,
  )}`;

/**
 * Chaque état de la carte (#21354) : Selma porte un accent servi, un pays, trois
 * langues, un contour et une bannière de décor ; Tiago une photo, une bannière
 * photo et un pays ; Nora rien de plus que ses langues — l'accent calculé, le
 * dégradé, aucun drapeau.
 */
const CORPUS: readonly FriendSuggestion[] = [
  {
    id: 'u-selma',
    username: 'selma.okoye',
    displayName: 'Selma Okoye',
    avatarUrl: null,
    reasons: [
      { kind: 'shared-language', languages: ['fr'] },
      { kind: 'mutual-friends', count: 3 },
    ],
    languages: ['fr', 'pt', 'wo'],
    countryCode: 'SN',
    bannerUrl: null,
    accentColor: '#E91E63',
    profileDecor: {
      avatarRing: { pack: 'contours-essentiels', item: 'aurore', origin: 'builtin', contract: null },
      banner: { pack: 'bannieres-essentielles', item: 'aurore', origin: 'builtin', contract: null },
      bannerFrame: null,
    },
    suggestedOn: FIXTURE_DAY,
  },
  {
    id: 'u-tiago',
    username: 'tiago.reis',
    displayName: 'Tiago Reis',
    avatarUrl: picture('#0EA5E9', '#22C55E', '<circle cx="160" cy="52" r="26" fill="#fff" opacity=".85"/><rect x="104" y="84" width="112" height="60" rx="30" fill="#fff" opacity=".85"/>'),
    reasons: [{ kind: 'shared-community', count: 1, communityName: 'Dakar Tech' }],
    languages: ['pt', 'en'],
    countryCode: 'BR',
    bannerUrl: picture('#0B3D91', '#F97316', '<circle cx="250" cy="34" r="22" fill="#FDE047"/><path d="M0 120 L80 52 L140 96 L200 40 L320 120 Z" fill="#0F172A" opacity=".55"/>'),
    accentColor: null,
    profileDecor: NO_DECOR,
    suggestedOn: FIXTURE_DAY,
  },
  {
    id: 'u-nora',
    username: 'nora.haddad',
    displayName: 'Nora Haddad',
    avatarUrl: null,
    reasons: [{ kind: 'in-a-friends-contacts', count: 2 }],
    languages: ['ar', 'fr'],
    countryCode: null,
    bannerUrl: null,
    accentColor: null,
    profileDecor: NO_DECOR,
    suggestedOn: '2026-12-01',
  },
];

let dismissed: ReadonlySet<string> = new Set();

export function resetFixtureFriendSuggestionsForTests(): void {
  dismissed = new Set();
}

export function fixtureFriendSuggestions(): FriendSuggestionsResponse {
  return {
    day: FIXTURE_DAY,
    dailyLimit: 10,
    refreshesAt: '2026-12-03T00:00:00.000Z',
    suggestions: CORPUS.filter((suggestion) => !dismissed.has(suggestion.id)),
  };
}

export function fixtureDismissFriendSuggestion(userId: string): ApiResult<null> {
  dismissed = new Set([...dismissed, userId]);
  return { ok: true, data: null };
}

/** Les personnes proposées ont une fiche : toucher une suggestion l'ouvre. */
export const FIXTURE_SUGGESTED_PEOPLE = CORPUS.map(({ id, username, displayName, avatarUrl }) => ({ id, username, displayName, avatar: avatarUrl }));
