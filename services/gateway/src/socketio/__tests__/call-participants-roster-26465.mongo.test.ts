/**
 * LE DROIT D'ÉCRIRE SUR UN APPEL SE LIT SUR SES LIGNES, SANS CHANGER DE RÉPONSE (#26465).
 *
 * Un battement et un relevé de qualité relisaient toute la session, comptes et
 * conversation compris, pour un oui ou un non. Sur une vraie base, la lecture
 * étroite répond pour chacun exactement ce que répond la session entière
 * (`resolveActiveCallParticipantDetailed`, qui en a toujours besoin).
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { CallService } from '../../services/CallService';
import {
  resolveActiveCallParticipant,
  resolveActiveCallParticipantDetailed,
  resolveActiveCallParticipantId,
  resolveActiveCallSpeaker,
  resolveEverCallParticipantId,
  resolveQualityReporter
} from '../call-participants';

jest.setTimeout(120_000);

const PERSONAS = ['present', 'partieAInstant', 'partieDepuisLongtemps', 'revenue', 'inviteeDeLien', 'membreJamaisEntree', 'etrangere'] as const;
type Persona = (typeof PERSONAS)[number];

const permissions = {
  canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true,
  canSendAudios: true, canSendLocations: true, canSendLinks: true
};

describeWithMongod('le droit d’écrire sur un appel (#26465)', () => {
  let replicaSet: ReplicaSet;
  let prisma: PrismaClient;
  let callService: CallService;
  let callId: string;
  /** La clé sous laquelle la passerelle connaît chacune : son compte, ou sa participation si elle n'en a pas. */
  const keys = {} as Record<Persona, string>;
  const participantIds = {} as Record<Persona, string>;
  const now = Date.now();

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('call-roster'));
    callService = new CallService(prisma);
    const conversation = await prisma.conversation.create({ data: { identifier: 'roster', type: 'group' } });
    const elsewhere = await prisma.conversation.create({ data: { identifier: 'ailleurs', type: 'group' } });
    for (const persona of PERSONAS) {
      const user = persona === 'inviteeDeLien'
        ? null
        : await prisma.user.create({ data: { username: persona, displayName: `Nom ${persona}`, firstName: 'A', lastName: 'B', email: `${persona}@example.test`, password: 'x' } });
      const participant = await prisma.participant.create({
        data: { conversationId: persona === 'etrangere' ? elsewhere.id : conversation.id, userId: user?.id ?? null, type: user ? 'user' : 'anonymous', displayName: persona, role: 'member', language: 'fr', isActive: true, permissions }
      });
      keys[persona] = user?.id ?? participant.id;
      participantIds[persona] = participant.id;
    }
    const call = await prisma.callSession.create({ data: { conversationId: conversation.id, initiatorId: keys.present, status: 'active', startedAt: new Date(now) } });
    callId = call.id;
    const line = (persona: Persona, leftMsAgo?: number) =>
      prisma.callParticipant.create({
        data: { callSessionId: callId, participantId: participantIds[persona], role: 'participant', ...(leftMsAgo === undefined ? {} : { leftAt: new Date(now - leftMsAgo) }) }
      });
    await line('present');
    await line('partieAInstant', 5_000);
    await line('partieDepuisLongtemps', 120_000);
    await line('revenue', 60_000);
    await line('revenue');
    await line('inviteeDeLien');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    callService?.destroy();
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const deps = () => ({ prisma, callService });

  it.each(PERSONAS)('%s : la lecture étroite dit la même chose que la session entière', async (persona) => {
    const whole = await resolveActiveCallParticipantDetailed(deps(), keys[persona], callId);

    expect(await resolveActiveCallParticipant(deps(), keys[persona], callId))
      .toEqual(whole && { participantId: whole.participantId, userId: whole.userId });
    expect(await resolveActiveCallParticipantId(deps(), keys[persona], callId)).toBe(whole?.participantId ?? null);
    expect(await resolveActiveCallSpeaker(deps(), keys[persona], callId))
      .toEqual(whole && { participantId: whole.participantId, displayName: persona === 'inviteeDeLien' ? null : `Nom ${persona}` });
  });

  it('chacune a le droit qui est le sien, et lui seul', async () => {
    const verdict = async (persona: Persona) => ({
      active: await resolveActiveCallParticipantId(deps(), keys[persona], callId),
      entreeUnJour: await resolveEverCallParticipantId(deps(), keys[persona], callId),
      releve: (await resolveQualityReporter(deps(), keys[persona], callId, { now }))?.departed
    });
    const id = participantIds;

    expect(Object.fromEntries(await Promise.all(PERSONAS.map(async (persona) => [persona, await verdict(persona)])))).toEqual({
      present: { active: id.present, entreeUnJour: id.present, releve: false },
      partieAInstant: { active: null, entreeUnJour: id.partieAInstant, releve: true },
      partieDepuisLongtemps: { active: null, entreeUnJour: id.partieDepuisLongtemps, releve: undefined },
      revenue: { active: id.revenue, entreeUnJour: id.revenue, releve: false },
      inviteeDeLien: { active: id.inviteeDeLien, entreeUnJour: id.inviteeDeLien, releve: false },
      membreJamaisEntree: { active: null, entreeUnJour: null, releve: undefined },
      etrangere: { active: null, entreeUnJour: null, releve: undefined }
    });
  });

  it('personne n’a de droit sur un appel qui n’existe pas', async () => {
    const unknown = '507f1f77bcf86cd799439011';

    expect(await resolveActiveCallParticipant(deps(), keys.present, unknown)).toBeNull();
    expect(await resolveActiveCallSpeaker(deps(), keys.present, unknown)).toBeNull();
    expect(await resolveEverCallParticipantId(deps(), keys.present, unknown)).toBeNull();
    expect(await resolveQualityReporter(deps(), keys.present, unknown)).toBeNull();
  });

  it('un battement ou un relevé ne relit pas la session entière', async () => {
    const wholeSession = jest.spyOn(callService, 'getCallSession');

    await resolveActiveCallParticipantId(deps(), keys.present, callId);
    await resolveQualityReporter(deps(), keys.present, callId);
    await resolveEverCallParticipantId(deps(), keys.present, callId);
    await resolveActiveCallSpeaker(deps(), keys.present, callId);

    expect(wholeSession).not.toHaveBeenCalled();
  });
});
