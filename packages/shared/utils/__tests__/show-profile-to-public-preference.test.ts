import { describe, it, expect } from 'vitest';
import { showProfileToPublicEnabled } from '../show-profile-to-public-preference';

describe('showProfileToPublicEnabled — « Montrer mon profil au Public » (#14486)', () => {
  it('sans choix stocké : activé pour un majeur et pour un âge inconnu, désactivé pour un mineur déclaré', () => {
    expect(showProfileToPublicEnabled({ stored: undefined, ageClass: 'adult' })).toBe(true);
    expect(showProfileToPublicEnabled({ stored: undefined, ageClass: 'unknown' })).toBe(true);
    expect(showProfileToPublicEnabled({ stored: undefined, ageClass: 'minor' })).toBe(false);
  });

  it('le choix stocké l’emporte sur le défaut, dans les deux sens et à tout âge', () => {
    expect(showProfileToPublicEnabled({ stored: false, ageClass: 'adult' })).toBe(false);
    expect(showProfileToPublicEnabled({ stored: false, ageClass: 'unknown' })).toBe(false);
    expect(showProfileToPublicEnabled({ stored: true, ageClass: 'minor' })).toBe(true);
  });

  it('une valeur stockée illisible vaut absence de choix, jamais un oui', () => {
    expect(showProfileToPublicEnabled({ stored: 'true', ageClass: 'minor' })).toBe(false);
    expect(showProfileToPublicEnabled({ stored: null, ageClass: 'adult' })).toBe(true);
    expect(showProfileToPublicEnabled({ stored: 1, ageClass: 'minor' })).toBe(false);
  });
});
