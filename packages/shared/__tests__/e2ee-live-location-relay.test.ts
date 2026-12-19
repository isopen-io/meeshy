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
  E2EE_RELAY_FEATURES,
  e2eeLiveLocationPointRequestSchema,
  e2eeLiveLocationPointSocketPayloadSchema,
} from '../types/e2ee-live-location-relay';

const BOB = 'b2'.repeat(12);

const request = (overrides: Record<string, unknown> = {}) => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  body: 'cG9pbnQ=',
  recipients: [{ userId: BOB, deviceId: 1, registrationId: 201 }],
  ...overrides,
});

describe('un point de position chiffré', () => {
  it('admet un corps et la liste de ses appareils, sans appareil exclu par défaut', () => {
    const parsed = e2eeLiveLocationPointRequestSchema.parse(request());

    expect(parsed.unapprovedOwnDevices).toEqual([]);
    expect(parsed.recipients).toHaveLength(1);
  });

  it('borne le corps : exactement la borne passe, un caractère de plus non', () => {
    const fits = 'A'.repeat(E2EE_LIVE_LOCATION_POINT_BODY_MAX);
    const over = 'A'.repeat(E2EE_LIVE_LOCATION_POINT_BODY_MAX + 4);

    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: fits })).success).toBe(true);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: over })).success).toBe(false);
    expect(e2eeLiveLocationPointRequestSchema.safeParse(request({ body: 'pas du base64!' })).success).toBe(false);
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
