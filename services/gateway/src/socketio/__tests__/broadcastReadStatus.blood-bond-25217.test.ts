/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — la
 * diffusion `read-status:updated`, dans les deux sens :
 *
 * - l'accusé d'un ACTEUR fantôme part vers ses Sangs, et vers eux seuls (leur
 *   room personnelle ; jamais la room de conversation) ;
 * - un DESTINATAIRE fantôme reçoit l'accusé de son Sang ;
 * - personne ne retient rien : aucune lecture de niveaux.
 *
 * Le VRAI `PrivacyPreferencesService`, la vraie loi des niveaux, sur un monde
 * en mémoire.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';
import { bloodBondWorld, sangRelation, type WorldPrivacy } from '../../__tests__/helpers/blood-bond-world';

const ACTOR_USER = '507f1f77bcf86cd799439601';
const ACTOR_PARTICIPANT = '507f1f77bcf86cd799439602';
const SANG_USER = '507f1f77bcf86cd799439603';
const SANG_PARTICIPANT = '507f1f77bcf86cd799439604';
const OTHER_USER = '507f1f77bcf86cd799439605';
const OTHER_PARTICIPANT = '507f1f77bcf86cd799439606';
const CONVERSATION = '507f1f77bcf86cd799439607';

const GHOST = { showReadReceipts: false, showDeliveryReceipts: false };

type Emission = { readonly event: string; readonly to: readonly string[]; readonly except: readonly string[] };

function makeIo() {
  const emissions: Emission[] = [];
  const open = (first: string) => {
    const to = [first];
    const except: string[] = [];
    const chain = {
      to: (room: string) => (to.push(room), chain),
      except: (room: string) => (except.push(room), chain),
      emit: (event: string) => (emissions.push({ event, to: [...to], except: [...except] }), true),
    };
    return chain;
  };
  return { emissions, io: { to: (room: string) => open(room) } };
}

const reaches = (emission: Emission, room: string) =>
  !emission.except.includes(room) && (emission.to.includes(room) || emission.to.includes(ROOMS.conversation(CONVERSATION)));

async function receipt(type: 'read' | 'received', privacy: WorldPrivacy, options: { readonly sangIsMinor?: boolean; readonly audienceFails?: boolean } = {}) {
  const world = bloodBondWorld({
    users: [
      { id: ACTOR_USER, birthDate: new Date('1990-01-01T00:00:00.000Z') },
      { id: SANG_USER, birthDate: new Date(options.sangIsMinor ? '2013-06-01T00:00:00.000Z' : '1991-01-01T00:00:00.000Z') },
      { id: OTHER_USER },
    ],
    relations: [sangRelation(ACTOR_USER, SANG_USER)],
    privacy,
  });
  const prisma = {
    ...world.prisma,
    conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: {
      findMany: options.audienceFails
        ? jest.fn<any>().mockRejectedValue(new Error('mongo down'))
        : jest.fn<any>().mockResolvedValue([
            { id: ACTOR_PARTICIPANT, userId: ACTOR_USER },
            { id: SANG_PARTICIPANT, userId: SANG_USER },
            { id: OTHER_PARTICIPANT, userId: OTHER_USER },
          ]),
    },
  };
  const { io, emissions } = makeIo();
  await broadcastReadStatus(
    {
      io,
      privacyPreferencesService: new PrivacyPreferencesService(prisma as never),
      prisma: prisma as never,
      readStatusService: {
        getLatestMessageSummary: jest.fn<any>().mockResolvedValue({ totalMembers: 2, deliveredCount: 2, readCount: 1 }),
        measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
      },
    } as never,
    { conversationId: CONVERSATION, participantId: ACTOR_PARTICIPANT, userId: ACTOR_USER, isAnonymous: false, type },
  );
  return {
    receipts: emissions.filter((e) => e.event === SERVER_EVENTS.READ_STATUS_UPDATED),
    badges: emissions.filter((e) => e.event === SERVER_EVENTS.CONVERSATION_UNREAD_UPDATED),
    levelReads: world.levelReads,
  };
}

describe('read-status:updated — le Sang n’est pas un fantôme (#25217)', () => {
  beforeEach(() => clearPrivacyPreferencesCache());

  it('l’accusé d’un acteur fantôme part vers son Sang, dans sa seule room personnelle', async () => {
    const { receipts } = await receipt('read', { [ACTOR_USER]: GHOST });
    expect(receipts.some((e) => reaches(e, ROOMS.user(SANG_USER)))).toBe(true);
    expect(receipts.some((e) => reaches(e, ROOMS.user(OTHER_USER)))).toBe(false);
    expect(receipts.some((e) => e.to.includes(ROOMS.conversation(CONVERSATION)))).toBe(false);
  });

  it('un destinataire fantôme reçoit la LECTURE de son Sang ; un autre fantôme, non', async () => {
    const { receipts } = await receipt('read', { [SANG_USER]: GHOST, [OTHER_USER]: GHOST });
    expect(receipts.some((e) => reaches(e, ROOMS.user(SANG_USER)))).toBe(true);
    expect(receipts.some((e) => reaches(e, ROOMS.user(OTHER_USER)))).toBe(false);
  });

  it('un destinataire fantôme reçoit la REMISE de son Sang', async () => {
    const { receipts } = await receipt('received', { [SANG_USER]: GHOST });
    expect(receipts.some((e) => reaches(e, ROOMS.user(SANG_USER)))).toBe(true);
  });

  it('un mineur du Sang subit les règles du Sang (#25223) : il reçoit l’accusé de son Sang fantôme, et inversement', async () => {
    const actorGhost = await receipt('read', { [ACTOR_USER]: GHOST }, { sangIsMinor: true });
    clearPrivacyPreferencesCache();
    const minorGhost = await receipt('read', { [SANG_USER]: GHOST }, { sangIsMinor: true });
    expect(actorGhost.receipts.some((e) => reaches(e, ROOMS.user(SANG_USER)))).toBe(true);
    expect(minorGhost.receipts.some((e) => reaches(e, ROOMS.user(SANG_USER)))).toBe(true);
  });

  it('un acteur fantôme dont l’audience est illisible : aucun accusé, mais sa pastille se remet à jour', async () => {
    const { receipts, badges } = await receipt('read', { [ACTOR_USER]: GHOST }, { audienceFails: true });
    expect(receipts).toEqual([]);
    expect(badges.some((e) => e.to.includes(ROOMS.user(ACTOR_USER)))).toBe(true);
  });

  it('personne ne retient rien : aucune lecture de niveaux', async () => {
    const { receipts, levelReads } = await receipt('read', {});
    expect(receipts.length).toBeGreaterThan(0);
    expect(levelReads).not.toHaveBeenCalled();
  });
});
