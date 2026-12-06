import { describe, expect, it } from 'vitest';
import { RELATION_CONSENT_FEATURES, RELATION_FEATURE_MIN_LEVEL, RELATION_FEATURES } from '../utils/relation-levels';
import { resolveRelationAccess, type RelationAccessInput } from '../utils/relation-access';
import {
  SOS_CONFIG,
  sosAckSchema,
  sosAckReceivedEventDataSchema,
  sosEndedEventDataSchema,
  sosEndSchema,
  sosPositionUpdateSchema,
  sosSettingsUpdateSchema,
  sosSnapshotSchema,
  sosStartedEventDataSchema,
  sosTriggerSchema,
} from '../types/sos';
import { SERVER_EVENTS } from '../types/socketio-events';
import {
  emergencyNumberFor,
  isSosLive,
  servedSos,
  sosAckStep,
  sosEmergencyNumberDue,
  sosEscalationDue,
  sosExpiresAt,
  sosOwnState,
  sosPositionStep,
  type SosRecord,
} from '../utils/sos';

const A = '6400000000000000000000a1';
const B = '6400000000000000000000b1';
const C = '6400000000000000000000c1';
const T0 = '2026-12-05T10:00:00.000Z';
const at = (seconds: number): string => new Date(Date.parse(T0) + seconds * 1000).toISOString();

const record = (overrides: Partial<SosRecord> = {}): SosRecord => ({
  startedAt: T0,
  discreet: false,
  position: null,
  battery: null,
  acks: [],
  escalatedAt: null,
  emergencyNumberAnnouncedAt: null,
  ...overrides,
});

const law = (overrides: Partial<RelationAccessInput>): RelationAccessInput => ({
  viewerId: B,
  targetId: A,
  grantedByViewer: 'PUBLIC',
  grantedByTarget: 'PUBLIC',
  sharesCommunity: false,
  blockedEitherWay: false,
  viewerMinor: 'adult',
  targetMinor: 'adult',
  viewerRole: 'USER',
  targetRole: 'USER',
  feature: 'safety.sos',
  consent: 'unknown',
  ...overrides,
});

describe('SOS — la matrice des cercles', () => {
  it('le SOS part au Sang, l’escalade au Proche, sans consentement stocké : déclencher EST l’accord', () => {
    expect(RELATION_FEATURES).toContain('safety.sos');
    expect(RELATION_FEATURES).toContain('safety.sos.escalation');
    expect(RELATION_FEATURE_MIN_LEVEL['safety.sos']).toBe('BLOOD');
    expect(RELATION_FEATURE_MIN_LEVEL['safety.sos.escalation']).toBe('CLOSE');
    expect(RELATION_CONSENT_FEATURES.has('safety.sos')).toBe(false);
    expect(RELATION_CONSENT_FEATURES.has('safety.sos.escalation')).toBe(false);
  });

  it('un Proche ne reçoit pas le SOS direct, un Sang le reçoit', () => {
    expect(resolveRelationAccess(law({ grantedByViewer: 'CLOSE', grantedByTarget: 'CLOSE' })).allowed).toBe(false);
    expect(resolveRelationAccess(law({ grantedByViewer: 'BLOOD', grantedByTarget: 'BLOOD' })).allowed).toBe(true);
  });

  it('un Ami n’est jamais une escalade, un Proche peut l’être', () => {
    expect(resolveRelationAccess(law({ feature: 'safety.sos.escalation', grantedByViewer: 'FRIEND', grantedByTarget: 'FRIEND' })).allowed).toBe(false);
    expect(resolveRelationAccess(law({ feature: 'safety.sos.escalation', grantedByViewer: 'CLOSE', grantedByTarget: 'CLOSE' })).allowed).toBe(true);
  });

  it('entre deux comptes de l’équipe, le SOS passe comme entre Sangs (#16623), et le blocage le coupe', () => {
    expect(resolveRelationAccess(law({ viewerRole: 'ANALYST', targetRole: 'MODERATOR' })).allowed).toBe(true);
    expect(resolveRelationAccess(law({ grantedByViewer: 'BLOOD', grantedByTarget: 'BLOOD', blockedEitherWay: true })).allowed).toBe(false);
  });
});

