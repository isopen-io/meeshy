import { describe, it, expect } from 'vitest';
import { PrivacyPreferenceSchema, PRIVACY_PREFERENCE_DEFAULTS } from '../privacy';

describe('PrivacyPreferenceSchema — `showProfileToPublic` (#14486)', () => {
  it('le schéma l’accepte sans le fabriquer : un document qui ne le porte pas ne le gagne pas', () => {
    expect(PrivacyPreferenceSchema.strict().parse({ showProfileToPublic: false }).showProfileToPublic).toBe(false);
    expect('showProfileToPublic' in PrivacyPreferenceSchema.parse({})).toBe(false);
    expect('showProfileToPublic' in PRIVACY_PREFERENCE_DEFAULTS).toBe(false);
  });
});
