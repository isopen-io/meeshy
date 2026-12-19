import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FriendSuggestion, FriendSuggestionReason } from '@meeshy/shared/types/friend-suggestions';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import type { FriendRequestRecord } from '@/lib/api/friend-requests';
import { suggestionReasonLabel } from '@/lib/discover/suggestion-reason';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ConnectionHandlers } from '@/routes/discover-parts';

import { FriendSuggestionsStrip, type SuggestionRow } from './friend-suggestions-strip';

/**
 * LA BANDE DES SUGGESTIONS, DESSINÉE (#21316) — ce que chaque carte offre et
 * annonce, la raison qu'elle dit, et la bande qui ne se peint pas à vide.
 */
beforeAll(async () => {
  await Promise.all(INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
});

const INTERFACE_LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];

const noop = () => undefined;
const handlers: ConnectionHandlers = { onAdd: noop, onCancel: noop, onAccept: noop, onReject: noop };

const BARE = { languages: [], countryCode: null, bannerUrl: null, accentColor: null, profileDecor: { avatarRing: null, banner: null, bannerFrame: null } } satisfies Partial<FriendSuggestion>;

const lea: FriendSuggestion = {
  ...BARE,
  id: 'u-lea',
  username: 'lea.martin',
  displayName: 'Léa Martin',
  avatarUrl: null,
  reasons: [
    { kind: 'shared-language', languages: ['fr'] },
    { kind: 'mutual-friends', count: 3 },
  ],
};
const nora: FriendSuggestion = { ...BARE, id: 'u-nora', username: 'nora', displayName: 'Nora Haddad', avatarUrl: null, reasons: [{ kind: 'in-a-friends-contacts', count: 2 }] };

const pending: FriendRequestRecord = {
  id: 'optimiste:u-lea',
  senderId: 'u-me',
  receiverId: 'u-lea',
  status: 'pending',
  message: null,
  createdAt: '2026-12-02T10:00:00.000Z',
  sender: null,
  receiver: null,
};

const strip = (rows: readonly SuggestionRow[]) => renderToStaticMarkup(<FriendSuggestionsStrip language="fr" rows={rows} handlers={handlers} onDismiss={noop} />);

