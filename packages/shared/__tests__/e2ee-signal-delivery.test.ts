/**
 * LA REMISE TRANSITOIRE D'UN SIGNAL CHIFFRÉ (#24660, lot 2) : un point de position
 * en direct se remet en temps réel sans être rangé, ne réveille personne, et son
 * corps tient sous une borne. Un envoi qui ne dit rien reste `stored`, comme avant.
 */
import { describe, expect, it } from 'vitest';

import { LIBSIGNAL_PROTOCOL } from '../types/e2ee-directory.js';
import {
  E2EE_TRANSIENT_SIGNAL_BODY_MAX,
  e2eeSignalRelayRequestSchema,
  e2eeSignalSocketPayloadSchema,
  transientSignalRefusal,
} from '../types/e2ee-signals.js';

const envelope = (body = 'b3BhcXVl') => ({ userId: 'b2'.repeat(12), deviceId: 1, registrationId: 201, type: 2, body });

const raw = (overrides: Record<string, unknown> = {}) => ({
  protocol: LIBSIGNAL_PROTOCOL,
  senderDeviceId: 1,
  envelopes: [envelope()],
  ...overrides,
});

const parsed = (overrides: Record<string, unknown> = {}) => e2eeSignalRelayRequestSchema.parse(raw(overrides));

describe('le mode de remise d’un signal', () => {
  it('un envoi qui ne le dit pas est RANGÉ, comme avant #24660', () => {
    expect(parsed().delivery).toBe('stored');
  });

  it('un envoi transitoire le dit, par la route comme par la socket', () => {
    expect(parsed({ delivery: 'transient' }).delivery).toBe('transient');
    expect(e2eeSignalSocketPayloadSchema.parse({ ...raw({ delivery: 'transient' }), conversationId: 'f6'.repeat(12) }).delivery).toBe('transient');
  });

  it('un mode inconnu rend l’envoi invalide, jamais rangé par défaut', () => {
    expect(e2eeSignalRelayRequestSchema.safeParse(raw({ delivery: 'ephemeral' })).success).toBe(false);
  });
});

describe('ce qu’un envoi transitoire n’a pas le droit de porter', () => {
  it('un réveil : un point serait périmé à son arrivée', () => {
    expect(transientSignalRefusal(parsed({ delivery: 'transient', wake: true }))).toBe('wake');
  });

  it('un corps au-delà de la borne, et la borne elle-même passe', () => {
    const at = 'A'.repeat(E2EE_TRANSIENT_SIGNAL_BODY_MAX);
    expect(transientSignalRefusal(parsed({ delivery: 'transient', envelopes: [envelope(at)] }))).toBeNull();
    expect(transientSignalRefusal(parsed({ delivery: 'transient', envelopes: [envelope(), envelope(`${at}A`)] }))).toBe('body');
  });

  it('un envoi rangé garde ses droits : réveil et corps long', () => {
    const long = 'A'.repeat(E2EE_TRANSIENT_SIGNAL_BODY_MAX + 4);
    expect(transientSignalRefusal(parsed({ wake: true, envelopes: [envelope(long)] }))).toBeNull();
  });
});
