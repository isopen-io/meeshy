/**
 * `fanOutMentionCreated` — l'éventail extrait de `MessageHandler` par #20897 :
 * les DEUX lois puis l'émission, de bout en bout.
 *
 * Ce témoin existe parce que l'extraction a déplacé la couture que l'audit
 * adversarial avait trouvée sans témoin. Le cliquet
 * `mention-created-wiring-sweep` garde la PROVENANCE du verdict (il tombe si
 * quelqu'un le fabrique autrement, mesuré) ; celui-ci garde la CHAÎNE — qu'un
 * `await` remonte bien du lien mort jusqu'à l'absence d'émission. **Un
 * balayage de source ne prouve pas une chaîne, et une chaîne ne prouve pas une
 * provenance.**
 *
 * Il va par PAIRE : sans le jumeau « ce même lien VIT », « rien n'est émis »
 * passerait aussi par un harnais incomplet — un fail-closed étranger à
 * l'échéance.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { ROOMS } from '@meeshy/shared/types/socketio-events';

import { fanOutMentionCreated } from '../mentionFanOut';

const CONV = '507f1f77bcf86cd799439011';
const LIEN = 'lnk-1';
const JADIS = new Date('2026-11-01T00:00:00.000Z');
const MAINTENANT = new Date('2026-11-29T12:00:00.000Z');
const PLUS_TARD = new Date('2099-01-01T00:00:00.000Z');

function harnais(expiresAt: Date) {
  const emis: string[] = [];
  const io = { to: (room: string) => ({ emit: () => emis.push(room) }) };
  const prisma = {
    participant: {
      findMany: jest.fn(async (args: { where?: { userId?: { in?: string[] } } }) =>
        (args.where?.userId?.in ?? []).map((userId) => ({
          userId,
          shareLinkId: userId === 'u-lien' ? LIEN : null,
          joinedAt: JADIS,
          anonymousSession: null,
        })),
      ),
    },
    conversationShareLink: {
      findMany: jest.fn(async () => [{ id: LIEN, isActive: true, expiresAt, guestRevocationPendingAt: null }]),
    },
  };
  return { emis, io, prisma };
}

const eventer = async (expiresAt: Date) => {
  const { emis, io, prisma } = harnais(expiresAt);
  await fanOutMentionCreated({
    prisma: prisma as never,
    io: io as never,
    readership: { kind: 'room' },
    newlyMentionedUserIds: ['u-lien', 'u-sans-lien'],
    messageId: 'msg-1',
    conversationId: CONV,
    editorUserId: 'u-editeur',
    content: 'salut @lien @sanslien',
    timestamp: MAINTENANT,
    now: MAINTENANT,
  });
  return emis;
};

describe('fanOutMentionCreated — la chaîne, du lien mort à l’absence d’émission', () => {
  it('n’émet RIEN vers le nommé dont le lien est ÉCHU, et sert l’autre', async () => {
    expect(await eventer(JADIS)).toEqual([ROOMS.user('u-sans-lien')]);
  });

  it('sert les DEUX quand ce même lien VIT', async () => {
    expect(await eventer(PLUS_TARD)).toEqual([ROOMS.user('u-lien'), ROOMS.user('u-sans-lien')]);
  });

  it('se tait sur les DEUX canaux quand le plancher ne conclut pas', async () => {
    const { emis, io, prisma } = harnais(PLUS_TARD);
    await fanOutMentionCreated({
      prisma: prisma as never,
      io: io as never,
      readership: { kind: 'unknown' },
      newlyMentionedUserIds: ['u-lien', 'u-sans-lien'],
      messageId: 'msg-1',
      conversationId: CONV,
      editorUserId: 'u-editeur',
      content: 'salut',
      timestamp: MAINTENANT,
      now: MAINTENANT,
    });

    expect(emis).toEqual([]);
    // Et la loi n'a ouvert AUCUNE lecture : l'ignorance se relaie, elle ne se
    // re-mesure pas.
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });

  it('n’ouvre aucune lecture sans entrant, ni sans couche Socket.IO', async () => {
    const { emis, prisma } = harnais(PLUS_TARD);
    const commun = {
      prisma: prisma as never,
      readership: { kind: 'room' } as const,
      messageId: 'msg-1',
      conversationId: CONV,
      editorUserId: 'u-editeur',
      content: 'salut',
      timestamp: MAINTENANT,
      now: MAINTENANT,
    };
    const io = { to: () => ({ emit: () => emis.push('x') }) };

    await fanOutMentionCreated({ ...commun, io: io as never, newlyMentionedUserIds: [] });
    await fanOutMentionCreated({ ...commun, io: undefined, newlyMentionedUserIds: ['u-lien'] });

    expect(emis).toEqual([]);
    expect(prisma.participant.findMany).not.toHaveBeenCalled();
  });
});