describe('la bande', () => {
  test('rien à proposer : rien ne se peint', () => {
    expect(strip([])).toBe('');
  });

  test('une région nommée, une liste qui défile nativement sur son axe, aimantée, et « Voir tout » en dernier vers la vue Amis', () => {
    const html = strip([{ suggestion: lea, relationship: { kind: 'none' } }, { suggestion: nora, relationship: { kind: 'none' } }]);
    expect(html).toMatch(/<section[^>]*aria-label="Suggestions"/);
    expect(html).toMatch(/<ul[^>]*overflow-x-auto[^>]*scroll-snap-type:x proximity/);
    expect(html).toContain('overscroll-behavior-x:contain');
    expect([...html.matchAll(/data-suggestion="([\w-]+)"/g)].map((m) => m[1])).toEqual(['u-lea', 'u-nora']);
    expect((html.match(/scroll-snap-align:start/g) ?? []).length).toBe(3);
    const seeAll = html.match(/<a [^>]*data-suggestions-see-all[^>]*>/)?.[0] ?? '';
    expect(seeAll).toContain('href="/discover"');
    expect(html.indexOf('data-suggestions-see-all')).toBeGreaterThan(html.lastIndexOf('data-suggestion="'));
    expect(html).toContain('Voir tout');
  });

  test('une carte : la personne ouvre son profil, dit sa raison la PLUS FORTE, et aucune présence', () => {
    const html = strip([{ suggestion: lea, relationship: { kind: 'none' } }]);
    const profile = html.match(/<a [^>]*data-suggestion-profile[^>]*>/)?.[0] ?? '';
    expect(profile).toContain('href="/u/lea.martin"');
    expect(html).toContain('Léa Martin');
    expect(html).toContain('data-suggestion-reason="mutual-friends"');
    expect(html).toContain('3 amis en commun');
    expect(html).not.toContain('Parle');
    expect(html).not.toContain('data-presence');
  });

  test('« Ajouter » nomme la personne ; une fois la demande dans le panier, la carte dit « En attente » et son geste annule', () => {
    const before = strip([{ suggestion: lea, relationship: { kind: 'none' } }]);
    expect(before).toContain('aria-label="Ajouter Léa Martin"');
    const after = strip([{ suggestion: lea, relationship: { kind: 'pendingSent', request: pending } }]);
    expect(after).toContain('En attente');
    expect(after).not.toContain('aria-label="Ajouter Léa Martin"');
    expect(after).toContain('aria-label="Annuler la demande envoyée à Léa Martin"');
  });

  test('écarter est un bouton nommé, cible 44', () => {
    const html = strip([{ suggestion: lea, relationship: { kind: 'none' } }]);
    const dismiss = html.match(/<button [^>]*data-suggestion-dismiss[^>]*>/)?.[0] ?? '';
    expect(dismiss).toContain('aria-label="Ne plus suggérer Léa Martin"');
    expect(dismiss).toContain('size-11');
  });

  test('la carte est en verre, teintée par l’accent SERVI ; sans accent servi, par celui que le profil calcule', () => {
    const served = strip([{ suggestion: { ...lea, accentColor: '#E91E63' }, relationship: { kind: 'none' } }]);
    const card = served.match(/<li [^>]*data-suggestion="u-lea"[^>]*>/)?.[0] ?? '';
    expect(card).toContain('friend-glass');
    expect(card).toContain('--friend-accent:#E91E63');
    expect(served).toMatch(/<span [^>]*class="glass-tone glass glass-card friend-glass__pane"/);
    expect(served).toMatch(/<span [^>]*data-glass-tone="theme"[^>]*data-glass-tint="card"/);
    const computed = strip([{ suggestion: lea, relationship: { kind: 'none' } }]);
    expect(computed).toContain(`--friend-accent:${authorAccentColor('u-lea', 'Léa Martin')}`);
  });

  test('l’en-tête : la bannière servie en photo, sinon le décor équipé, sinon le dégradé de l’accent', () => {
    const photo = strip([{ suggestion: { ...lea, bannerUrl: 'https://cdn.meeshy.me/b.jpg' }, relationship: { kind: 'none' } }]);
    expect(photo).toMatch(/data-friend-banner="photo"[^>]*><img [^>]*src="https:\/\/cdn\.meeshy\.me\/b\.jpg"[^>]*alt=""/);
    const decor = strip([
      { suggestion: { ...lea, profileDecor: { ...BARE.profileDecor, banner: { pack: 'bannieres-essentielles', item: 'aurore', origin: 'builtin', contract: null } } }, relationship: { kind: 'none' } },
    ]);
    expect(decor).toContain('data-friend-banner="design"');
    expect(decor).toContain('data-banner-design="aurore"');
    const plain = strip([{ suggestion: lea, relationship: { kind: 'none' } }]);
    expect(plain).toContain('data-friend-banner="plain"');
    expect(plain).not.toContain('<img');
  });

  test('la photo de la personne, dans son contour équipé quand elle en porte un', () => {
    const bare = strip([{ suggestion: { ...lea, avatarUrl: 'https://cdn.meeshy.me/a.jpg' }, relationship: { kind: 'none' } }]);
    expect(bare).toContain('src="https://cdn.meeshy.me/a.jpg"');
    expect(bare).not.toContain('data-avatar-ring');
    const ringed = strip([
      { suggestion: { ...lea, profileDecor: { ...BARE.profileDecor, avatarRing: { pack: 'contours-essentiels', item: 'aurore', origin: 'builtin', contract: null } } }, relationship: { kind: 'none' } },
    ]);
    expect(ringed).toContain('data-avatar-ring="aurore"');
  });

  test('le pays servi montre son drapeau, nommé dans la langue de l’interface ; non servi, aucun drapeau', () => {
    const abroad = strip([{ suggestion: { ...lea, countryCode: 'SN' }, relationship: { kind: 'none' } }]);
    expect(abroad).toMatch(/<span role="img" data-person-country="SN" aria-label="Sénégal"[^>]*>🇸🇳<\/span>/);
    expect(renderToStaticMarkup(<FriendSuggestionsStrip language="en" rows={[{ suggestion: { ...lea, countryCode: 'SN' }, relationship: { kind: 'none' } }]} handlers={handlers} onDismiss={noop} />)).toContain('aria-label="Senegal"');
    expect(strip([{ suggestion: lea, relationship: { kind: 'none' } }])).not.toContain('data-person-country');
  });

  test('les langues : deux puces au plus, chacune nommée, et « +n » qui nomme le reste', () => {
    const html = strip([{ suggestion: { ...lea, languages: ['fr', 'pt', 'wo', 'en'] }, relationship: { kind: 'none' } }]);
    expect([...html.matchAll(/data-person-language="(\w+)"/g)].map((m) => m[1])).toEqual(['fr', 'pt']);
    expect(html).toMatch(/aria-hidden="true">FR<\/span><span class="sr-only">français<\/span>/);
    expect(html).toMatch(/aria-hidden="true">PT<\/span><span class="sr-only">portugais<\/span>/);
    expect(html).toMatch(/data-person-languages-more="2".*aria-hidden="true">\+2<\/span><span class="sr-only">wolof et anglais<\/span>/);
    expect(strip([{ suggestion: lea, relationship: { kind: 'none' } }])).not.toContain('data-person-marks');
  });

  test('une personne sans raison lisible reste proposée, sans ligne de raison', () => {
    const html = strip([{ suggestion: { ...lea, reasons: [] }, relationship: { kind: 'none' } }]);
    expect(html).toContain('Léa Martin');
    expect(html).not.toContain('data-suggestion-reason');
  });
});

