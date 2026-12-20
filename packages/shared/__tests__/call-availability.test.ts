import { describe, expect, it } from 'vitest';
import {
  RELATION_BLOOD_LOCKED_FEATURES,
  RELATION_BUNDLE_ONLY_FEATURES,
  RELATION_CONSENT_FEATURES,
  RELATION_DIRECTED_FEATURES,
  RELATION_EMITTER_CONSENT_FEATURES,
  RELATION_FEATURE_MIN_LEVEL,
  RELATION_FEATURES,
  RELATION_LEVEL_DEFAULT_ON,
  RELATION_PRESENCE_FEATURES,
} from '../utils/relation-levels';
import { resolveEmitterConsent, resolveRelationAccessWithStoredConsent } from '../utils/relation-emitter-consent';
import type { RelationAccessInput } from '../utils/relation-access';
import { BLOOD_BUNDLE_FEATURES, BLOOD_BUNDLE_VERSION } from '../utils/blood-bundle';
import {
  CALL_AVAILABILITY_CONFIG,
  CALL_AVAILABILITY_ENDED_PUSH_TYPE,
  CALL_AVAILABILITY_PUSH_TYPE,
  callAvailabilityClearedEventDataSchema,
  callAvailabilityPersonSettingsUpdateSchema,
  callAvailabilitySetSchema,
  callAvailabilitySnapshotSchema,
  callAvailabilityUpdatedEventDataSchema,
} from '../types/call-availability';
import { SERVER_EVENTS } from '../types/socketio-events';
import {
  callAvailabilityAnnouncementOf,
  callAvailabilityEndsAt,
  callAvailabilityEveningOffered,
  callAvailabilityPushStep,
  isCallAvailabilityLive,
  servedCallAvailability,
} from '../utils/call-availability';
import { NOTIFICATION_LANGUAGES, notificationString } from '../utils/notification-strings';

const FEATURE = 'presence.callAvailability' as const;

const pair = (over: Partial<Omit<RelationAccessInput, 'consent'>> = {}): Omit<RelationAccessInput, 'consent'> => ({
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
  feature: FEATURE,
  ...over,
});

const levels = (level: 'ACQUAINTANCE' | 'FRIEND' | 'CLOSE' | 'BLOOD') => pair({ grantedByViewer: level, grantedByTarget: level });

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const PARIS = 'Europe/Paris';
const utc = (iso: string): number => Date.parse(iso);