describe('SOS — l’épisode', () => {
  it('vit une heure à partir de son déclenchement', () => {
    expect(SOS_CONFIG.liveMinutes).toBe(60);
    expect(sosExpiresAt(record())).toBe(at(3600));
    expect(isSosLive(record(), at(3599))).toBe(true);
    expect(isSosLive(record(), at(3600))).toBe(false);
    expect(isSosLive(null, at(0))).toBe(false);
  });

  it('« J’arrive » l’emporte sur « Je l’ai vu », jamais l’inverse', () => {
    const seen = sosAckStep(record(), { userId: B, kind: 'seen', at: at(10) });
    expect(seen.changed).toBe(true);
    expect(seen.record.acks).toEqual([{ userId: B, kind: 'seen', at: at(10) }]);
    const coming = sosAckStep(seen.record, { userId: B, kind: 'coming', at: at(20) });
    expect(coming.record.acks).toEqual([{ userId: B, kind: 'coming', at: at(20) }]);
    const back = sosAckStep(coming.record, { userId: B, kind: 'seen', at: at(30) });
    expect(back.changed).toBe(false);
    expect(back.record).toBe(coming.record);
    expect(sosAckStep(coming.record, { userId: B, kind: 'coming', at: at(40) }).changed).toBe(false);
  });

  it('escalade aux Proches désignés après 2 min sans aucun accusé, une seule fois', () => {
    expect(SOS_CONFIG.escalateAfterSec).toBe(120);
    expect(sosEscalationDue(record(), at(119))).toBe(false);
    expect(sosEscalationDue(record(), at(120))).toBe(true);
    expect(sosEscalationDue(record({ acks: [{ userId: B, kind: 'seen', at: at(5) }] }), at(300))).toBe(false);
    expect(sosEscalationDue(record({ escalatedAt: at(120) }), at(300))).toBe(false);
  });

  it('propose le numéro d’urgence après 5 min sans accusé, une seule fois', () => {
    expect(SOS_CONFIG.emergencyNumberAfterSec).toBe(300);
    expect(sosEmergencyNumberDue(record(), at(299))).toBe(false);
    expect(sosEmergencyNumberDue(record(), at(300))).toBe(true);
    expect(sosEmergencyNumberDue(record({ acks: [{ userId: C, kind: 'seen', at: at(200) }] }), at(400))).toBe(false);
    expect(sosEmergencyNumberDue(record({ emergencyNumberAnnouncedAt: at(300) }), at(400))).toBe(false);
  });

  it('une position plus ancienne que la dernière, ou dans le futur, ne remplace rien', () => {
    const first = { latitude: 48.85, longitude: 2.35, recordedAt: at(10) };
    const step = sosPositionStep(record(), first, at(11));
    expect(step.changed).toBe(true);
    expect(step.record.position).toEqual(first);
    expect(sosPositionStep(step.record, { ...first, recordedAt: at(5) }, at(12)).changed).toBe(false);
    expect(sosPositionStep(step.record, { ...first, recordedAt: at(400) }, at(12)).changed).toBe(false);
  });
});

describe('SOS — ce que chacun voit', () => {
  const acks = [
    { userId: B, kind: 'seen' as const, at: at(10) },
    { userId: C, kind: 'coming' as const, at: at(20) },
  ];

  it('un lecteur voit les COMPTES d’accusés et le sien, jamais l’identité des autres lecteurs', () => {
    const served = servedSos({ userId: A, readerId: B, via: 'blood', record: record({ acks, discreet: true }) });
    expect(served).toEqual({
      userId: A,
      startedAt: T0,
      expiresAt: at(3600),
      discreet: true,
      via: 'blood',
      seenCount: 2,
      comingCount: 1,
      myAck: 'seen',
      escalated: false,
    });
    expect(JSON.stringify(served)).not.toContain(C);
  });

  it('la personne en SOS voit qui a vu et qui arrive, et quand le numéro d’urgence est proposé', () => {
    expect(sosOwnState(record({ acks, escalatedAt: at(120) }))).toMatchObject({ startedAt: T0, expiresAt: at(3600), acks, escalated: true, emergencyNumberDueAt: null });
    expect(sosOwnState(record()).emergencyNumberDueAt).toBe(at(300));
  });

  it('le numéro d’urgence suit le pays, 112 par défaut', () => {
    expect(emergencyNumberFor('US')).toBe('911');
    expect(emergencyNumberFor('ca')).toBe('911');
    expect(emergencyNumberFor('GB')).toBe('999');
    expect(emergencyNumberFor('AU')).toBe('000');
    expect(emergencyNumberFor('FR')).toBe('112');
    expect(emergencyNumberFor(null)).toBe('112');
    expect(emergencyNumberFor('ZZ')).toBe('112');
  });
});

