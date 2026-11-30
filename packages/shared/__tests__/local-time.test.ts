import { describe, expect, it } from 'vitest';
import {
  RELATION_CONSENT_FEATURES,
  RELATION_DIRECTED_FEATURES,
  RELATION_EMITTER_CONSENT_FEATURES,
  RELATION_FEATURE_MIN_LEVEL,
  RELATION_FEATURES,
  RELATION_LEVEL_DEFAULT_ON,
} from '../utils/relation-levels';
import { resolveRelationAccess, type RelationAccessInput } from '../utils/relation-access';
import {
  localTimeClearedEventDataSchema,
  localTimeEmitterSettingsUpdateSchema,
  localTimeReportSchema,
  localTimeSnapshotSchema,
  localTimeUpdatedEventDataSchema,
} from '../types/local-time';
import { SERVER_EVENTS } from '../types/socketio-events';
import { canonicalTimeZone, timeZoneOffsetMinutes, timeZonesDiffer } from '../utils/local-time';

const pair = (over: Partial<RelationAccessInput> = {}): RelationAccessInput => ({
  viewerId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  targetId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  grantedByViewer: 'PUBLIC',
  grantedByTarget: 'PUBLIC',
  sharesCommunity: false,
  blockedEitherWay: false,
  viewerMinor: 'adult',
  targetMinor: 'adult',
  viewerRole: 'USER',
  targetRole: 'USER',
  feature: 'device.localTime',
  ...over,
});

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const WINTER = new Date(Date.UTC(2026, 0, 15, 12, 0));
const SUMMER = new Date(Date.UTC(2026, 6, 15, 12, 0));

describe('l\'heure locale dans la matrice des cercles (#18739, TEL-03)', () => {
  it('s\'ouvre dès Ami, sans accord supplémentaire ni consentement stocké', () => {
    expect(RELATION_FEATURES).toContain('device.localTime');
    expect(RELATION_FEATURE_MIN_LEVEL['device.localTime']).toBe('FRIEND');
    expect(RELATION_CONSENT_FEATURES.has('device.localTime')).toBe(false);
    expect(RELATION_EMITTER_CONSENT_FEATURES.has('device.localTime')).toBe(false);
    expect(RELATION_LEVEL_DEFAULT_ON['device.localTime']).toBeUndefined();
    expect(RELATION_DIRECTED_FEATURES.has('device.localTime')).toBe(false);
  });

  it('Ami, Proche, Sang : voit ; Connaissance, communauté, public : rien', () => {
    for (const level of ['FRIEND', 'CLOSE', 'BLOOD'] as const) {
      expect(resolveRelationAccess(pair({ grantedByViewer: level, grantedByTarget: level })).allowed).toBe(true);
    }
    for (const level of ['ACQUAINTANCE', 'COMMUNITY', 'PUBLIC'] as const) {
      expect(resolveRelationAccess(pair({ grantedByViewer: level, grantedByTarget: level, sharesCommunity: level === 'COMMUNITY' })).allowed).toBe(false);
    }
  });

  it('le niveau effectif est le MINIMUM des deux accords : un Ami d\'un seul côté ne voit rien', () => {
    expect(resolveRelationAccess(pair({ grantedByViewer: 'BLOOD', grantedByTarget: 'ACQUAINTANCE' })).allowed).toBe(false);
  });

  it('un blocage ferme, même entre Sangs', () => {
    expect(resolveRelationAccess(pair({ grantedByViewer: 'BLOOD', grantedByTarget: 'BLOOD', blockedEitherWay: true })).allowed).toBe(false);
  });

  it('entre deux comptes de l\'équipe (ANALYST et au-dessus), le niveau rendu est Sang (#16623) ; un administrateur face à un utilisateur sans lien : rien', () => {
    expect(resolveRelationAccess(pair({ viewerRole: 'ANALYST', targetRole: 'BIGBOSS' })).allowed).toBe(true);
    expect(resolveRelationAccess(pair({ viewerRole: 'MODERATOR', targetRole: 'AUDIT' })).allowed).toBe(true);
    expect(resolveRelationAccess(pair({ viewerRole: 'ADMIN', targetRole: 'USER' })).allowed).toBe(false);
  });
});

