import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RELATION_BLOOD_LOCKED_FEATURES,
  RELATION_CONSENT_FEATURES,
  RELATION_DIRECTED_FEATURES,
  RELATION_EMITTER_CONSENT_FEATURES,
  RELATION_FEATURE_MIN_LEVEL,
  RELATION_FEATURES,
  RELATION_LEVEL_DEFAULT_ON,
} from '../utils/relation-levels';
import { resolveEmitterConsent, resolveRelationAccessWithStoredConsent } from '../utils/relation-emitter-consent';
import type { RelationAccessInput } from '../utils/relation-access';
import { BLOOD_BUNDLE_FEATURES } from '../utils/blood-bundle';
import {
  SLEEP_CONFIG,
  SLEEP_CONSENT_VERSION,
  sleepClearedEventDataSchema,
  sleepConsentUpdateSchema,
  sleepPersonSettingsUpdateSchema,
  sleepReportSchema,
  sleepSnapshotSchema,
  sleepUpdatedEventDataSchema,
} from '../types/sleep';
import { SERVER_EVENTS } from '../types/socketio-events';
import { isSleepConsentCurrent, servedSleep, sleepReportVerdict, sleepStep, type SleepRecord } from '../utils/sleep';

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
  feature: 'device.sleep',
  ...over,
});

const levels = (level: 'FRIEND' | 'CLOSE' | 'BLOOD') => pair({ grantedByViewer: level, grantedByTarget: level });

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const at = (minutes: number, seconds = 0): string => new Date(Date.UTC(2026, 10, 30, 0, 0) + minutes * 60_000 + seconds * 1000).toISOString();
const report = (previous: SleepRecord | null, state: 'asleep' | 'awake', minutes: number, options: { readonly since?: number; readonly source?: 'inferred' | 'manual' } = {}) =>
  sleepStep(previous, { state, since: at(options.since ?? minutes), source: options.source ?? 'inferred', at: at(minutes) });
const asleep = (over: Partial<SleepRecord> = {}): SleepRecord => ({ state: 'asleep', since: at(-60), source: 'inferred', reportedAt: at(-60), ...over });

describe('le sommeil déduit dans la matrice des cercles (#18740, TEL-04)', () => {
  it('dès Proche, consentement de l\'émetteur, jamais actif par défaut, ni verrouillé, ni dans la liste du Sang', () => {
    expect(RELATION_FEATURES).toContain('device.sleep');
    expect(RELATION_FEATURE_MIN_LEVEL['device.sleep']).toBe('CLOSE');
    expect(RELATION_EMITTER_CONSENT_FEATURES.has('device.sleep')).toBe(true);
    expect(RELATION_CONSENT_FEATURES.has('device.sleep')).toBe(true);
    expect(RELATION_LEVEL_DEFAULT_ON['device.sleep']).toBeUndefined();
    expect(RELATION_BLOOD_LOCKED_FEATURES.has('device.sleep')).toBe(false);
    expect(BLOOD_BUNDLE_FEATURES).not.toContain('device.sleep');
    expect(RELATION_DIRECTED_FEATURES.has('device.sleep')).toBe(false);
  });

  it('le sommeil mesuré (SAN-03) n\'est pas dans ce lot', () => {
    expect(RELATION_FEATURES as readonly string[]).not.toContain('health.sleep');
  });

  it('sous l\'accord global, seul un accord STOCKÉ ouvre — au Proche comme au Sang', () => {
    for (const level of ['CLOSE', 'BLOOD'] as const) {
      expect(resolveRelationAccessWithStoredConsent({ ...levels(level), storedConsent: null, legallyBlocked: false }).allowed).toBe(false);
      expect(resolveRelationAccessWithStoredConsent({ ...levels(level), storedConsent: true, legallyBlocked: false }).allowed).toBe(true);
      expect(resolveRelationAccessWithStoredConsent({ ...levels(level), storedConsent: false, legallyBlocked: false }).allowed).toBe(false);
    }
    expect(resolveRelationAccessWithStoredConsent({ ...levels('FRIEND'), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });

  it('l\'accord global est une garde LÉGALE : oubliée ou absente, rien ne s\'ouvre, même au Sang après l\'accord au palier', () => {
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: true })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: true, effectiveLevel: 'CLOSE', legallyBlocked: true })).toBe('refused');
  });

  it('entre Sangs, l\'accord au palier ne lève pas un refus donné à un Sang précis (pas de verrou)', () => {
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: false })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: false })).toBe('refused');
  });

  it('un émetteur mineur protégé : seul un accord stocké vaut', () => {
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: null, effectiveLevel: 'BLOOD', bloodBundleAccepted: true, emitterMinor: true, legallyBlocked: false })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.sleep', stored: true, effectiveLevel: 'BLOOD', emitterMinor: true, legallyBlocked: false })).toBe('granted');
  });

  it('entre deux comptes de l\'équipe (ANALYST → ADMIN), le niveau rendu est Sang (#16623), sous l\'accord ; un administrateur face à un utilisateur : rien', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), storedConsent: true, legallyBlocked: false }).allowed).toBe(true);
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), storedConsent: true, legallyBlocked: true }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), storedConsent: null, legallyBlocked: false }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ADMIN', targetRole: 'USER' }), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });
});

