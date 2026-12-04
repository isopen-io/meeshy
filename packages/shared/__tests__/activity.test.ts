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
} from '../utils/relation-levels';
import { resolveEmitterConsent, resolveRelationAccessWithStoredConsent } from '../utils/relation-emitter-consent';
import type { RelationAccessInput } from '../utils/relation-access';
import { BLOOD_BUNDLE_FEATURES, BLOOD_BUNDLE_VERSION } from '../utils/blood-bundle';
import {
  ACTIVITY_CONFIG,
  ACTIVITY_CONSENT_MINIMUM_AGE,
  ACTIVITY_CONSENT_VERSION,
  activityClearedEventDataSchema,
  activityConsentUpdateSchema,
  activityPersonSettingsUpdateSchema,
  activityReportSchema,
  activitySnapshotSchema,
  activityUpdatedEventDataSchema,
} from '../types/activity';
import { SERVER_EVENTS } from '../types/socketio-events';
import { activityDayVerdict, activityPublication, activityStep, isActivityConsentCurrent, localDayOf, servedActivity, servedPublishedActivity, type ActivityRecord } from '../utils/activity';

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
  feature: 'health.activity',
  ...over,
});

const levels = (level: 'CLOSE' | 'BLOOD') => pair({ grantedByViewer: level, grantedByTarget: level });

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const PARIS = 'Europe/Paris';
const report = (over: Partial<{ day: string; steps: number; distanceMeters: number; timezone: string }> = {}) => ({ day: '2026-12-04', steps: 6_437, distanceMeters: 4_249, timezone: PARIS, ...over });

describe('l\'activité du jour dans la matrice des cercles (#18750, SAN-04)', () => {
  it('Sang, consentement de l\'émetteur, actif par défaut au Sang — ni verrouillée, ni dans le pacte, ni « rituel seulement »', () => {
    expect(RELATION_FEATURES).toContain('health.activity');
    expect(RELATION_FEATURE_MIN_LEVEL['health.activity']).toBe('BLOOD');
    expect(RELATION_EMITTER_CONSENT_FEATURES.has('health.activity')).toBe(true);
    expect(RELATION_CONSENT_FEATURES.has('health.activity')).toBe(true);
    expect(RELATION_LEVEL_DEFAULT_ON['health.activity']).toBe('BLOOD');
    expect(RELATION_BLOOD_LOCKED_FEATURES.has('health.activity')).toBe(false);
    expect(RELATION_BUNDLE_ONLY_FEATURES.has('health.activity')).toBe(false);
    expect(BLOOD_BUNDLE_FEATURES).not.toContain('health.activity');
    expect(BLOOD_BUNDLE_VERSION).toBe('2026-11-22');
    expect(RELATION_DIRECTED_FEATURES.has('health.activity')).toBe(false);
  });

  it('l\'accord global propre est une garde LÉGALE : oubliée ou absente, rien ne s\'ouvre, même un accord stocké au Sang', () => {
    expect(resolveEmitterConsent({ feature: 'health.activity', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD' })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'health.activity', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: true })).toBe('refused');
  });

  it('sous l\'accord global, chaque Sang est servi par défaut et peut être exclu ; l\'accord au palier ne lève pas l\'exclusion', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: null, legallyBlocked: false }).allowed).toBe(true);
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: false, legallyBlocked: false }).allowed).toBe(false);
    expect(resolveEmitterConsent({ feature: 'health.activity', stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: false })).toBe('refused');
  });

  it('un Proche ne reçoit rien, même avec un accord stocké', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('CLOSE'), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });

  it('C7 — un émetteur mineur protégé : le défaut ne vaut pas, seul un accord stocké ouvre', () => {
    expect(resolveEmitterConsent({ feature: 'health.activity', stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', emitterMinor: true, legallyBlocked: false })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'health.activity', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', emitterMinor: true, legallyBlocked: false })).toBe('granted');
  });

  it('G2 — entre collègues de l\'équipe sans lien réel, rien par défaut ; un accord stocké ouvre ; un administrateur face à un utilisateur : rien', () => {
    const team = { ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), legallyBlocked: false };
    expect(resolveRelationAccessWithStoredConsent({ ...team, storedConsent: null }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...team, storedConsent: true }).allowed).toBe(true);
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ADMIN', targetRole: 'USER' }), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });
});

