import { describe, expect, test } from 'bun:test';

import {
  FLOATING_BUTTON,
  FLOATING_CORRIDOR_BOTTOM,
  FLOATING_CORRIDOR_BOTTOM_PLAIN,
  FLOATING_TOP,
  FLOATING_TOP_PLAIN,
  floatingCorridorFor,
} from './floating-corridor';
import { FEED_DEFAULT, MENU_DEFAULT } from './floating-pose';
import { FEED_HEADER_HEIGHT, FEED_TOP_RESERVE } from '@/routes/feed';
import { LINKS_HEADER_HEIGHT, LINKS_HUB_TOP_RESERVE } from '@/routes/links-parts';
import { PROFILE_HEADER_HEIGHT, PROFILE_TOP_RESERVE } from '@/routes/profile-sections';
import { CALLS_HEADER_HEIGHT, CALLS_RAIL_HEIGHT, CALLS_TOP_RESERVE } from '@/routes/calls-parts';
import { COMMUNITIES_HEADER_HEIGHT, COMMUNITIES_SEARCH_HEIGHT, COMMUNITIES_TOP_RESERVE } from '@/routes/communities-parts';
import { DISCOVER_HEADER_HEIGHT, DISCOVER_TOP_RESERVE } from '@/routes/discover-parts';
import { NOTIFICATIONS_HEADER_HEIGHT, NOTIFICATIONS_RAIL_HEIGHT, NOTIFICATIONS_TOP_RESERVE } from '@/routes/notifications';

/**
 * LE COULOIR SANS STORIES (#26862) — `/me` et `/links` n'ont ni plateau de
 * stories ni chrome sous l'en-tête : le vide entre le bas de l'en-tête (64 px)
 * et le haut des disques (126 px) ne sert rien chez eux. Les disques y
 * descendent juste sous l'en-tête, comme `LinksHubView.swift:32` (8 pt), et le
 * premier contenu commence sous leur bas — jamais dessous.
 *
 * Le sélecteur `floatingCorridorFor` est l'unique décision : un ensemble
 * fermé `{profile, links}`. Toute autre route garde le couloir stories,
 * inchangé.
 */

describe('le couloir sans stories (#26862)', () => {
  test('le haut plain vaut 72 px : l’en-tête de 64 px plus la marge de 8 px', () => {
    expect(FLOATING_TOP_PLAIN).toBe(72);
    expect(FLOATING_TOP_PLAIN).toBe(64 + 8);
  });

  test('le bas plain vaut 124 px : le haut plus le disque de 52 px', () => {
    expect(FLOATING_CORRIDOR_BOTTOM_PLAIN).toBe(124);
    expect(FLOATING_CORRIDOR_BOTTOM_PLAIN).toBe(FLOATING_TOP_PLAIN + FLOATING_BUTTON);
    expect(FLOATING_CORRIDOR_BOTTOM_PLAIN - FLOATING_TOP_PLAIN).toBe(FLOATING_BUTTON);
  });

  test('le couloir plain remonte de 54 px par rapport au couloir stories', () => {
    expect(FLOATING_TOP - FLOATING_TOP_PLAIN).toBe(54);
    expect(FLOATING_CORRIDOR_BOTTOM - FLOATING_CORRIDOR_BOTTOM_PLAIN).toBe(54);
  });

  test('profile et links prennent le couloir plain : haut 72, bas 124', () => {
    expect(floatingCorridorFor('profile')).toEqual({ top: 72, bottom: 124 });
    expect(floatingCorridorFor('links')).toEqual({ top: 72, bottom: 124 });
  });

  test('les écrans à plateau de stories ou à chrome sous l’en-tête gardent 126/178', () => {
    for (const routeKey of ['feed', 'list', 'discover', 'calls', 'notifications', 'communities']) {
      expect(floatingCorridorFor(routeKey)).toEqual({ top: 126, bottom: 178 });
    }
  });

  test('l’ensemble plain est fermé : settings et toute route inconnue restent au couloir stories', () => {
    expect(floatingCorridorFor('settings')).toEqual({ top: 126, bottom: 178 });
    expect(floatingCorridorFor('settings:volet')).toEqual({ top: 126, bottom: 178 });
    expect(floatingCorridorFor('')).toEqual({ top: 126, bottom: 178 });
    expect(floatingCorridorFor('inconnue')).toEqual({ top: 126, bottom: 178 });
  });

  test('sur chaque route, le bas vaut le haut plus le disque — aucun couloir ne s’étire', () => {
    for (const routeKey of ['profile', 'links', 'feed', 'list', 'discover', 'calls', 'notifications', 'communities', 'settings']) {
      const corridor = floatingCorridorFor(routeKey);
      expect(corridor.bottom - corridor.top).toBe(FLOATING_BUTTON);
      expect(corridor.bottom).toBe(corridor.top + FLOATING_BUTTON);
    }
  });
});

