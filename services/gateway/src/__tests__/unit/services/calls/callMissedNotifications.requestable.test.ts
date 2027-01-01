/**
 * #14687 — après le délai de 60 s, un appelé classé `requestable` (Connaissance)
 * ne reçoit AUCUN appel manqué en doublon : il a déjà reçu la demande
 * `call_request`. Seul un Ami, qui a réellement sonné, reçoit « appel manqué ».
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sendMissedCallNotifications } from '../../../../socketio/call-missed-notifications';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import { ADULT_BIRTH, messagingWorld, table } from '../../../helpers/messaging-circle-world';

jest.mock('../../../../utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  notificationLogger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const APPELANT = '6800000000000000000000a1';
const AMI = '6800000000000000000000a2';
const CONNAISSANCE = '6800000000000000000000a3';
const CONV = '6800000000000000000000d1';

function monde() {
  clearPrivacyPreferencesCache();
  const world = messagingWorld({
    links: [
      [APPELANT, AMI, 'FRIEND'],
      [APPELANT, CONNAISSANCE, 'ACQUAINTANCE'],
    ],
    users: [
      { id: APPELANT, birthDate: ADULT_BIRTH },
      { id: AMI, birthDate: ADULT_BIRTH },
      { id: CONNAISSANCE, birthDate: ADULT_BIRTH },
    ],
  });
  const userPreferences = table(
    [AMI, CONNAISSANCE].map((userId) => ({ userId, privacy: { acceptCallsFromNonContacts: true } })),
  );
  return { ...world.prisma, userPreferences, callSession: { findUnique: jest.fn(async () => ({ id: 'call-1', initiatorId: APPELANT, conversationId: CONV, metadata: { type: 'audio' } })) } } as unknown as PrismaClient;
}

describe('sendMissedCallNotifications — pas de doublon pour une demande (#14687)', () => {
  it('l’Ami reçoit « appel manqué », la Connaissance ne reçoit rien', async () => {
    const createMissedCallNotification = jest.fn(async () => null);
    await sendMissedCallNotifications(
      {
        prisma: monde(),
        callService: { getUnrespondedParticipants: jest.fn(async () => [AMI, CONNAISSANCE]) },
        notificationService: { createMissedCallNotification },
      } as never,
      'call-1',
    );
    expect(createMissedCallNotification.mock.calls.map(([arg]) => (arg as { recipientUserId: string }).recipientUserId)).toEqual([AMI]);
  });
});
