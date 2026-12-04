import { describe, expect, it } from 'vitest';

import { communityGuardsItsSalons, leavingCommunityKeepsItsConversations } from './community-salons';

describe('communityGuardsItsSalons — une communauté garde ses salons quand elle est privée ou désactivée (#16704)', () => {
  it('privée : oui ; désactivée : oui ; publique et vivante : non', () => {
    expect(communityGuardsItsSalons({ isPrivate: true, isActive: true })).toBe(true);
    expect(communityGuardsItsSalons({ isPrivate: false, isActive: false })).toBe(true);
    expect(communityGuardsItsSalons({ isPrivate: false, isActive: true })).toBe(false);
  });

  it('un champ non lu ne déclenche rien : la sortie est un effet', () => {
    expect(communityGuardsItsSalons({})).toBe(false);
    expect(communityGuardsItsSalons({ isPrivate: null, isActive: null })).toBe(false);
  });
});

describe('leavingCommunityKeepsItsConversations — ce que la confirmation de départ annonce (#18139)', () => {
  it('quitter une communauté publique vivante garde ses conversations', () => {
    expect(leavingCommunityKeepsItsConversations({ isPrivate: false, isActive: true })).toBe(true);
    expect(leavingCommunityKeepsItsConversations({ isPrivate: false })).toBe(true);
  });

  it('quitter une communauté privée ou désactivée fait sortir de ses conversations', () => {
    expect(leavingCommunityKeepsItsConversations({ isPrivate: true, isActive: true })).toBe(false);
    expect(leavingCommunityKeepsItsConversations({ isPrivate: false, isActive: false })).toBe(false);
  });

  it('une confidentialité inconnue annonce la perte : on ne promet pas ce qu’on ne sait pas', () => {
    expect(leavingCommunityKeepsItsConversations({})).toBe(false);
    expect(leavingCommunityKeepsItsConversations({ isPrivate: null })).toBe(false);
  });
});
