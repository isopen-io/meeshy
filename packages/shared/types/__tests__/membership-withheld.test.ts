import { describe, expect, it } from 'vitest';
import { MEMBERSHIP_WITHHELD_CODES, MEMBERSHIP_WITHHELD_MESSAGES } from '../membership-withheld';

describe('#23654 — chaque cause d’appartenance retenue a sa phrase', () => {
  it.each(Object.values(MEMBERSHIP_WITHHELD_CODES))('%s dit d’abord que le bannissement est levé', (code) => {
    expect(MEMBERSHIP_WITHHELD_MESSAGES[code]).toMatch(/^The ban is lifted, but /);
  });

  it('les causes de communauté portent le même mot qu’aux portes d’ajout', () => {
    expect(MEMBERSHIP_WITHHELD_CODES).toMatchObject({
      COMMUNITY_INVITE_FORBIDDEN: 'COMMUNITY_INVITE_FORBIDDEN',
      COMMUNITY_PARTICIPANT_NOT_ADDABLE: 'COMMUNITY_PARTICIPANT_NOT_ADDABLE',
      COMMUNITY_ADDITION_BUDGET_EXCEEDED: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED',
      COMMUNITY_MEMBERSHIP_UNVERIFIABLE: 'COMMUNITY_MEMBERSHIP_UNVERIFIABLE',
    });
  });
});