describe('« Dispo pour un appel » dans la matrice des cercles (#18743, TEL-07)', () => {
  it('Ami, consentement de l\'émetteur actif par défaut dès Ami — ni verrouillé, ni dans le pacte, ni une feature de présence', () => {
    expect(RELATION_FEATURES).toContain(FEATURE);
    expect(RELATION_FEATURE_MIN_LEVEL[FEATURE]).toBe('FRIEND');
    expect(RELATION_EMITTER_CONSENT_FEATURES.has(FEATURE)).toBe(true);
    expect(RELATION_CONSENT_FEATURES.has(FEATURE)).toBe(true);
    expect(RELATION_LEVEL_DEFAULT_ON[FEATURE]).toBe('FRIEND');
    expect(RELATION_BLOOD_LOCKED_FEATURES.has(FEATURE)).toBe(false);
    expect(RELATION_BUNDLE_ONLY_FEATURES.has(FEATURE)).toBe(false);
    expect(RELATION_PRESENCE_FEATURES.has(FEATURE)).toBe(false);
    expect(RELATION_DIRECTED_FEATURES.has(FEATURE)).toBe(false);
    expect(BLOOD_BUNDLE_FEATURES).not.toContain(FEATURE);
    expect(BLOOD_BUNDLE_VERSION).toBe('2026-11-22');
  });

  it('une Connaissance ne voit rien, un Ami est servi par défaut, un Proche et un Sang aussi', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('ACQUAINTANCE'), storedConsent: null }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...levels('ACQUAINTANCE'), storedConsent: true }).allowed).toBe(false);
    for (const level of ['FRIEND', 'CLOSE', 'BLOOD'] as const) {
      expect(resolveRelationAccessWithStoredConsent({ ...levels(level), storedConsent: null }).allowed).toBe(true);
    }
  });

  it('un Ami exclu ne voit plus rien, à tout niveau, y compris un Sang qui a accepté le pacte', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('FRIEND'), storedConsent: false }).allowed).toBe(false);
    expect(resolveEmitterConsent({ feature: FEATURE, stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true })).toBe('refused');
  });

  it('une coupure globale de l\'émetteur ferme à tout niveau ; la passerelle décide par paire qui elle épargne (#25222)', () => {
    expect(resolveEmitterConsent({ feature: FEATURE, stored: null, effectiveLevel: 'FRIEND', globallyDisabled: true })).toBe('refused');
    expect(resolveEmitterConsent({ feature: FEATURE, stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, globallyDisabled: true })).toBe('refused');
  });

  it('un blocage ferme tout, même entre Sangs', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), blockedEitherWay: true, storedConsent: null }).allowed).toBe(false);
  });

  it('entre deux comptes de l\'équipe sans lien, le niveau rendu est Sang et le statut est servi (#16623) ; un administrateur face à un utilisateur : rien', () => {
    const team = resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), storedConsent: null });
    expect(team.allowed).toBe(true);
    expect(team.effectiveLevel).toBe('BLOOD');
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ADMIN', targetRole: 'USER' }), storedConsent: null }).allowed).toBe(false);
  });
});

describe('la durée : « 1 h » ou « ce soir »', () => {
  it('« 1 h » dure exactement une heure', () => {
    const now = utc('2026-12-04T16:29:40.000Z');
    expect(callAvailabilityEndsAt({ duration: 'hour', timeZone: PARIS, now })).toBe(now + 60 * 60_000);
  });

  it('« ce soir » dure jusqu\'à minuit LOCAL de l\'émetteur', () => {
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: PARIS, now: utc('2026-12-04T17:00:00.000Z') })).toBe(utc('2026-12-04T23:00:00.000Z'));
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: 'America/New_York', now: utc('2026-12-04T23:30:00.000Z') })).toBe(utc('2026-12-05T05:00:00.000Z'));
  });

  it('« ce soir » ne dure jamais plus de 12 h, même posé le matin', () => {
    const now = utc('2026-12-04T07:00:00.000Z');
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: PARIS, now })).toBe(now + CALL_AVAILABILITY_CONFIG.eveningMaxMinutes * 60_000);
    expect(CALL_AVAILABILITY_CONFIG.eveningMaxMinutes).toBe(720);
  });

  it('« ce soir » suit le passage à l\'heure d\'été du fuseau', () => {
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: PARIS, now: utc('2026-03-29T18:00:00.000Z') })).toBe(utc('2026-03-29T22:00:00.000Z'));
  });

  it('« ce soir » finit au premier instant du lendemain quand le passage à l\'heure d\'été SAUTE minuit', () => {
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: 'America/Santiago', now: utc('2026-09-06T03:30:00.000Z') })).toBe(utc('2026-09-06T04:00:00.000Z'));
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: 'Atlantic/Azores', now: utc('2026-03-29T00:30:00.000Z') })).toBe(utc('2026-03-29T01:00:00.000Z'));
    expect(callAvailabilityEndsAt({ duration: 'evening', timeZone: 'America/Havana', now: utc('2026-03-08T04:30:00.000Z') })).toBe(utc('2026-03-08T05:00:00.000Z'));
  });

  it('« ce soir » finit toujours APRÈS la pose et au plus 12 h plus tard, toute l\'année et dans les fuseaux à saut de minuit', { timeout: 30_000 }, () => {
    const zones = ['America/Santiago', 'Atlantic/Azores', 'America/Havana', PARIS];
    const start = utc('2026-01-01T00:30:00.000Z');
    const instants = Array.from({ length: 365 * 24 }, (_, i) => start + i * 60 * 60_000);
    const bad = zones.flatMap((timeZone) =>
      instants
        .map((now) => ({ timeZone, now, end: callAvailabilityEndsAt({ duration: 'evening', timeZone, now }) }))
        .filter(({ now, end }) => end <= now || end - now > 12 * 60 * 60_000),
    );
    expect(bad).toEqual([]);
  });
});