describe('sleepStep — l\'état que l\'appareil rapporte', () => {
  it('le premier rapport ouvre l\'état, sans réveil', () => {
    expect(report(null, 'asleep', 0, { since: -30 })).toEqual({ state: { state: 'asleep', since: at(-30), source: 'inferred', reportedAt: at(0) }, changed: true, woke: false, kept: false });
    expect(report(null, 'awake', 0).woke).toBe(false);
  });

  it('le passage de « dort » à « réveillé·e » est un réveil, daté par le rapport', () => {
    expect(report(asleep(), 'awake', 7 * 60 + 30, { since: 7 * 60 + 5 })).toEqual({
      state: { state: 'awake', since: at(7 * 60 + 5), source: 'inferred', reportedAt: at(7 * 60 + 30) },
      changed: true,
      woke: true,
      kept: false,
    });
  });

  it('un rappel du même état garde le début', () => {
    const step = report(asleep(), 'asleep', 120, { since: 100 });
    expect(step.state).toEqual({ state: 'asleep', since: at(-60), source: 'inferred', reportedAt: at(120) });
    expect(step.changed).toBe(false);
  });

  it('un début dans le futur ou avant l\'état précédent est ramené dans l\'intervalle', () => {
    expect(sleepStep(asleep(), { state: 'awake', since: at(500), source: 'inferred', at: at(400) }).state.since).toBe(at(400));
    expect(sleepStep(asleep(), { state: 'awake', since: at(-120), source: 'inferred', at: at(400) }).state.since).toBe(at(-60));
  });

  it('la correction manuelle l\'emporte sur l\'inférence pendant sa tenue, puis l\'inférence reprend', () => {
    const manual = report(asleep(), 'awake', 180, { source: 'manual' }).state;
    expect(manual.source).toBe('manual');
    expect(report(manual, 'asleep', 200)).toEqual({ state: manual, changed: false, woke: false, kept: true });
    const resumed = report(manual, 'asleep', 180 + SLEEP_CONFIG.manualHoldMinutes + 1);
    expect(resumed.state.state).toBe('asleep');
    expect(resumed.changed).toBe(true);
  });

  it('une nouvelle correction manuelle remplace la précédente', () => {
    const manual = report(asleep(), 'awake', 180, { source: 'manual' }).state;
    expect(report(manual, 'asleep', 190, { source: 'manual' }).state).toMatchObject({ state: 'asleep', source: 'manual' });
  });

  it('un état resté sans rappel au-delà de 16 h est un état neuf, sans réveil', () => {
    expect(SLEEP_CONFIG.stateTtlMinutes).toBeLessThanOrEqual(16 * 60);
    const step = report(asleep(), 'awake', SLEEP_CONFIG.stateTtlMinutes + 1);
    expect(step.woke).toBe(false);
    expect(step.state.since).toBe(at(SLEEP_CONFIG.stateTtlMinutes + 1));
  });

  it('un rapport plus ancien que le dernier ne recule rien', () => {
    const held = asleep({ reportedAt: at(50) });
    expect(report(held, 'awake', 10)).toEqual({ state: held, changed: false, woke: false, kept: true });
  });

  it('l\'âge d\'un rapport : ni dans le futur, ni plus vieux qu\'un jour', () => {
    expect(sleepReportVerdict(at(0), at(0))).toBe('accepted');
    expect(sleepReportVerdict(at(SLEEP_CONFIG.maxFutureSkewMinutes + 1), at(0))).toBe('in-future');
    expect(sleepReportVerdict(at(0), at(SLEEP_CONFIG.maxReportAgeMinutes + 1))).toBe('too-old');
  });
});

