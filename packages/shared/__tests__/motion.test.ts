import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { BLOOD_BUNDLE_FEATURES, BLOOD_BUNDLE_VERSION, isCurrentBloodBundle } from '../utils/blood-bundle';
import {
  MOTION_CONFIG,
  MOTION_MODES,
  motionClearedEventDataSchema,
  motionEmitterSettingsUpdateSchema,
  motionPersonSettingsUpdateSchema,
  motionReportSchema,
  motionSnapshotSchema,
  motionUpdatedEventDataSchema,
} from '../types/motion';
import { SERVER_EVENTS } from '../types/socketio-events';
import { motionReportVerdict, motionStep, servedMotion, type MotionRecord } from '../utils/motion';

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
  feature: 'device.motion',
  ...over,
});

const levels = (level: 'CLOSE' | 'BLOOD') => pair({ grantedByViewer: level, grantedByTarget: level });

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const at = (minutes: number, seconds = 0): string => new Date(Date.UTC(2026, 10, 30, 8, 0) + minutes * 60_000 + seconds * 1000).toISOString();
const step = (previous: MotionRecord | null, mode: (typeof MOTION_MODES)[number], minutes: number, since = minutes) =>
  motionStep(previous, { mode, since: at(since), at: at(minutes) });

describe('le mode de déplacement dans la matrice des cercles (#18742, TEL-06)', () => {
  it('au Sang, consentement de l\'émetteur — HORS du pacte du Sang : ni défaut actif, ni verrou, ni liste', () => {
    expect(RELATION_FEATURES).toContain('device.motion');
    expect(RELATION_FEATURE_MIN_LEVEL['device.motion']).toBe('BLOOD');
    expect(RELATION_EMITTER_CONSENT_FEATURES.has('device.motion')).toBe(true);
    expect(RELATION_CONSENT_FEATURES.has('device.motion')).toBe(true);
    expect(RELATION_LEVEL_DEFAULT_ON['device.motion']).toBeUndefined();
    expect(RELATION_BLOOD_LOCKED_FEATURES.has('device.motion')).toBe(false);
    expect(RELATION_BUNDLE_ONLY_FEATURES.has('device.motion')).toBe(false);
    expect(BLOOD_BUNDLE_FEATURES).not.toContain('device.motion');
    expect(RELATION_DIRECTED_FEATURES.has('device.motion')).toBe(false);
  });

  it('« au volant » (ACT-02, #18754) n\'est PAS une seconde feature : c\'est une présentation du mode automotive', () => {
    expect((RELATION_FEATURES as readonly string[]).filter((feature) => /driv|volant|focus/i.test(feature))).toEqual([]);
    expect(MOTION_MODES).toContain('automotive');
  });

  it('le pacte du Sang ne change pas de version : les accords existants restent valides (rétrocompatibilité)', () => {
    expect(BLOOD_BUNDLE_VERSION).toBe('2026-11-22');
    expect(isCurrentBloodBundle('2026-11-22')).toBe(true);
  });

  it('opt-in : seul un accord STOCKÉ par personne l\'ouvre au Sang — l\'accord au pacte ne l\'ouvre pas', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: null }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: null, bloodBundleAccepted: true }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: true }).allowed).toBe(true);
  });

  it('un retrait par personne ferme toujours, même après l\'accord au pacte (aucun verrou)', () => {
    expect(resolveEmitterConsent({ feature: 'device.motion', stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.motion', stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD' })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'device.motion', stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true })).not.toBe('granted');
  });

  it('un Proche ne reçoit rien, même avec un accord stocké', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('CLOSE'), storedConsent: true }).allowed).toBe(false);
  });

  it('deux comptes de l\'équipe sont Sang entre eux ; un ADMIN face à un utilisateur ne voit rien', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN' }), storedConsent: true }).allowed).toBe(true);
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ADMIN', targetRole: 'USER' }), storedConsent: true }).allowed).toBe(false);
  });
});