describe('« ce soir » n\'est proposé que s\'il finit vraiment à minuit (#21597)', () => {
  it('l\'après-midi et le soir : proposé', () => {
    expect(callAvailabilityEveningOffered({ timeZone: PARIS, now: utc('2026-12-04T11:00:00.000Z') })).toBe(true);
    expect(callAvailabilityEveningOffered({ timeZone: PARIS, now: utc('2026-12-04T22:30:00.000Z') })).toBe(true);
  });

  it('la nuit et le matin : masqué, il finirait avant minuit', () => {
    expect(callAvailabilityEveningOffered({ timeZone: PARIS, now: utc('2026-12-04T23:05:00.000Z') })).toBe(false);
    expect(callAvailabilityEveningOffered({ timeZone: PARIS, now: utc('2026-12-04T08:00:00.000Z') })).toBe(false);
  });

  it('proposé ⇔ sa fin est le minuit local', () => {
    const start = utc('2026-12-04T00:15:00.000Z');
    Array.from({ length: 48 }, (_, i) => start + i * 30 * 60_000).forEach((now) => {
      const end = callAvailabilityEndsAt({ duration: 'evening', timeZone: PARIS, now });
      expect(callAvailabilityEveningOffered({ timeZone: PARIS, now })).toBe(end - now < CALL_AVAILABILITY_CONFIG.eveningMaxMinutes * 60_000);
    });
  });
});

describe('l\'état servi', () => {
  const record = { since: '2026-12-04T16:29:40.000Z', until: '2026-12-04T17:29:40.000Z' };

  it('le début TRONQUÉ à la minute, la fin arrondie à la minute supérieure : jamais l\'instant exact', () => {
    expect(servedCallAvailability(USER, record, '2026-12-04T16:45:00.000Z')).toEqual({ userId: USER, since: '2026-12-04T16:29:00.000Z', until: '2026-12-04T17:30:00.000Z' });
  });

  it('expiré, il n\'est plus servi', () => {
    expect(isCallAvailabilityLive(record, '2026-12-04T17:29:39.000Z')).toBe(true);
    expect(isCallAvailabilityLive(record, '2026-12-04T17:29:40.000Z')).toBe(false);
    expect(servedCallAvailability(USER, record, '2026-12-04T17:29:40.000Z')).toBeNull();
    expect(servedCallAvailability(USER, null, '2026-12-04T16:45:00.000Z')).toBeNull();
  });

  it('l\'annonce SyncPill dit « dispo » à la minute de la pose', () => {
    expect(callAvailabilityAnnouncementOf(record)).toEqual({ kind: 'available', at: '2026-12-04T16:29:00.000Z' });
  });

  it('au plus trois poses poussées sur 24 h glissantes', () => {
    const now = '2026-12-04T16:00:00.000Z';
    const three = ['2026-12-04T09:00:00.000Z', '2026-12-04T10:00:00.000Z', '2026-12-04T11:00:00.000Z'];
    expect(callAvailabilityPushStep(three.slice(0, 2), now).push).toBe(true);
    expect(callAvailabilityPushStep(three, now).push).toBe(false);
    expect(callAvailabilityPushStep(['2026-12-03T15:00:00.000Z', ...three.slice(0, 2)], now)).toEqual({ push: true, openings: [...three.slice(0, 2), now] });
  });
});

