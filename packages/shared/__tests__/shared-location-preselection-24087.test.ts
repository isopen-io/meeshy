import { describe, expect, it } from 'vitest';
import {
  SHARED_LOCATION_DEFAULT_PRECISION,
  SHARED_LOCATION_SHARE_ORIGINS,
  preselectedSharedLocationPrecision,
  sharedLocationStartPayloadSchema,
} from '../types/shared-location';

describe('la précision présélectionnée selon l’origine du partage (#24087)', () => {
  it('répondre à une demande présélectionne la position exacte', () => {
    expect(preselectedSharedLocationPrecision('request')).toBe('exact');
  });

  it('un partage spontané garde la ville', () => {
    expect(preselectedSharedLocationPrecision('spontaneous')).toBe('city');
    expect(preselectedSharedLocationPrecision('spontaneous')).toBe(SHARED_LOCATION_DEFAULT_PRECISION);
  });

  it('ne connaît que deux origines', () => {
    expect([...SHARED_LOCATION_SHARE_ORIGINS]).toEqual(['spontaneous', 'request']);
  });

  it('ne touche pas au repli du serveur : une précision absente reste absente de la charge, donc la ville', () => {
    const parsed = sharedLocationStartPayloadSchema.parse({
      recipients: [{ userId: 'bbbbbbbbbbbbbbbbbbbbbbbb' }],
      durationMinutes: 60,
      position: { latitude: 48.8566, longitude: 2.3522 },
    });
    expect(parsed.recipients[0]?.precision).toBeUndefined();
    expect(SHARED_LOCATION_DEFAULT_PRECISION).toBe('city');
  });
});
