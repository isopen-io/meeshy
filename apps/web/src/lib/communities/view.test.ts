import { describe, expect, test } from 'bun:test';
import type { InfiniteData } from '@tanstack/react-query';

import type { CommunityPage, CommunitySummary } from '@/lib/api/communities';

import { cachedSearchPlaceholder, canPublishIn, canReportCommunity, communityAccent, compactCount, conversationTitleOf, findCachedCommunity, membershipActionOf } from './view';

/**
 * LES RÈGLES PURES DES ÉCRANS DE COMMUNAUTÉ (#6364) — ce que les cartes, le
 * détail et la recherche affichent, testé sans DOM.
 */

const summary = (overrides: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id: 'm1',
  identifier: 'mshy_polyglottes',
  name: 'Les polyglottes',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: null,
  memberCount: 0,
  conversationCount: 0,
  ...overrides,
});

describe('compactCount — miroir `CompactCountLabel`', () => {
  test('sous mille, le nombre tel quel ; au-delà, l’abrégé de la LANGUE', () => {
    expect(compactCount(999, 'fr')).toBe('999');
    expect(compactCount(1284, 'en')).toBe('1.3K');
    expect(compactCount(1284, 'fr').replace(/\s/gu, ' ')).toBe('1,3 k');
  });
});

describe('communityAccent — miroir `DynamicColorGenerator.colorForName`', () => {
  test('le même nom rend la même couleur, deux noms peuvent diverger', () => {
    expect(communityAccent('Club de lecture')).toBe(communityAccent('Club de lecture'));
    expect(communityAccent('Club de lecture')).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
});

describe('conversationTitleOf', () => {
  test('le titre, puis l’identifiant ; jamais un champ vide', () => {
    expect(conversationTitleOf({ title: 'Général', identifier: 'general' }, 'Sans titre')).toBe('Général');
    expect(conversationTitleOf({ title: null, identifier: 'general' }, 'Sans titre')).toBe('general');
    expect(conversationTitleOf({ title: null, identifier: null }, 'Sans titre')).toBe('Sans titre');
  });
});

describe('cachedSearchPlaceholder — la recherche se peint depuis le cache', () => {
  const cached: InfiniteData<CommunityPage, number> = {
    pages: [{ communities: [summary(), summary({ id: 'm2', name: 'Club de lecture', identifier: 'mshy_club' })], nextOffset: null }],
    pageParams: [0],
  };

  test('sous deux caractères, aucun filtre à peindre', () => {
    expect(cachedSearchPlaceholder(cached, 'p')).toBeUndefined();
  });

  test('par nom ou identifiant, insensible à la casse — comme la passerelle', () => {
    expect(cachedSearchPlaceholder(cached, 'CLUB')?.pages[0]?.communities.map((c) => c.id)).toEqual(['m2']);
    expect(cachedSearchPlaceholder(cached, 'polyg')?.pages[0]?.communities.map((c) => c.id)).toEqual(['m1']);
  });

  test('sans liste en cache, rien', () => {
    expect(cachedSearchPlaceholder(undefined, 'club')).toBeUndefined();
  });
});

describe('findCachedCommunity — le détail se peint depuis la liste', () => {
  const page = (communities: readonly CommunitySummary[]): InfiniteData<CommunityPage, number> => ({ pages: [{ communities, nextOffset: null }], pageParams: [0] });

  test('par id ou par identifiant, dans n’importe quelle liste en cache', () => {
    const lists = [undefined, page([summary({ id: 'm1' })]), page([summary({ id: 'm2', identifier: 'mshy_club' })])];
    expect(findCachedCommunity(lists, 'm1')?.id).toBe('m1');
    expect(findCachedCommunity(lists, 'mshy_club')?.id).toBe('m2');
  });

  test('absente de tout cache : `undefined`, ce qu’`initialData` lit comme « rien »', () => {
    expect(findCachedCommunity([page([summary()])], 'inconnue')).toBeUndefined();
  });
});

describe('membershipActionOf — miroir `CommunityDetailView.actionsSection` (#6378)', () => {
  test('un non-membre d’une communauté publique la REJOINT', () => {
    expect(membershipActionOf(summary({ viewerRole: null, createdBy: 'u-owner' }), 'u-me')).toBe('join');
  });

  test('un membre, un modérateur ou un admin non créateur la QUITTE', () => {
    expect(membershipActionOf(summary({ viewerRole: 'member', createdBy: 'u-owner' }), 'u-me')).toBe('leave');
    expect(membershipActionOf(summary({ viewerRole: 'moderator', createdBy: 'u-owner' }), 'u-me')).toBe('leave');
    expect(membershipActionOf(summary({ viewerRole: 'admin', createdBy: 'u-owner' }), 'u-me')).toBe('leave');
  });

  test('le créateur ne quitte pas sa communauté : rien', () => {
    expect(membershipActionOf(summary({ viewerRole: 'admin', createdBy: 'u-me' }), 'u-me')).toBe('none');
  });

  test('une communauté privée ne se rejoint pas sans invitation : rien', () => {
    expect(membershipActionOf(summary({ viewerRole: null, isPrivate: true, createdBy: 'u-owner' }), 'u-me')).toBe('none');
  });

  test('un rôle encore INCONNU (carte de liste, serveur ancien) n’offre rien plutôt qu’un geste faux', () => {
    expect(membershipActionOf(summary({ createdBy: 'u-owner' }), 'u-me')).toBe('none');
  });

  test('sans lecteur identifié, rien', () => {
    expect(membershipActionOf(summary({ viewerRole: null, createdBy: 'u-owner' }), null)).toBe('none');
  });
  test('une communauté qui valide chaque entrée se DEMANDE (#19868)', () => {
    expect(membershipActionOf(summary({ viewerRole: null, createdBy: 'u-owner', requiresJoinApproval: true }), 'u-me')).toBe('request');
  });

  test('une demande déjà en attente se lit « Demande envoyée », jamais un second envoi (#19868)', () => {
    expect(
      membershipActionOf(summary({ viewerRole: null, createdBy: 'u-owner', requiresJoinApproval: true, viewerJoinRequest: 'pending' }), 'u-me'),
    ).toBe('requested');
  });

  test('un refus récent se lit « Demande refusée » jusqu’à sa date, puis la demande redevient possible (#19879)', () => {
    const refused = summary({ viewerRole: null, createdBy: 'u-owner', requiresJoinApproval: true, viewerJoinRequest: null, viewerJoinRetryAt: '2026-11-26T10:00:00.000Z' });
    expect(membershipActionOf(refused, 'u-me', new Date('2026-11-20T10:00:00.000Z'))).toBe('declined');
    expect(membershipActionOf(refused, 'u-me', new Date('2026-11-26T10:00:00.000Z'))).toBe('request');
  });

  test('une demande en attente l’emporte sur un vieux refus (#19879)', () => {
    const both = summary({ viewerRole: null, createdBy: 'u-owner', requiresJoinApproval: true, viewerJoinRequest: 'pending', viewerJoinRetryAt: '2026-11-26T10:00:00.000Z' });
    expect(membershipActionOf(both, 'u-me', new Date('2026-11-20T10:00:00.000Z'))).toBe('requested');
  });

  test('un membre d’une communauté qui valide chaque entrée la QUITTE (#19868)', () => {
    expect(membershipActionOf(summary({ viewerRole: 'member', createdBy: 'u-owner', requiresJoinApproval: true }), 'u-me')).toBe('leave');
  });
});

describe('canPublishIn — qui publie dans une communauté (#21454, `mayPublishInCommunity`)', () => {
  test('un membre, un modérateur, un administrateur publient', () => {
    expect(canPublishIn(summary({ viewerRole: 'member' }), 'u1')).toBe(true);
    expect(canPublishIn(summary({ viewerRole: 'moderator', isPrivate: true }), 'u1')).toBe(true);
    expect(canPublishIn(summary({ viewerRole: 'admin' }), 'u1')).toBe(true);
  });

  test('le créateur publie, même si son rôle n’est pas servi', () => {
    expect(canPublishIn(summary({ createdBy: 'u1' }), 'u1')).toBe(true);
  });

  test('un non-membre, un visiteur sans compte, ou un rôle inconnu ne publient pas (fail-closed)', () => {
    expect(canPublishIn(summary({ viewerRole: null }), 'u1')).toBe(false);
    expect(canPublishIn(summary({ viewerRole: 'member' }), null)).toBe(false);
    expect(canPublishIn(summary(), 'u1')).toBe(false);
  });
});

describe('canReportCommunity — qui signale une communauté (#21975, la règle de #21973)', () => {
  test('un membre, un non-membre d’une publique, un modérateur signalent', () => {
    expect(canReportCommunity(summary({ viewerRole: 'member', createdBy: 'u-owner' }), 'u1')).toBe(true);
    expect(canReportCommunity(summary({ viewerRole: null, createdBy: 'u-owner' }), 'u1')).toBe(true);
    expect(canReportCommunity(summary({ viewerRole: 'moderator', isPrivate: true, createdBy: 'u-owner' }), 'u1')).toBe(true);
  });

  test('le créateur ne signale pas sa propre communauté', () => {
    expect(canReportCommunity(summary({ viewerRole: 'admin', createdBy: 'u1' }), 'u1')).toBe(false);
  });

  test('sans compte, rien ne s’offre', () => {
    expect(canReportCommunity(summary({ createdBy: 'u-owner' }), null)).toBe(false);
  });
});