describe('le contrat du fil', () => {
  it('la pose : une durée FERMÉE et un fuseau IANA, rien d\'autre', () => {
    expect(callAvailabilitySetSchema.safeParse({ until: 'hour', timezone: PARIS }).success).toBe(true);
    expect(callAvailabilitySetSchema.safeParse({ until: 'evening', timezone: 'Africa/Abidjan' }).success).toBe(true);
    expect(callAvailabilitySetSchema.safeParse({ until: 'tomorrow', timezone: PARIS }).success).toBe(false);
    expect(callAvailabilitySetSchema.safeParse({ until: 'hour', timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(callAvailabilitySetSchema.safeParse({ until: 'hour' }).success).toBe(false);
    expect(callAvailabilitySetSchema.safeParse({ until: 'hour', timezone: PARIS, note: 'appelle-moi' }).success).toBe(false);
  });

  it('les événements portent des noms `entity:action-word`, et leurs charges tolèrent une annonce ou une raison inconnue', () => {
    expect(SERVER_EVENTS.CALL_AVAILABILITY_UPDATED).toBe('call-availability:updated');
    expect(SERVER_EVENTS.CALL_AVAILABILITY_CLEARED).toBe('call-availability:cleared');
    const state = { userId: USER, since: '2026-12-04T16:29:00.000Z', until: '2026-12-04T17:30:00.000Z' };
    expect(callAvailabilityUpdatedEventDataSchema.parse({ userId: USER, state, announcement: { kind: 'later', at: state.since } })).toEqual({ userId: USER, state });
    expect(callAvailabilityClearedEventDataSchema.parse({ userId: USER, reason: 'nouveau' })).toEqual({ userId: USER });
    expect(callAvailabilityClearedEventDataSchema.parse({ userId: USER, reason: 'ended' })).toEqual({ userId: USER, reason: 'ended' });
    expect(callAvailabilitySnapshotSchema.parse({ items: [state] })).toEqual({ items: [state] });
  });

  it('le réglage par personne est un booléen, rien d\'autre', () => {
    expect(callAvailabilityPersonSettingsUpdateSchema.safeParse({ shared: false }).success).toBe(true);
    expect(callAvailabilityPersonSettingsUpdateSchema.safeParse({ shared: 'non' }).success).toBe(false);
  });

  it('les types du push sont propres à la feature', () => {
    expect(CALL_AVAILABILITY_PUSH_TYPE).toBe('call_availability');
    expect(CALL_AVAILABILITY_ENDED_PUSH_TYPE).toBe('call_availability_ended');
  });
});

describe('les textes du push, composés côté serveur', () => {
  it('« Awa est dispo pour un appel », « Jusqu\'à 18:30 » ; la fin, sous le même fil', () => {
    expect(notificationString('fr', 'callAvailability.availableTitle', { actor: 'Awa' })).toBe('Awa est dispo pour un appel');
    expect(notificationString('fr', 'callAvailability.untilBody', { end: '18:30' })).toBe('Jusqu’à 18:30');
    expect(notificationString('en', 'callAvailability.availableTitle', { actor: 'Awa' })).toBe('Awa is free for a call');
    expect(notificationString('fr', 'callAvailability.endedTitle', { actor: 'Awa' })).toBe('Awa n’est plus dispo pour un appel');
  });

  it('chaque langue porte les cinq textes, et le nom de l\'émetteur', () => {
    for (const lang of NOTIFICATION_LANGUAGES) {
      expect(notificationString(lang, 'callAvailability.availableTitle', { actor: 'Awa' })).toContain('Awa');
      expect(notificationString(lang, 'callAvailability.untilBody', { end: '18:30' })).toContain('18:30');
      expect(notificationString(lang, 'callAvailability.nowBody').length).toBeGreaterThan(0);
      expect(notificationString(lang, 'callAvailability.endedTitle', { actor: 'Awa' })).toContain('Awa');
      expect(notificationString(lang, 'callAvailability.endedBody').length).toBeGreaterThan(0);
    }
  });
});