describe('le contrat du fil', () => {
  it('le rapport : un jour, des pas, une distance facultative, un fuseau IANA — rien d\'autre', () => {
    expect(activityReportSchema.safeParse(report()).success).toBe(true);
    const { distanceMeters: _omitted, ...withoutDistance } = report();
    expect(activityReportSchema.safeParse(withoutDistance).success).toBe(true);
    expect(activityReportSchema.safeParse({ ...report(), hourly: [12, 40] }).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ timezone: '+02:00' })).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ day: '04/12/2026' })).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ day: '2026-02-30' })).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ steps: -1 })).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ steps: 12.5 })).success).toBe(false);
  });

  it('une valeur absurde est refusée : plus de 200 000 pas, plus de 300 km', () => {
    expect(ACTIVITY_CONFIG.maxSteps).toBe(200_000);
    expect(ACTIVITY_CONFIG.maxDistanceMeters).toBe(300_000);
    expect(activityReportSchema.safeParse(report({ steps: 200_000 })).success).toBe(true);
    expect(activityReportSchema.safeParse(report({ steps: 200_001 })).success).toBe(false);
    expect(activityReportSchema.safeParse(report({ distanceMeters: 300_001 })).success).toBe(false);
  });

  it('l\'accord global : versionné, la version courante seule vaut ; retrait sans version ; réglage par personne strict', () => {
    expect(ACTIVITY_CONSENT_VERSION).toBe('2026-12-04');
    expect(ACTIVITY_CONSENT_MINIMUM_AGE).toBe(15);
    expect(activityConsentUpdateSchema.safeParse({ consented: true, version: ACTIVITY_CONSENT_VERSION }).success).toBe(true);
    expect(activityConsentUpdateSchema.safeParse({ consented: false }).success).toBe(true);
    expect(activityConsentUpdateSchema.safeParse({ consented: true }).success).toBe(false);
    const consentedAt = new Date('2026-12-04T09:00:00.000Z');
    expect(isActivityConsentCurrent({ consentedAt, version: ACTIVITY_CONSENT_VERSION })).toBe(true);
    expect(isActivityConsentCurrent({ consentedAt, version: '2026-11-30' })).toBe(false);
    expect(isActivityConsentCurrent({ consentedAt: null, version: ACTIVITY_CONSENT_VERSION })).toBe(false);
    expect(activityPersonSettingsUpdateSchema.safeParse({ shared: false }).success).toBe(true);
    expect(activityPersonSettingsUpdateSchema.safeParse({ shared: false, extra: 1 }).success).toBe(false);
  });

  it('nomme ses deux événements au format entity:action-word, distincts de l\'inactivité', () => {
    expect(SERVER_EVENTS.ACTIVITY_UPDATED).toBe('activity:updated');
    expect(SERVER_EVENTS.ACTIVITY_CLEARED).toBe('activity:cleared');
    expect(SERVER_EVENTS.INACTIVITY_CLEARED).toBe('inactivity:cleared');
  });

  it('un client lit l\'état, l\'effacement et le rattrapage ; la distance absente reste absente', () => {
    const state = { userId: USER, day: '2026-12-04', steps: 6_400, updatedAt: '2026-12-04T14:10:00.000Z', expiresAt: '2026-12-05T01:00:00.000Z' };
    expect(activityUpdatedEventDataSchema.parse({ userId: USER, state })).toEqual({ userId: USER, state });
    expect(activityUpdatedEventDataSchema.parse({ userId: USER, state: { ...state, distanceMeters: 4_200 } }).state.distanceMeters).toBe(4_200);
    expect(activityClearedEventDataSchema.parse({ userId: USER })).toEqual({ userId: USER });
    expect(activitySnapshotSchema.parse({ items: [state] })).toEqual({ items: [state] });
  });
});

describe('le jour local', () => {
  const at = (iso: string): number => Date.parse(iso);

  it('se lit dans le fuseau de l\'émetteur', () => {
    expect(localDayOf(PARIS, at('2026-12-04T23:30:00.000Z'))).toBe('2026-12-05');
    expect(localDayOf('America/New_York', at('2026-12-05T03:00:00.000Z'))).toBe('2026-12-04');
  });

  it('le jour courant est accepté ; la veille ou le lendemain seulement autour de minuit ; sinon refusé', () => {
    expect(activityDayVerdict({ day: '2026-12-04', timeZone: PARIS, now: at('2026-12-04T13:00:00.000Z') })).toBe('accepted');
    expect(activityDayVerdict({ day: '2026-12-04', timeZone: PARIS, now: at('2026-12-05T00:30:00.000Z') })).toBe('accepted');
    expect(activityDayVerdict({ day: '2026-12-05', timeZone: PARIS, now: at('2026-12-04T22:30:00.000Z') })).toBe('accepted');
    expect(activityDayVerdict({ day: '2026-12-03', timeZone: PARIS, now: at('2026-12-04T13:00:00.000Z') })).toBe('wrong-day');
    expect(activityDayVerdict({ day: '2026-12-05', timeZone: PARIS, now: at('2026-12-04T13:00:00.000Z') })).toBe('wrong-day');
    expect(activityDayVerdict({ day: '2026-12-04', timeZone: PARIS, now: at('2026-12-05T03:30:00.000Z') })).toBe('wrong-day');
  });
});

