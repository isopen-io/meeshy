/**
 * #14108 (CAL-01/02, colonne « Règle mineurs ») et #14687 — un majeur qui
 * n'est pas Ami ne fait pas sonner un mineur déclaré, même quand le mineur
 * accepte les appels hors contacts ; un Ami, si. La Connaissance majeure ne
 * reçoit pas non plus de demande : le bouclier reste silencieux. Ce n'est pas
 * un refus distinct : l'appel ressemble à un appel sans réponse, rien ne
 * distingue un mineur (audit #14107, B2).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { partitionRingableCallees } from '../../../../services/calls/callRingPolicy';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, MINOR_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';

jest.mock('../../../../utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const MAJEUR = '6700000000000000000000a1';
const MINEUR_CONNU = '6700000000000000000000a2';
const MINEUR_AMI = '6700000000000000000000a3';
const ADULTE_INCONNU = '6700000000000000000000a4';
const AUTRE_MINEUR = '6700000000000000000000a5';

function monde(): PrismaClient {
  clearPrivacyPreferencesCache();
  const world = messagingWorld({
    links: [
      [MAJEUR, MINEUR_CONNU, 'ACQUAINTANCE'],
      [MAJEUR, MINEUR_AMI, 'FRIEND'],
      [AUTRE_MINEUR, MINEUR_CONNU, 'FRIEND'],
    ],
    users: [
      { id: MAJEUR, birthDate: ADULT_BIRTH },
      { id: MINEUR_CONNU, birthDate: MINOR_BIRTH },
      { id: MINEUR_AMI, birthDate: MINOR_BIRTH },
      { id: ADULTE_INCONNU, birthDate: ADULT_BIRTH },
      { id: AUTRE_MINEUR, birthDate: MINOR_BIRTH },
    ],
  });
  const userPreferences = table(
    [MINEUR_CONNU, MINEUR_AMI, ADULTE_INCONNU, AUTRE_MINEUR, MAJEUR].map((userId) => ({ userId, privacy: { acceptCallsFromNonContacts: true } })),
  );
  return { ...world.prisma, userPreferences } as unknown as PrismaClient;
}

describe('partitionRingableCallees — le bouclier des mineurs (#14108, #14687)', () => {
  it('un majeur Connaissance ne fait pas sonner ni demander un mineur ; un Ami, si ; un adulte inconnu ne reçoit rien', async () => {
    const partition = await partitionRingableCallees(monde(), { callerUserId: MAJEUR, calleeUserIds: [MINEUR_CONNU, MINEUR_AMI, ADULTE_INCONNU] });
    expect(partition.ringable).toEqual([MINEUR_AMI]);
    expect(partition.requestable).toEqual([]);
    expect([...partition.refused].sort()).toEqual([ADULTE_INCONNU, MINEUR_CONNU].sort());
  });

  it('un mineur Ami fait sonner un autre mineur ; un mineur inconnu ne fait ni sonner ni demander', async () => {
    const ami = await partitionRingableCallees(monde(), { callerUserId: AUTRE_MINEUR, calleeUserIds: [MINEUR_CONNU] });
    expect(ami).toEqual({ ringable: [MINEUR_CONNU], requestable: [], refused: [] });

    const inconnu = await partitionRingableCallees(monde(), { callerUserId: AUTRE_MINEUR, calleeUserIds: [ADULTE_INCONNU] });
    expect(inconnu).toEqual({ ringable: [], requestable: [], refused: [ADULTE_INCONNU] });
  });
});