describe('servedSleep — ce qu\'un lecteur autorisé lit', () => {
  const awake = (): SleepRecord => ({ state: 'awake', since: at(7 * 60 + 7), source: 'inferred', reportedAt: at(7 * 60 + 9) });

  it('le début arrondi aux 5 minutes ; « réveillé·e depuis » s\'éteint au plus 12 h après', () => {
    expect(servedSleep(USER, awake(), at(8 * 60))).toEqual({ userId: USER, state: 'awake', since: at(7 * 60 + 5), source: 'inferred', expiresAt: at(7 * 60 + 5 + SLEEP_CONFIG.awakeServedMinutes) });
    expect(servedSleep(USER, awake(), at(7 * 60 + 6 + SLEEP_CONFIG.awakeServedMinutes))).toBeNull();
  });

  it('« dort » expire avec le rapport, arrondi au pas SUPÉRIEUR (jamais l\'instant exact du rapport)', () => {
    const record = asleep({ since: at(22 * 60 + 41), reportedAt: at(22 * 60 + 43) });
    expect(servedSleep(USER, record, at(23 * 60))).toEqual({ userId: USER, state: 'asleep', since: at(22 * 60 + 40), source: 'inferred', expiresAt: at(22 * 60 + 45 + SLEEP_CONFIG.stateTtlMinutes) });
  });

  it('la correction manuelle se dit manuelle', () => {
    expect(servedSleep(USER, { ...awake(), source: 'manual' }, at(8 * 60))?.source).toBe('manual');
  });

  it('rien d\'autre que l\'état, son début, sa source et son expiration ; rien d\'expiré', () => {
    expect(Object.keys(servedSleep(USER, awake(), at(8 * 60)) ?? {}).sort()).toEqual(['expiresAt', 'since', 'source', 'state', 'userId']);
    expect(servedSleep(USER, null, at(0))).toBeNull();
    expect(servedSleep(USER, asleep(), at(SLEEP_CONFIG.stateTtlMinutes))).toBeNull();
  });
});

describe('le contrat', () => {
  it('nomme ses deux événements', () => {
    expect(SERVER_EVENTS.SLEEP_UPDATED).toBe('sleep:updated');
    expect(SERVER_EVENTS.SLEEP_CLEARED).toBe('sleep:cleared');
  });

  it('le rapport est strict : un état, un début, une source — ni mesure, ni charge', () => {
    expect(sleepReportSchema.safeParse({ state: 'asleep', since: at(0), source: 'inferred' }).success).toBe(true);
    expect(sleepReportSchema.safeParse({ state: 'asleep', since: at(0), source: 'measured' }).success).toBe(false);
    expect(sleepReportSchema.safeParse({ state: 'asleep', since: at(0), source: 'manual', nightMinutes: 420 }).success).toBe(false);
    expect(sleepReportSchema.safeParse({ state: 'asleep', since: at(0), source: 'inferred', charging: true }).success).toBe(false);
    expect(sleepPersonSettingsUpdateSchema.safeParse({ shared: true }).success).toBe(true);
  });

  it('l\'accord global du sommeil : versionné, la version courante seule vaut', () => {
    expect(sleepConsentUpdateSchema.safeParse({ consented: true, version: SLEEP_CONSENT_VERSION }).success).toBe(true);
    expect(sleepConsentUpdateSchema.safeParse({ consented: false }).success).toBe(true);
    expect(isSleepConsentCurrent({ consentedAt: new Date(), version: SLEEP_CONSENT_VERSION })).toBe(true);
    expect(isSleepConsentCurrent({ consentedAt: new Date(), version: '2020-01-01' })).toBe(false);
    expect(isSleepConsentCurrent({ consentedAt: null, version: SLEEP_CONSENT_VERSION })).toBe(false);
  });

  it('un client plus ancien tolère une annonce et une source inconnues', () => {
    const state = { userId: USER, state: 'awake', since: at(0), source: 'futur', expiresAt: at(720) };
    const parsed = sleepUpdatedEventDataSchema.parse({ userId: USER, state, announcement: { kind: 'futur', at: at(1) } });
    expect(parsed.announcement).toBeUndefined();
    expect(parsed.state.source).toBe('inferred');
    expect(sleepClearedEventDataSchema.parse({ userId: USER })).toEqual({ userId: USER });
    expect(sleepSnapshotSchema.parse({ items: [] })).toEqual({ items: [] });
  });

  it('les fonctions du sommeil ne lisent jamais la batterie : c\'est l\'appareil qui déduit', () => {
    for (const file of ['../types/sleep.ts', '../utils/sleep.ts']) {
      expect(readFileSync(join(__dirname, file), 'utf8')).not.toMatch(/battery/i);
    }
  });
});