describe('le rapport de l\'appareil — corps strict', () => {
  it('accepte un mode connu et son début, rien d\'autre', () => {
    expect(motionReportSchema.safeParse({ mode: 'walking', since: at(0) }).success).toBe(true);
    expect(motionReportSchema.safeParse({ mode: 'running', since: at(0) }).success).toBe(false);
    expect(motionReportSchema.safeParse({ mode: 'walking', since: at(0), confidence: 'low' }).success).toBe(false);
    expect(motionReportSchema.safeParse({ mode: 'walking' }).success).toBe(false);
    expect(motionReportSchema.safeParse({ mode: 'automotive', since: 'hier' }).success).toBe(false);
  });

  it('refuse un début de plus de 24 h ou dans le futur', () => {
    expect(motionReportVerdict(at(-24 * 60), at(0))).toBe('accepted');
    expect(motionReportVerdict(at(-24 * 60 - 1), at(0))).toBe('too-old');
    expect(motionReportVerdict(at(6), at(0))).toBe('in-future');
  });

  it('les réglages : la coupure globale et l\'accord par personne, corps stricts', () => {
    expect(motionEmitterSettingsUpdateSchema.safeParse({ sharingEnabled: false }).success).toBe(true);
    expect(motionEmitterSettingsUpdateSchema.safeParse({ sharingEnabled: false, extra: 1 }).success).toBe(false);
    expect(motionPersonSettingsUpdateSchema.safeParse({ shared: true }).success).toBe(true);
    expect(motionPersonSettingsUpdateSchema.safeParse({}).success).toBe(false);
  });
});

describe('le dernier état, et ce qu\'un lecteur en lit', () => {
  it('un même mode garde son début ; un autre ouvre un état neuf, jamais avant le précédent ni après le rapport', () => {
    const walking = step(null, 'walking', 0, -10);
    expect(walking).toEqual({ mode: 'walking', since: at(-10), reportedAt: at(0) });
    const still = step(walking, 'walking', 20, 15);
    expect(still).toEqual({ mode: 'walking', since: at(-10), reportedAt: at(20) });
    expect(step(still, 'automotive', 25, -30)).toEqual({ mode: 'automotive', since: at(-10), reportedAt: at(25) });
    expect(step(still, 'automotive', 25, 40)).toEqual({ mode: 'automotive', since: at(25), reportedAt: at(25) });
  });

  it('un état périmé ne retient pas le début du suivant', () => {
    const old = step(null, 'walking', 0, 0);
    expect(step(old, 'walking', MOTION_CONFIG.movingTtlMinutes + 1, MOTION_CONFIG.movingTtlMinutes)).toEqual({
      mode: 'walking', since: at(MOTION_CONFIG.movingTtlMinutes), reportedAt: at(MOTION_CONFIG.movingTtlMinutes + 1),
    });
  });

  it('un rapport hors d\'ordre ne réécrit rien', () => {
    const record: MotionRecord = { mode: 'cycling', since: at(0), reportedAt: at(10) };
    expect(motionStep(record, { mode: 'walking', since: at(5), at: at(9) })).toBe(record);
  });

  it('le début est arrondi à la minute ; l\'état en mouvement expire 30 min après le dernier rapport', () => {
    const served = servedMotion(USER, { mode: 'automotive', since: at(0, 42), reportedAt: at(3, 10) }, at(4));
    expect(served).toEqual({ userId: USER, mode: 'automotive', since: at(0), expiresAt: at(4 + 30) });
  });

  it('immobile, il tient 6 h ; passé sa durée, il n\'est plus servi', () => {
    const record: MotionRecord = { mode: 'stationary', since: at(0), reportedAt: at(0) };
    expect(servedMotion(USER, record, at(1))?.expiresAt).toBe(at(6 * 60));
    expect(servedMotion(USER, record, at(6 * 60))).toBeNull();
    expect(servedMotion(USER, { mode: 'transit', since: at(0), reportedAt: at(0) }, at(30))).toBeNull();
    expect(servedMotion(USER, null, at(0))).toBeNull();
  });
});

describe('le contrat de fil', () => {
  it('motion:updated et motion:cleared, dans user:<lecteur>', () => {
    expect(SERVER_EVENTS.MOTION_UPDATED).toBe('motion:updated');
    expect(SERVER_EVENTS.MOTION_CLEARED).toBe('motion:cleared');
    const state = { userId: USER, mode: 'automotive', since: at(0), expiresAt: at(30) };
    expect(motionUpdatedEventDataSchema.parse({ userId: USER, state })).toEqual({ userId: USER, state });
    expect(motionClearedEventDataSchema.parse({ userId: USER })).toEqual({ userId: USER });
    expect(motionSnapshotSchema.parse({ items: [state] })).toEqual({ items: [state] });
  });

  it('le relais n\'écrit ni push, ni Notification, ni annonce SyncPill, ni journal', () => {
    const relay = readFileSync(join(__dirname, '../../../services/gateway/src/services/motion/motionRelay.ts'), 'utf8');
    expect(relay).not.toMatch(/notification|push|announcement|logger|console\./i);
  });
});
