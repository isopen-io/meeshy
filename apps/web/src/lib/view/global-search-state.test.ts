import { describe, expect, test } from 'bun:test';

import type { CommunitySummary } from '@/lib/api/communities';

import { communitySearchResults, searchStateOf } from './global-search-state';

/**
 * #14619 / #14620 — L'ÉTAT D'UNE RECHERCHE : sous deux caractères rien ne part
 * (repos), une première page attendue est un chargement, un échec se dit
 * « hors ligne » quand le réseau manque, et jamais de chargement plein écran
 * quand des résultats sont déjà là.
 */
describe('searchStateOf', () => {
  test('requête trop courte ⇒ repos, quel que soit le reste', () => {
    expect(searchStateOf({ query: null, isPending: true, isError: true, online: true })).toBe('idle');
  });

  test('première page attendue ⇒ chargement ; servie ⇒ prête', () => {
    expect(searchStateOf({ query: 'plage', isPending: true, isError: false, online: true })).toBe('loading');
    expect(searchStateOf({ query: 'plage', isPending: false, isError: false, online: true })).toBe('ready');
  });

  test('un échec se dit hors ligne sans réseau, échec sinon', () => {
    expect(searchStateOf({ query: 'plage', isPending: false, isError: true, online: false })).toBe('offline');
    expect(searchStateOf({ query: 'plage', isPending: false, isError: true, online: true })).toBe('error');
  });
});

const community = (id: string, over: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id,
  identifier: `mshy_${id}`,
  name: id,
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: null,
  memberCount: 3,
  conversationCount: 1,
  ...over,
});

/**
 * #25788 — L'ONGLET « COMMUNAUTÉS », miroir de `GlobalSearchViewModel.searchCommunities`
 * (iOS, #24500) : les MIENNES d'abord, filtrées sur place par nom et identifiant
 * sans casse ni accents, puis les publiques servies, sans doublon. Une communauté
 * privée ne se nomme que si j'en suis membre.
 */
describe('communitySearchResults', () => {
  test('les miennes d’abord, filtrées par nom ou identifiant sans casse ni accents', () => {
    const mine = [
      community('c-ete', { name: 'Été en Bretagne' }),
      community('c-velo', { name: 'Vélo', identifier: 'ete_velo' }),
      community('c-jazz', { name: 'Jazz' }),
    ];
    const rows = communitySearchResults({ query: 'ETE', mine, served: [] });
    expect(rows.map((row) => row.id)).toEqual(['c-ete', 'c-velo']);
    expect(rows.every((row) => row.isMember)).toBe(true);
  });

  test('ma communauté privée reste : j’en suis membre', () => {
    const rows = communitySearchResults({ query: 'club', mine: [community('c-club', { name: 'Club', isPrivate: true })], served: [] });
    expect(rows.map((row) => [row.id, row.isPrivate, row.isMember])).toEqual([['c-club', true, true]]);
  });

  test('les publiques servies suivent, sans doublon d’une des miennes', () => {
    const mine = [community('c-plage', { name: 'Plage' })];
    const served = [community('c-plage', { name: 'Plage' }), community('c-pub', { name: 'Plage publique' })];
    const rows = communitySearchResults({ query: 'plage', mine, served });
    expect(rows.map((row) => [row.id, row.isMember])).toEqual([
      ['c-plage', true],
      ['c-pub', false],
    ]);
  });

  test('rien ne part à côté : une privée servie dont je ne suis pas membre est écartée', () => {
    const rows = communitySearchResults({ query: 'plage', mine: [], served: [community('c-priv', { name: 'Plage', isPrivate: true }), community('c-pub', { name: 'Plage' })] });
    expect(rows.map((row) => row.id)).toEqual(['c-pub']);
  });

  test('une requête au repos ne rend rien', () => {
    expect(communitySearchResults({ query: null, mine: [community('c-plage', { name: 'Plage' })], served: [] })).toEqual([]);
  });
});