describe('les réserves des écrans plain (#26862)', () => {
  test('le profil réserve 60 px : le premier contenu commence à 124 px, sous le bas des disques', () => {
    expect(PROFILE_HEADER_HEIGHT).toBe(64);
    expect(PROFILE_TOP_RESERVE).toBe(60);
    expect(PROFILE_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM_PLAIN - PROFILE_HEADER_HEIGHT);
    expect(PROFILE_HEADER_HEIGHT + PROFILE_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM_PLAIN);
    expect(PROFILE_HEADER_HEIGHT + PROFILE_TOP_RESERVE).toBeLessThan(FLOATING_CORRIDOR_BOTTOM);
  });

  test('« Mes liens » réserve 60 px : le premier billet commence à 124 px, sous le bas des disques', () => {
    expect(LINKS_HEADER_HEIGHT).toBe(64);
    expect(LINKS_HUB_TOP_RESERVE).toBe(60);
    expect(LINKS_HUB_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM_PLAIN - LINKS_HEADER_HEIGHT);
    expect(LINKS_HEADER_HEIGHT + LINKS_HUB_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM_PLAIN);
    expect(LINKS_HEADER_HEIGHT + LINKS_HUB_TOP_RESERVE).toBeLessThan(FLOATING_CORRIDOR_BOTTOM);
  });

  test('aucun contenu plain ne commence dans le couloir : l’en-tête plus la réserve atteint le bas, jamais moins', () => {
    expect(PROFILE_HEADER_HEIGHT + PROFILE_TOP_RESERVE).toBeGreaterThanOrEqual(FLOATING_CORRIDOR_BOTTOM_PLAIN);
    expect(LINKS_HEADER_HEIGHT + LINKS_HUB_TOP_RESERVE).toBeGreaterThanOrEqual(FLOATING_CORRIDOR_BOTTOM_PLAIN);
  });
});

describe('non-régression des autres couloirs (#26862)', () => {
  test('le couloir stories reste 126 → 178, inchangé', () => {
    expect(FLOATING_TOP).toBe(126);
    expect(FLOATING_CORRIDOR_BOTTOM).toBe(178);
    expect(FLOATING_CORRIDOR_BOTTOM).toBe(FLOATING_TOP + FLOATING_BUTTON);
  });

  test('le Flux et Découvrir gardent leur réserve de 114 px', () => {
    expect(FEED_HEADER_HEIGHT).toBe(64);
    expect(FEED_TOP_RESERVE).toBe(114);
    expect(FEED_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM - FEED_HEADER_HEIGHT);
    expect(DISCOVER_HEADER_HEIGHT).toBe(64);
    expect(DISCOVER_TOP_RESERVE).toBe(114);
    expect(DISCOVER_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM - DISCOVER_HEADER_HEIGHT);
  });

  test('Appels et Notifications gardent leur réserve sous le rail de 52 px', () => {
    expect(CALLS_HEADER_HEIGHT).toBe(64);
    expect(CALLS_RAIL_HEIGHT).toBe(52);
    expect(CALLS_TOP_RESERVE).toBe(62);
    expect(CALLS_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM - CALLS_HEADER_HEIGHT - CALLS_RAIL_HEIGHT);
    expect(NOTIFICATIONS_HEADER_HEIGHT).toBe(64);
    expect(NOTIFICATIONS_RAIL_HEIGHT).toBe(52);
    expect(NOTIFICATIONS_TOP_RESERVE).toBe(62);
    expect(NOTIFICATIONS_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM - NOTIFICATIONS_HEADER_HEIGHT - NOTIFICATIONS_RAIL_HEIGHT);
  });

  test('Communautés garde sa réserve sous la recherche de 56 px', () => {
    expect(COMMUNITIES_HEADER_HEIGHT).toBe(64);
    expect(COMMUNITIES_SEARCH_HEIGHT).toBe(56);
    expect(COMMUNITIES_TOP_RESERVE).toBe(58);
    expect(COMMUNITIES_TOP_RESERVE).toBe(FLOATING_CORRIDOR_BOTTOM - COMMUNITIES_HEADER_HEIGHT - COMMUNITIES_SEARCH_HEIGHT);
  });

  test('les positions de disques sauvegardées restent des fractions, pas des pixels', () => {
    expect(FEED_DEFAULT).toEqual({ x: 0, y: 0 });
    expect(MENU_DEFAULT).toEqual({ x: 1, y: 0 });
  });
});