describe('SOS — le fil', () => {
  it('le déclenchement ne porte que le discret, la position et la batterie, et rien d’autre', () => {
    expect(sosTriggerSchema.safeParse({}).success).toBe(true);
    expect(sosTriggerSchema.safeParse({ discreet: true, position: { latitude: 48.8, longitude: 2.3, recordedAt: T0 }, battery: { level: 12, charging: false } }).success).toBe(true);
    expect(sosTriggerSchema.safeParse({ message: 'au secours' }).success).toBe(false);
    expect(sosTriggerSchema.safeParse({ position: { latitude: 91, longitude: 0, recordedAt: T0 } }).success).toBe(false);
    expect(sosPositionUpdateSchema.safeParse({ position: { latitude: 1, longitude: 1, accuracy: 12, recordedAt: T0 } }).success).toBe(true);
  });

  it('l’accusé dit « vu » ou « j’arrive », la fin peut porter le code', () => {
    expect(sosAckSchema.safeParse({ kind: 'seen' }).success).toBe(true);
    expect(sosAckSchema.safeParse({ kind: 'coming' }).success).toBe(true);
    expect(sosAckSchema.safeParse({ kind: 'maybe' }).success).toBe(false);
    expect(sosEndSchema.safeParse({}).success).toBe(true);
    expect(sosEndSchema.safeParse({ code: '123456' }).success).toBe(true);
    expect(sosEndSchema.safeParse({ code: '1234' }).success).toBe(false);
    expect(sosEndSchema.safeParse({ code: '12' }).success).toBe(false);
  });

  it('les réglages : au plus dix Proches désignés, un code de 6 à 8 chiffres ou son retrait, le code en cours pour l’affaiblir', () => {
    expect(sosSettingsUpdateSchema.safeParse({ escalationUserIds: [B, C] }).success).toBe(true);
    expect(sosSettingsUpdateSchema.safeParse({ escalationUserIds: Array.from({ length: 11 }, (_, i) => `64000000000000000000${String(i).padStart(4, '0')}`) }).success).toBe(false);
    expect(sosSettingsUpdateSchema.safeParse({ cancelCode: '004242' }).success).toBe(true);
    expect(sosSettingsUpdateSchema.safeParse({ cancelCode: '0042' }).success).toBe(false);
    expect(sosSettingsUpdateSchema.safeParse({ cancelCode: null, currentCode: '004242' }).success).toBe(true);
    expect(sosSettingsUpdateSchema.safeParse({ cancelCode: 'abcd' }).success).toBe(false);
    expect(sosSettingsUpdateSchema.safeParse({ cancelCode: null }).success).toBe(true);
  });

  it('les événements descendants tolèrent une raison inconnue', () => {
    expect(SERVER_EVENTS.SOS_STARTED).toBe('sos:started');
    expect(SERVER_EVENTS.SOS_UPDATED).toBe('sos:updated');
    expect(SERVER_EVENTS.SOS_ENDED).toBe('sos:ended');
    expect(SERVER_EVENTS.SOS_ACK_RECEIVED).toBe('sos:ack-received');
    expect(sosEndedEventDataSchema.parse({ userId: A, reason: 'nouvelle' }).reason).toBe('withdrawn');
    const state = servedSos({ userId: A, readerId: B, via: 'escalation', record: record() });
    expect(sosStartedEventDataSchema.safeParse({ userId: A, state }).success).toBe(true);
    expect(sosSnapshotSchema.safeParse({ items: [state] }).success).toBe(true);
    expect(sosAckReceivedEventDataSchema.safeParse({ userId: B, kind: 'coming', at: at(5) }).success).toBe(true);
  });
});
