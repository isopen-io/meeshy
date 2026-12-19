/**
 * Le contrat du canal des points de position chiffrés (#24660, lot 2) : un corps
 * borné, une liste d'appareils bornée, et la charge socket qui ajoute la
 * conversation.
 */
import { describe, expect, it } from 'vitest';
import { LIBSIGNAL_PROTOCOL } from '../types/e2ee-directory';
import {
  E2EE_LIVE_LOCATION_POINT_BODY_MAX,
  E2EE_LIVE_LOCATION_POINT_RECIPIENTS_MAX,
  E2EE_LIVE_LOCATION_POINT_SEALED_BYTES,
  E2EE_LIVE_LOCATION_POINT_VERSION_BYTE,
  E2EE_RELAY_FEATURES,
  e2eeLiveLocationPointRequestSchema,
  e2eeLiveLocationPointSocketPayloadSchema,
} from '../types/e2ee-live-location-relay';

const BOB = 'b2'.repeat(12);

/** Un corps scellé de `length` octets, dont le premier est `version` (622 octets = la mesure libsignal). */
const sealed = (length = 622, version = E2EE_LIVE_LOCATION_POINT_VERSION_BYTE) =>
  Buffer.from([version, ...Array.from({ length: length - 1 }, (_, index) => (index * 37) % 256)]).toString('base64');

const request = (overrides: Record<string, unknown> = {}) => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  body: sealed(),
  recipients: [{ userId: BOB, deviceId: 1, registrationId: 201 }],
  ...overrides,
});

describe('un point de position chiffré', () => {
  it('admet un corps et la liste de ses appareils, sans appareil exclu par défaut', () => {
    const parsed = e2eeLiveLocationPointRequestSchema.parse(request());

    expect(parsed.unapprovedOwnDevices).toEqual([]);
    expect(parsed.recipients).toHaveLength(1);
  });

  it("n'admet qu'un SenderKeyMessage scellé à la taille du palier, bornes comprises", () => {
    const { min, max } = E2EE_LIVE_LOCATION_POINT_SEALED_BYTES;
    const admits = (body: string) => e2eeLiveLocationPointRequestSchema.safeParse(request({ body })).success;

    expect([admits(sealed(min)), admits(sealed(max))]).toEqual([true, true]);
    expect([admits(sealed(min - 1)), admits(sealed(max + 1))]).toEqual([false, false]);
  });

  it('refuse une position en clair encodée en base64 : le repli silencieux en clair ne passe pas', () => {
    const cleartext = Buffer.from('{"lat":48.85,"lng":2.35}').toString('base64');
    const paddedCleartext = Buffer.from(JSON.stringify({ lat: 48.85, lng: 2.35 }).padEnd(622, ' ')).toString('base64');

    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: cleartext })).success).toBe(false);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: paddedCleartext })).success).toBe(false);
  });

  it("refuse un corps à la bonne taille dont l'octet de version n'est pas celui d'un SenderKeyMessage", () => {
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: sealed(622, 0x32) })).success).toBe(false);
  });

  it("refuse un base64 mal formé et tient la borne de caractères au-dessus du plus long corps scellé", () => {
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: 'pas du base64!' })).success).toBe(false);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: sealed().slice(0, -1) })).success).toBe(false);
    expect(sealed().endsWith('==')).toBe(true);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: `${sealed().slice(0, -3)}===` })).success).toBe(false);
    expect(sealed(E2EE_LIVE_LOCATION_POINT_SEALED_BYTES.max).length).toBeLessThanOrEqual(E2EE_LIVE_LOCATION_POINT_BODY_MAX);
  });

  it('borne la liste des appareils et refuse une liste vide', () => {
    const many = Array.from({ length: E2EE_LIVE_LOCATION_POINT_RECIPIENTS_MAX + 1 }, (_, index) => ({
      userId: BOB,
      deviceId: index + 1,
      registrationId: 201,
    }));

    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ recipients: many })).success).toBe(false);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ recipients: [] })).success).toBe(false);
  });

  it('ne porte que des champs opaques : un champ en clair glissé dans la charge est retiré', () => {
    const parsed = e2eeLiveLocationPointRequestSchema.parse(request({ latitude: 48.8566, kind: 'liveLocation.point' }));

    expect(parsed).not.toHaveProperty('latitude');
    expect(parsed).not.toHaveProperty('kind');
  });

  it('la charge socket exige la conversation', () => {
    expect(e2eeLiveLocationPointSocketPayloadSchema.safeParse(request()).success).toBe(false);
    expect(e2eeLiveLocationPointSocketPayloadSchema.safeParse(request({ conversationId: 'f6'.repeat(12) })).success).toBe(true);
  });

  it('le relais déclare savoir porter les points', () => {
    expect(E2EE_RELAY_FEATURES).toEqual({ liveLocationPoints: 1 });
  });
});