describe('ce que le serveur garde et sert', () => {
  const T = '2026-12-04T14:10:37.000Z';

  it('les pas arrondis à la centaine inférieure, la distance à 100 m ; rien de plus précis n\'est gardé', () => {
    const step = activityStep(null, report(), T);
    expect(step.kind).toBe('changed');
    if (step.kind === 'kept') return;
    expect(step.record).toEqual({ day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, timeZone: PARIS, changedAt: T });
    expect(activityStep(null, report({ steps: 99, distanceMeters: 50 }), T)).toMatchObject({ record: { steps: 0, distanceMeters: 100 } });
  });

  it('l\'état servi : à l\'HEURE, et il expire à minuit local + 2 h — jamais deux jours', () => {
    const record: ActivityRecord = { day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, timeZone: PARIS, changedAt: T };
    expect(servedActivity(USER, record, Date.parse(T))).toEqual({ userId: USER, day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, updatedAt: '2026-12-04T14:00:00.000Z', expiresAt: '2026-12-05T01:00:00.000Z' });
    expect(servedActivity(USER, record, Date.parse('2026-12-05T00:59:59.000Z'))).not.toBeNull();
    expect(servedActivity(USER, record, Date.parse('2026-12-05T01:00:00.000Z'))).toBeNull();
    expect(servedActivity(USER, { ...record, distanceMeters: null }, Date.parse(T))).not.toHaveProperty('distanceMeters');
    const tomorrow: ActivityRecord = { ...record, day: '2026-12-05', changedAt: '2026-12-04T22:30:00.000Z' };
    const served = servedActivity(USER, tomorrow, Date.parse('2026-12-04T22:30:00.000Z'));
    expect(Date.parse(served!.expiresAt) - Date.parse('2026-12-04T22:30:00.000Z')).toBeLessThanOrEqual(ACTIVITY_CONFIG.maxStateHours * 3_600_000);
  });

  it('dans la journée, la valeur ne redescend pas ; une valeur arrondie identique ne change rien ; un rapport d\'hier est ignoré ; le jour suivant remplace', () => {
    const first = activityStep(null, report({ steps: 6_437 }), T);
    if (first.kind === 'kept') throw new Error('rangé attendu');
    expect(activityStep(first.record, report({ steps: 6_499 }), '2026-12-04T14:20:00.000Z')).toEqual({ kind: 'kept' });
    expect(activityStep(first.record, report({ steps: 5_000, distanceMeters: 3_000 }), '2026-12-04T14:20:00.000Z')).toEqual({ kind: 'kept' });
    expect(activityStep(first.record, report({ steps: 6_500 }), '2026-12-04T14:20:00.000Z')).toEqual({ kind: 'changed', record: { ...first.record, steps: 6_500, changedAt: '2026-12-04T14:20:00.000Z' } });
    expect(activityStep(first.record, report({ day: '2026-12-03', steps: 9_000 }), '2026-12-04T14:20:00.000Z')).toEqual({ kind: 'kept' });
    expect(activityStep(first.record, report({ day: '2026-12-05', steps: 120 }), '2026-12-04T23:20:00.000Z')).toEqual({ kind: 'changed', record: { day: '2026-12-05', steps: 100, distanceMeters: 4_200, timeZone: PARIS, changedAt: '2026-12-04T23:20:00.000Z' } });
  });

  it('un « même jour » dans un AUTRE fuseau est une autre journée : le maximum d\'hier ne passe pas dans celle-ci (audit #18750)', () => {
    const tokyo = activityStep(null, report({ day: '2026-12-05', steps: 9_437, distanceMeters: 7_000, timezone: 'Asia/Tokyo' }), '2026-12-04T20:00:00.000Z');
    if (tokyo.kind === 'kept') throw new Error('rangé attendu');
    const backHome = activityStep(tokyo.record, report({ day: '2026-12-04', steps: 1_200, distanceMeters: 900 }), '2026-12-04T21:00:00.000Z');
    expect(backHome).toEqual({ kind: 'changed', record: { day: '2026-12-04', steps: 1_200, distanceMeters: 900, timeZone: PARIS, changedAt: '2026-12-04T21:00:00.000Z' } });
    const parisMorning = activityStep(tokyo.record, report({ day: '2026-12-05', steps: 300, distanceMeters: 200 }), '2026-12-05T07:00:00.000Z');
    expect(parisMorning).toEqual({ kind: 'changed', record: { day: '2026-12-05', steps: 300, distanceMeters: 200, timeZone: PARIS, changedAt: '2026-12-05T07:00:00.000Z' } });
  });

  it('un même fuseau sous un alias (casse) reste la même journée', () => {
    const first = activityStep(null, report({ steps: 6_437 }), T);
    if (first.kind === 'kept') throw new Error('rangé attendu');
    expect(activityStep(first.record, report({ steps: 5_000, timezone: 'europe/paris' }), '2026-12-04T14:20:00.000Z')).toEqual({ kind: 'kept' });
  });
});

