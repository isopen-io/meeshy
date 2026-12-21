import { describe, expect, test } from 'bun:test';

import type { PillAnnouncement } from './sync-pill-announcements';
import {
  announcementCategory,
  isSilenceable,
  parseSyncPillPreferences,
  showsCategory,
  showsTyping,
  SYNC_PILL_DEFAULTS,
  typingDestinationOf,
  visibleAnnouncements,
} from './sync-pill-filter';

const annonce = (over: Partial<PillAnnouncement> & Pick<PillAnnouncement, 'key' | 'icon'>): PillAnnouncement => ({
  id: over.key,
  text: over.key,
  tone: 'warn',
  at: 0,
  ...over,
});

describe('les familles de la pastille (#25339, miroir de SyncPillCategory iOS)', () => {
  test('un envoi échoué et une alerte ne se règlent jamais muets', () => {
    expect(isSilenceable('outboxFailure')).toBe(false);
    expect(isSilenceable('safety')).toBe(false);
    expect(['typing', 'connection', 'outbox', 'closeOnes', 'game'].every((c) => isSilenceable(c as never))).toBe(true);
  });

  test('chute, malaise, SOS et inactivité sont des alertes ; le reste d’un proche est une annonce', () => {
    expect(announcementCategory(annonce({ key: 'f', icon: { kind: 'fall', responded: false } }))).toBe('safety');
    expect(announcementCategory(annonce({ key: 'u', icon: { kind: 'unwell' } }))).toBe('safety');
    expect(announcementCategory(annonce({ key: 's', icon: { kind: 'sos', ended: false } }))).toBe('safety');
    expect(announcementCategory(annonce({ key: 'i', icon: { kind: 'inactivity', responded: false } }))).toBe('safety');
    expect(announcementCategory(annonce({ key: 'b', icon: { kind: 'battery', level: 10, charging: false } }))).toBe('closeOnes');
    expect(announcementCategory(annonce({ key: 'p', icon: { kind: 'phone', reachable: false } }))).toBe('closeOnes');
  });

  test('l’acte du Jeu est sa propre famille', () => {
    expect(announcementCategory(annonce({ key: 'game.actAdvance', icon: { kind: 'game' } }))).toBe('game');
  });
});

describe('la destination de la frappe', () => {
  test('une conversation à deux est l’Inbox', () => {
    expect(typingDestinationOf('direct')).toBe('direct');
  });

  test('un groupe, ou une conversation encore inconnue, se lit comme un groupe — dans le doute, on se tait', () => {
    expect(typingDestinationOf('group')).toBe('group');
    expect(typingDestinationOf(undefined)).toBe('group');
  });

  test('une conversation ouverte est une communauté', () => {
    expect(typingDestinationOf('public')).toBe('community');
    expect(typingDestinationOf('global')).toBe('community');
    expect(typingDestinationOf('broadcast')).toBe('community');
  });
});

describe('les réglages par défaut', () => {
  test('tout est dit, sauf la frappe hors de l’Inbox', () => {
    expect(SYNC_PILL_DEFAULTS).toEqual({
      showsConnection: true,
      showsOutbox: true,
      showsCloseOnes: true,
      showsGame: true,
      typingInDirect: true,
      typingInGroups: false,
      typingInCommunities: false,
    });
    expect(showsTyping(SYNC_PILL_DEFAULTS, 'direct')).toBe(true);
    expect(showsTyping(SYNC_PILL_DEFAULTS, 'group')).toBe(false);
    expect(showsTyping(SYNC_PILL_DEFAULTS, 'community')).toBe(false);
  });

  test('une charge illisible vaut les défauts, un champ manquant prend le sien', () => {
    expect(parseSyncPillPreferences('pas du json')).toEqual(SYNC_PILL_DEFAULTS);
    expect(parseSyncPillPreferences(null)).toEqual(SYNC_PILL_DEFAULTS);
    expect(parseSyncPillPreferences(JSON.stringify({ showsGame: false, typingInGroups: 'oui' }))).toEqual({
      ...SYNC_PILL_DEFAULTS,
      showsGame: false,
    });
  });

  test('les familles qui ne se règlent pas restent dites, même tout coupé', () => {
    const muet = {
      showsConnection: false,
      showsOutbox: false,
      showsCloseOnes: false,
      showsGame: false,
      typingInDirect: false,
      typingInGroups: false,
      typingInCommunities: false,
    };
    expect(showsCategory(muet, 'outboxFailure')).toBe(true);
    expect(showsCategory(muet, 'safety')).toBe(true);
    expect(showsCategory(muet, 'connection')).toBe(false);
    expect(showsCategory(muet, 'typing')).toBe(false);
  });
});

describe('le tri des annonces', () => {
  const batterie = annonce({ key: 'battery', icon: { kind: 'battery', level: 10, charging: false } });
  const acte = annonce({ key: 'game.actAdvance', icon: { kind: 'game' } });
  const chute = annonce({ key: 'fall', icon: { kind: 'fall', responded: false } });

  test('une alerte passe devant tout, l’ordre d’arrivée tient pour le reste', () => {
    expect(visibleAnnouncements([batterie, acte, chute], SYNC_PILL_DEFAULTS).map((a) => a.key)).toEqual(['fall', 'battery', 'game.actAdvance']);
  });

  test('une famille coupée se tait, une alerte jamais', () => {
    const prefs = { ...SYNC_PILL_DEFAULTS, showsCloseOnes: false, showsGame: false };
    expect(visibleAnnouncements([batterie, acte, chute], prefs).map((a) => a.key)).toEqual(['fall']);
  });
});
