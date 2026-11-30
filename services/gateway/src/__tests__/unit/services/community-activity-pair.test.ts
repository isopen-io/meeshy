/**
 * #21104 — une communauté et ses membres disent leur état par UNE source d'écriture.
 *
 * `CommunityMember` porte `isActive` + `leftAt`, `Community` porte `isActive` + `deletedAt`. Tant que les deux
 * colonnes coexistent (rétrocompatibilité : les trois clients lisent `isActive`), elles ne s'écrivent qu'ensemble,
 * par ces quatre transitions — et c'est la seule source que les étapes suivantes du plan auront à changer.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import {
  memberDeparture,
  memberReturn,
  communityActivity,
} from '../../../services/community-activity-pair';

const AT = new Date('2026-11-30T08:00:00.000Z');

describe('la paire isActive + date d’un membre de communauté', () => {
  it('un départ écrit les deux colonnes : inactif ET daté', () => {
    expect(memberDeparture(AT)).toEqual({ isActive: false, leftAt: AT });
  });

  it('un retour écrit les deux colonnes : actif ET sans date de départ', () => {
    expect(memberReturn()).toEqual({ isActive: true, leftAt: null });
  });
});

describe('la paire isActive + date d’une communauté', () => {
  it('une désactivation est datée', () => {
    expect(communityActivity({ isActive: false, at: AT })).toEqual({ isActive: false, deletedAt: AT });
  });

  it('une réactivation efface la date : une communauté active n’a pas de date de suppression', () => {
    expect(communityActivity({ isActive: true, at: AT })).toEqual({ isActive: true, deletedAt: null });
  });
});
