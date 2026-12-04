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
  CIRCLE_SIGNAL_CLEARED_PUSH_TYPE,
  CIRCLE_SIGNAL_PUSH_TYPE,
  UNWELL_CONFIG,
  UNWELL_CONSENT_MINIMUM_AGE,
  UNWELL_CONSENT_VERSION,
  unwellClearedEventDataSchema,
  unwellConsentUpdateSchema,
  unwellDeclareSchema,
  unwellDeclaredEventDataSchema,
  unwellPersonSettingsUpdateSchema,
  unwellSnapshotSchema,
} from '../types/unwell';
import { SERVER_EVENTS } from '../types/socketio-events';
import { isUnwellConsentCurrent, servedUnwell, unwellAnnouncementOf, unwellPushStep } from '../utils/unwell';
import { notificationString } from '../utils/notification-strings';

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
  feature: 'health.unwell',
  ...over,
});

const levels = (level: 'CLOSE' | 'BLOOD') => pair({ grantedByViewer: level, grantedByTarget: level });

const USER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const at = (minutes: number, seconds = 0): string => new Date(Date.UTC(2026, 10, 30, 14, 0) + minutes * 60_000 + seconds * 1000).toISOString();

describe('le malaise déclaré dans la matrice des cercles (#18749, SAN-02)', () => {
  it('Sang, consentement de l\'émetteur, actif par défaut au Sang — ni verrouillé, ni dans le pacte, ni « rituel seulement »', () => {
    expect(RELATION_FEATURES).toContain('health.unwell');
    expect(RELATION_FEATURE_MIN_LEVEL['health.unwell']).toBe('BLOOD');
    expect(RELATION_EMITTER_CONSENT_FEATURES.has('health.unwell')).toBe(true);
    expect(RELATION_CONSENT_FEATURES.has('health.unwell')).toBe(true);
    expect(RELATION_LEVEL_DEFAULT_ON['health.unwell']).toBe('BLOOD');
    expect(RELATION_BLOOD_LOCKED_FEATURES.has('health.unwell')).toBe(false);
    expect(RELATION_BUNDLE_ONLY_FEATURES.has('health.unwell')).toBe(false);
    expect(BLOOD_BUNDLE_FEATURES).not.toContain('health.unwell');
    expect(BLOOD_BUNDLE_VERSION).toBe('2026-11-22');
    expect(RELATION_DIRECTED_FEATURES.has('health.unwell')).toBe(false);
  });

  it('l\'accord global est une garde LÉGALE : oubliée ou absente, rien ne s\'ouvre, même un accord stocké au Sang', () => {
    expect(resolveEmitterConsent({ feature: 'health.unwell', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD' })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'health.unwell', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: true })).toBe('refused');
  });

  it('sous l\'accord global, chaque Sang est servi par défaut et peut être exclu ; l\'accord au palier ne lève pas l\'exclusion', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: null, legallyBlocked: false }).allowed).toBe(true);
    expect(resolveRelationAccessWithStoredConsent({ ...levels('BLOOD'), storedConsent: false, legallyBlocked: false }).allowed).toBe(false);
    expect(resolveEmitterConsent({ feature: 'health.unwell', stored: false, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', bloodBundleAccepted: true, legallyBlocked: false })).toBe('refused');
  });

  it('un Proche ne reçoit rien, même avec un accord stocké', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...levels('CLOSE'), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });

  it('C7 — un émetteur mineur protégé : le défaut ne vaut pas, seul un accord stocké ouvre', () => {
    expect(resolveEmitterConsent({ feature: 'health.unwell', stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', emitterMinor: true, legallyBlocked: false })).toBe('refused');
    expect(resolveEmitterConsent({ feature: 'health.unwell', stored: true, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', emitterMinor: true, legallyBlocked: false })).toBe('granted');
  });

  it('un administrateur face à un utilisateur : rien', () => {
    expect(resolveRelationAccessWithStoredConsent({ ...pair({ viewerRole: 'ADMIN', targetRole: 'USER' }), storedConsent: true, legallyBlocked: false }).allowed).toBe(false);
  });
});

describe('G2 — entre collègues de l\'équipe sans lien réel, rien de ma santé ne part par défaut', () => {
  it.each(['health.fall', 'health.unwell'] as const)('%s : le défaut se juge sur le lien RÉEL, jamais sur le niveau d\'équipe', (feature) => {
    expect(resolveEmitterConsent({ feature, stored: null, effectiveLevel: 'BLOOD', realLevel: 'PUBLIC', legallyBlocked: false })).toBe('refused');
    expect(resolveEmitterConsent({ feature, stored: true, effectiveLevel: 'BLOOD', realLevel: 'PUBLIC', legallyBlocked: false })).toBe('granted');
    expect(resolveEmitterConsent({ feature, stored: null, effectiveLevel: 'BLOOD', realLevel: 'BLOOD', legallyBlocked: false })).toBe('granted');
  });

  it.each(['health.fall', 'health.unwell'] as const)('%s : ANALYST → ADMIN sans lien, servi par un accord stocké seulement', (feature) => {
    const team = { ...pair({ viewerRole: 'ANALYST', targetRole: 'ADMIN', feature }), legallyBlocked: false };
    expect(resolveRelationAccessWithStoredConsent({ ...team, storedConsent: null }).allowed).toBe(false);
    expect(resolveRelationAccessWithStoredConsent({ ...team, storedConsent: true }).allowed).toBe(true);
  });

  it('une feature SANS garde légale garde le défaut d\'équipe (#16623 inchangé)', () => {
    expect(resolveEmitterConsent({ feature: 'device.call', stored: null, effectiveLevel: 'BLOOD', realLevel: 'PUBLIC' })).toBe('granted');
  });
});

describe('le contrat du fil', () => {
  it('la déclaration est un état fermé, sans texte libre', () => {
    expect(unwellDeclareSchema.safeParse({ state: 'unwell' }).success).toBe(true);
    expect(unwellDeclareSchema.safeParse({ state: 'unwell', note: 'migraine' }).success).toBe(false);
    expect(unwellDeclareSchema.safeParse({ state: 'better' }).success).toBe(false);
    expect(unwellDeclareSchema.safeParse({}).success).toBe(false);
  });

  it('l\'accord global : versionné, la version courante seule vaut ; retrait sans version', () => {
    expect(UNWELL_CONSENT_VERSION).toBe('2026-11-30');
    expect(UNWELL_CONSENT_MINIMUM_AGE).toBe(15);
    expect(unwellConsentUpdateSchema.safeParse({ consented: true, version: UNWELL_CONSENT_VERSION }).success).toBe(true);
    expect(unwellConsentUpdateSchema.safeParse({ consented: false }).success).toBe(true);
    expect(unwellConsentUpdateSchema.safeParse({ consented: true }).success).toBe(false);
    const consentedAt = new Date('2026-11-30T09:00:00.000Z');
    expect(isUnwellConsentCurrent({ consentedAt, version: UNWELL_CONSENT_VERSION })).toBe(true);
    expect(isUnwellConsentCurrent({ consentedAt, version: '2026-01-01' })).toBe(false);
    expect(isUnwellConsentCurrent({ consentedAt: null, version: UNWELL_CONSENT_VERSION })).toBe(false);
    expect(unwellPersonSettingsUpdateSchema.safeParse({ shared: false }).success).toBe(true);
    expect(unwellPersonSettingsUpdateSchema.safeParse({ shared: false, extra: 1 }).success).toBe(false);
  });

  it('nomme ses deux événements, au format entity:action-word', () => {
    expect(SERVER_EVENTS.UNWELL_DECLARED).toBe('unwell:declared');
    expect(SERVER_EVENTS.UNWELL_CLEARED).toBe('unwell:cleared');
  });

  it('un client plus ancien tolère une annonce et une raison inconnues', () => {
    const state = { userId: USER, since: at(10), expiresAt: at(730) };
    expect(unwellDeclaredEventDataSchema.parse({ userId: USER, state, announcement: { kind: 'future', at: at(10) } })).toEqual({ userId: USER, state, announcement: undefined });
    expect(unwellClearedEventDataSchema.parse({ userId: USER, reason: 'future' })).toEqual({ userId: USER, reason: undefined });
    expect(unwellClearedEventDataSchema.parse({ userId: USER, reason: 'better' })).toEqual({ userId: USER, reason: 'better' });
    expect(unwellSnapshotSchema.parse({ items: [state] })).toEqual({ items: [state] });
  });
});

describe('l\'état servi', () => {
  it('le début tronqué à la minute, l\'expiration au plus 12 h après la déclaration ; rien après', () => {
    expect(UNWELL_CONFIG.stateTtlMinutes).toBe(720);
    const record = { declaredAt: at(10, 42) };
    expect(servedUnwell(USER, record, at(11))).toEqual({ userId: USER, since: at(10), expiresAt: at(731) });
    expect(servedUnwell(USER, record, at(730, 41))).not.toBeNull();
    expect(servedUnwell(USER, record, at(731))).toBeNull();
    expect(servedUnwell(USER, null, at(11))).toBeNull();
    expect(unwellAnnouncementOf(record)).toEqual({ kind: 'declared', at: at(10) });
  });

  it('trois déclarations poussées par 24 h glissantes ; au-delà, l\'état se sert sans push', () => {
    expect(UNWELL_CONFIG.maxPushesPerDay).toBe(3);
    const first = unwellPushStep([], at(0));
    const second = unwellPushStep(first.openings, at(60));
    const third = unwellPushStep(second.openings, at(120));
    const fourth = unwellPushStep(third.openings, at(180));
    expect([first.push, second.push, third.push, fourth.push]).toEqual([true, true, true, false]);
    expect(unwellPushStep(fourth.openings, at(24 * 60 + 1)).push).toBe(false);
    expect(unwellPushStep(fourth.openings, at(24 * 60 + 121)).push).toBe(true);
  });
});

describe('ce qui traverse Apple et Google ne dit rien de la santé', () => {
  it('les types de push sont neutres', () => {
    expect(CIRCLE_SIGNAL_PUSH_TYPE).toBe('circle_signal');
    expect(CIRCLE_SIGNAL_CLEARED_PUSH_TYPE).toBe('circle_signal_cleared');
    for (const type of [CIRCLE_SIGNAL_PUSH_TYPE, CIRCLE_SIGNAL_CLEARED_PUSH_TYPE]) expect(type).not.toMatch(/unwell|sick|health|malaise/i);
  });

  it('« {nom} a besoin de toi » / « Ouvre Meeshy » dans les huit langues, sans aucun mot de santé', () => {
    const words = /malaise|mal\b|bien|unwell|sick|ill\b|well|health|santé|malest|enferm|doente|krank|unwohl|male\b|salute|مريض|صح|不舒服|健康|生病/i;
    for (const lang of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar', 'zh-Hans']) {
      const texts = [
        notificationString(lang, 'unwell.alertTitle', { actor: 'Awa' }),
        notificationString(lang, 'unwell.alertBody'),
        notificationString(lang, 'unwell.liftedTitle'),
        notificationString(lang, 'unwell.liftedBody', { actor: 'Awa' }),
      ];
      for (const text of texts) {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(words);
      }
      expect(texts[0]).toContain('Awa');
    }
    expect(notificationString('fr', 'unwell.alertTitle', { actor: 'Awa' })).toBe('Awa a besoin de toi');
    expect(notificationString('fr', 'unwell.alertBody')).toBe('Ouvre Meeshy');
    expect(notificationString('en', 'unwell.alertTitle', { actor: 'Awa' })).toBe('Awa needs you');
  });
});