describe('la raison, dite dans les sept langues', () => {
  const REASONS: readonly FriendSuggestionReason[] = [
    { kind: 'in-your-contacts' },
    { kind: 'has-you-in-contacts' },
    { kind: 'mutual-friends', count: 1 },
    { kind: 'mutual-friends', count: 4 },
    { kind: 'in-a-friends-contacts', count: 1 },
    { kind: 'in-a-friends-contacts', count: 3 },
    { kind: 'shared-community', count: 1, communityName: 'Dakar Tech' },
    { kind: 'shared-community', count: 1, communityName: null },
    { kind: 'shared-community', count: 2, communityName: 'Dakar Tech' },
    { kind: 'shared-language', languages: ['es'] },
  ];

  test('en français, chaque raison a sa phrase, accordée', () => {
    expect(REASONS.map((reason) => suggestionReasonLabel('fr', reason))).toEqual([
      'Dans tes contacts',
      'T’a dans ses contacts',
      '1 ami en commun',
      '4 amis en commun',
      'Dans les contacts d’un ami',
      'Dans les contacts de 3 amis',
      'Aussi dans Dakar Tech',
      '1 communauté en commun',
      '2 communautés en commun',
      'Parle espagnol',
    ]);
  });

  test('dans chacune des sept langues, aucune raison ne rend un texte vide ni un paramètre non résolu', () => {
    INTERFACE_LANGUAGES.forEach((language) => {
      REASONS.forEach((reason) => {
        const label = suggestionReasonLabel(language, reason);
        expect({ language, kind: reason.kind, empty: label.trim() === '', raw: /[{}]/.test(label) }).toEqual({ language, kind: reason.kind, empty: false, raw: false });
      });
    });
    expect(suggestionReasonLabel('en', { kind: 'in-a-friends-contacts', count: 3 })).toBe('In the contacts of 3 friends');
    expect(suggestionReasonLabel('fr', { kind: 'close-circle-chain' })).toBe('Proche de tes proches');
    expect(suggestionReasonLabel('en', { kind: 'shared-language', languages: ['fr'] })).toBe('Speaks French');
  });
});