describe('le fuseau rapporté par l\'appareil (#18739)', () => {
  it('ne garde qu\'un identifiant IANA reconnu, sous sa forme canonique', () => {
    expect(canonicalTimeZone('Europe/Paris')).toBe('Europe/Paris');
    expect(canonicalTimeZone('Africa/Abidjan')).toBe('Africa/Abidjan');
    expect(canonicalTimeZone('UTC')).toBe('UTC');
    expect(canonicalTimeZone('europe/paris')).toBe('Europe/Paris');
    expect(canonicalTimeZone('GMT')).not.toBeNull();
    expect(canonicalTimeZone('EST5EDT')).not.toBeNull();
  });

  it('refuse ce qui n\'est pas un fuseau : un décalage brut, une ville, un texte, une chaîne vide', () => {
    for (const value of ['', '+02:00', 'GMT+2', 'Paris', 'Europe/Atlantide', 'a'.repeat(80), '<script>']) {
      expect(canonicalTimeZone(value)).toBeNull();
    }
  });

  it('le rapport n\'admet que le fuseau, rien d\'autre (ni position, ni pays)', () => {
    expect(localTimeReportSchema.safeParse({ timeZone: 'Asia/Tokyo' }).success).toBe(true);
    expect(localTimeReportSchema.safeParse({ timeZone: 'Asia/Tokyo', latitude: 3 }).success).toBe(false);
    expect(localTimeReportSchema.safeParse({ timeZone: 'GMT+9' }).success).toBe(false);
    expect(localTimeReportSchema.safeParse({}).success).toBe(false);
  });

  it('l\'écart se juge à l\'instant : Paris et Lagos diffèrent l\'été, pas l\'hiver', () => {
    expect(timeZoneOffsetMinutes('Europe/Paris', WINTER)).toBe(60);
    expect(timeZoneOffsetMinutes('Europe/Paris', SUMMER)).toBe(120);
    expect(timeZonesDiffer('Europe/Paris', 'Africa/Lagos', WINTER)).toBe(false);
    expect(timeZonesDiffer('Europe/Paris', 'Africa/Lagos', SUMMER)).toBe(true);
  });

  it('deux noms pour le même décalage ne diffèrent pas ; un fuseau illisible ne diffère jamais (rien à afficher)', () => {
    expect(timeZonesDiffer('Europe/Paris', 'Europe/Berlin', SUMMER)).toBe(false);
    expect(timeZonesDiffer('Europe/Paris', 'Asia/Tokyo', SUMMER)).toBe(true);
    expect(timeZonesDiffer('Europe/Paris', 'Nowhere/City', SUMMER)).toBe(false);
  });
});

describe('le contrat de fil de l\'heure locale (#18739)', () => {
  it('nomme ses deux événements descendants', () => {
    expect(SERVER_EVENTS.LOCAL_TIME_UPDATED).toBe('local-time:updated');
    expect(SERVER_EVENTS.LOCAL_TIME_CLEARED).toBe('local-time:cleared');
  });

  it('l\'état servi porte la personne et son fuseau, et une annonce optionnelle tolérée si inconnue', () => {
    const parsed = localTimeUpdatedEventDataSchema.parse({ userId: USER, state: { userId: USER, timeZone: 'Asia/Tokyo' }, announcement: { kind: 'mystery', at: 'x' } });
    expect(parsed.state.timeZone).toBe('Asia/Tokyo');
    expect(parsed.announcement).toBeUndefined();
    expect(localTimeUpdatedEventDataSchema.parse({ userId: USER, state: { userId: USER, timeZone: 'Asia/Tokyo' }, announcement: { kind: 'changed', at: '2026-11-30T10:00:00.000Z' } }).announcement?.kind).toBe('changed');
  });

  it('l\'effacement ne porte que la personne', () => {
    expect(localTimeClearedEventDataSchema.parse({ userId: USER })).toEqual({ userId: USER });
  });

  it('le rattrapage est une liste d\'états', () => {
    expect(localTimeSnapshotSchema.parse({ items: [{ userId: USER, timeZone: 'UTC' }] }).items).toHaveLength(1);
  });

  it('le réglage global de l\'émetteur est un booléen strict', () => {
    expect(localTimeEmitterSettingsUpdateSchema.safeParse({ sharingEnabled: false }).success).toBe(true);
    expect(localTimeEmitterSettingsUpdateSchema.safeParse({ sharingEnabled: 'no' }).success).toBe(false);
    expect(localTimeEmitterSettingsUpdateSchema.safeParse({ sharingEnabled: true, extra: 1 }).success).toBe(false);
  });
});