describe('la publication grossière (audit #18750, constat 1) : la valeur SERVIE n\'avance qu\'une fois toutes les 2 h', () => {
  const T = '2026-12-04T14:10:37.000Z';
  const at = (iso: string): number => Date.parse(iso);
  const rec = (over: Partial<ActivityRecord> = {}): ActivityRecord => ({ day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, timeZone: PARIS, changedAt: T, ...over });

  it('la cadence est dans la configuration', () => {
    expect(ACTIVITY_CONFIG.publishEveryMinutes).toBe(120);
  });

  it('le premier état du jour se publie tout de suite', () => {
    expect(activityPublication(null, rec(), at(T))).toEqual({ kind: 'published', published: rec() });
    const hier = rec({ day: '2026-12-03', steps: 9_000, changedAt: '2026-12-03T20:00:00.000Z' });
    expect(activityPublication(hier, rec({ steps: 100 }), at(T))).toEqual({ kind: 'published', published: rec({ steps: 100 }) });
    const tokyo = rec({ timeZone: 'Asia/Tokyo', changedAt: '2026-12-04T13:00:00.000Z' });
    expect(activityPublication(tokyo, rec({ steps: 100 }), at(T))).toEqual({ kind: 'published', published: rec({ steps: 100 }) });
  });

  it('dans la fenêtre, une valeur rangée plus haute ne se publie pas ; une valeur identique non plus', () => {
    const publie = rec();
    expect(activityPublication(publie, rec({ steps: 6_500, changedAt: '2026-12-04T14:20:00.000Z' }), at('2026-12-04T16:10:36.000Z'))).toEqual({ kind: 'held' });
    expect(activityPublication(publie, rec({ changedAt: T }), at('2026-12-04T20:00:00.000Z'))).toEqual({ kind: 'held' });
  });

  it('le premier rapport après la fenêtre publie la DERNIÈRE valeur rangée, datée de sa publication', () => {
    const publie = rec();
    const range = rec({ steps: 7_300, distanceMeters: 5_000, changedAt: '2026-12-04T15:00:00.000Z' });
    expect(activityPublication(publie, range, at('2026-12-04T16:10:37.000Z'))).toEqual({ kind: 'published', published: { ...range, changedAt: '2026-12-04T16:10:37.000Z' } });
  });

  it('servi depuis la valeur PUBLIÉE, jamais au-delà de la vie de la valeur rangée', () => {
    const publie = rec();
    const range = rec({ steps: 7_300, changedAt: '2026-12-04T15:00:00.000Z' });
    expect(servedPublishedActivity(USER, { published: publie, stored: range }, at('2026-12-04T15:30:00.000Z'))).toEqual({ userId: USER, day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, updatedAt: '2026-12-04T14:00:00.000Z', expiresAt: '2026-12-05T01:00:00.000Z' });
    const veille = rec({ day: '2026-12-05', changedAt: '2026-12-04T22:30:00.000Z' });
    const tard = { ...veille, changedAt: '2026-12-05T10:00:00.000Z' };
    const served = servedPublishedActivity(USER, { published: tard, stored: veille }, at('2026-12-05T10:00:00.000Z'));
    expect(served?.expiresAt).toBe('2026-12-06T00:30:00.000Z');
    expect(servedPublishedActivity(USER, { published: tard, stored: veille }, at('2026-12-06T00:30:00.000Z'))).toBeNull();
  });
});
