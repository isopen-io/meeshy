/**
 * #18036 — « la paire est chiffrée de bout en bout » a UNE définition.
 *
 * La porte du talkie (`pairHasE2eeDirectConversation`) et la règle de la paire
 * (`otherEndToEndDirectOf`, #12966) jugeaient différemment un tête-à-tête `e2ee`
 * OBSOLÈTE (#14643 : contenu effacé, purge programmée) : « chiffrée » pour la
 * porte, « pas chiffrée » pour la règle, qui acceptait alors un second `e2ee`
 * dont la coupure (#14490) tuait une voix scellée légitime. Les deux sites
 * rendent désormais le même verdict sur chaque forme de paire.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { otherEndToEndDirectOf } from '../../../../services/conversations/directPair';
import { pairHasE2eeDirectConversation } from '../../../../services/talkie/talkieGate';
import { findFirstIn, findManyIn } from '../../../helpers/mongo-where';

const MOI = '507f1f77bcf86cd799439022';
const AUTRE = '507f1f77bcf86cd799439033';
const NOUVELLE = '507f1f77bcf86cd7994390ff';
const PAIR = { userId: MOI, peerId: AUTRE };

type Direct = {
  readonly encryptionMode?: string | null;
  readonly deletedAt?: Date | null;
  readonly peerActive?: boolean;
  readonly type?: string;
};

function store(direct: Direct) {
  const conversation = {
    id: '507f1f77bcf86cd799439044',
    type: direct.type ?? 'direct',
    ...('encryptionMode' in direct ? { encryptionMode: direct.encryptionMode } : {}),
    ...('deletedAt' in direct ? { deletedAt: direct.deletedAt } : {}),
  };
  const participants = [
    { id: 'p-moi', userId: MOI, isActive: true, conversationId: conversation.id },
    { id: 'p-autre', userId: AUTRE, isActive: direct.peerActive ?? true, conversationId: conversation.id },
  ];
  const conversations = [{ ...conversation, participants }];
  const participantRows = participants.map((participant) => ({ ...participant, conversation }));
  return {
    conversation: { findMany: findManyIn(conversations).findMany },
    participant: { findMany: findManyIn(participantRows).findMany, findFirst: findFirstIn(participantRows) },
  };
}

const verdicts = async (direct: Direct) => {
  const prisma = store(direct);
  const gate = await pairHasE2eeDirectConversation(prisma as never, MOI, AUTRE);
  const rule = (await otherEndToEndDirectOf(prisma as never, { conversationId: NOUVELLE, pair: PAIR })) !== null;
  return { gate, rule };
};

describe('#18036 — la porte du talkie et la règle de la paire disent la même chose', () => {
  it.each<[string, Direct, boolean]>([
    ['un tête-à-tête e2ee vivant', { encryptionMode: 'e2ee' }, true],
    ['un e2ee en majuscules d’un ancien client', { encryptionMode: 'E2EE' }, true],
    ['un mode inconnu (traité comme chiffré)', { encryptionMode: 'quantum' }, true],
    ['un tête-à-tête e2ee OBSOLÈTE (#14643)', { encryptionMode: 'e2ee', deletedAt: new Date('2026-12-01T00:00:00Z') }, false],
    ['un e2ee dont la date d’effacement est nulle', { encryptionMode: 'e2ee', deletedAt: null }, true],
    ['un e2ee que l’autre a quitté', { encryptionMode: 'e2ee', peerActive: false }, false],
    ['un tête-à-tête chiffré au repos', { encryptionMode: 'server' }, false],
    ['un tête-à-tête hybride', { encryptionMode: 'hybrid' }, false],
    ['un tête-à-tête en clair (mode absent)', {}, false],
    ['un tête-à-tête au mode nul', { encryptionMode: null }, false],
    ['un groupe e2ee n’est pas un tête-à-tête', { encryptionMode: 'e2ee', type: 'group' }, false],
  ])('%s', async (_label, direct, chiffree) => {
    expect(await verdicts(direct)).toEqual({ gate: chiffree, rule: chiffree });
  });
});
