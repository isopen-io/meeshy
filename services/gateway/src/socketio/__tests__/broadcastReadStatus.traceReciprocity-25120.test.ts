/**
 * Mode fantôme (#25120) — la RÉCIPROCITÉ de `read-status:updated`.
 *
 * « Chacune de ces configurations est réciproque » (directive porteur
 * 2026-12-20, qui tranche #19386). Un lecteur qui ne partage pas ses accusés
 * ne reçoit celui de personne : sa room personnelle est retirée de TOUTE la
 * chaîne (`.except`), room de conversation comprise — c'est ce qui rend la
 * réciprocité vraie pour un fil ouvert.
 *
 * Le VRAI `PrivacyPreferencesService` sur un double Prisma : la loi
 * (`sharesTrace`) et le cache sont ceux de la production.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { broadcastReadStatus } from '../broadcastReadStatus';
import { PrivacyPreferencesService } from '../../services/PrivacyPreferencesService';
import { clearPrivacyPreferencesCache } from '../../services/preferences/privacy-cache';

const ACTOR_USER = '507f1f77bcf86cd799439201';
const ACTOR_PARTICIPANT = '507f1f77bcf86cd799439202';
const PEER_USER = '507f1f77bcf86cd799439203';
const PEER_PARTICIPANT = '507f1f77bcf86cd799439204';
const GUEST_PARTICIPANT = '507f1f77bcf86cd799439205';
const CONVERSATION = '507f1f77bcf86cd799439206';

type Emission = { readonly event: string; readonly to: readonly string[]; readonly except: readonly string[] };

function makeIo() {
  const emissions: Emission[] = [];
  const open = (first: string | string[]) => {
    const to = [first].flat();
    const except: string[] = [];
    const chain = {
      to: (room: string | string[]) => (to.push(...[room].flat()), chain),
      except: (room: string | string[]) => (except.push(...[room].flat()), chain),
      emit: (event: string) => (emissions.push({ event, to: [...to], except: [...except] }), true),
    };
    return chain;
  };
  return { emissions, io: { to: (room: string | string[]) => open(room) } };
}

function makePrisma(privacyByUser: Record<string, Record<string, boolean>>) {
  return {
    conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
    participant: {
      findMany: jest.fn<any>().mockResolvedValue([
        { id: ACTOR_PARTICIPANT, userId: ACTOR_USER },
        { id: PEER_PARTICIPANT, userId: PEER_USER },
        { id: GUEST_PARTICIPANT, userId: null },
      ]),
    },
    userPreferences: {
      findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => privacyByUser[id]).map((id) => ({ userId: id, privacy: privacyByUser[id] })),
      ),
    },
    userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
  };
}

const readStatusService = {
  getLatestMessageSummary: jest.fn<any>().mockResolvedValue({ totalMembers: 3, receivedCount: 2, readCount: 1 }),
  measureUnreadCount: jest.fn<any>().mockResolvedValue({ count: 0, complete: true }),
};

async function receiptEmissions(type: 'read' | 'received', privacyByUser: Record<string, Record<string, boolean>>) {
  const { io, emissions } = makeIo();
  const prisma = makePrisma(privacyByUser);
  await broadcastReadStatus(
    {
      io,
      privacyPreferencesService: new PrivacyPreferencesService(prisma as never),
      prisma: prisma as never,
      readStatusService,
    },
    { conversationId: CONVERSATION, participantId: ACTOR_PARTICIPANT, userId: ACTOR_USER, isAnonymous: false, type },
  );
  return emissions.filter((e) => e.event === SERVER_EVENTS.READ_STATUS_UPDATED);
}

async function receipt(type: 'read' | 'received', privacyByUser: Record<string, Record<string, boolean>>) {
  return (await receiptEmissions(type, privacyByUser)).filter((e) => e.to.includes(ROOMS.conversation(CONVERSATION)));
}

describe('read-status:updated — qui se cache ne voit pas (#25120)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearPrivacyPreferencesCache();
  });

  it('témoin : tout le monde partage ⇒ seul l’acteur (servi par sa propre copie) est retiré', async () => {
    const [peers] = await receipt('read', {});
    expect(peers.except).toEqual([ROOMS.user(ACTOR_USER)]);
    expect(peers.to).toContain(ROOMS.user(PEER_USER));
  });

  it('un lecteur qui a coupé ses accusés de lecture ne reçoit pas la LECTURE d’un autre, même fil ouvert', async () => {
    const [peers] = await receipt('read', { [PEER_USER]: { showReadReceipts: false } });
    expect(peers.except).toContain(ROOMS.user(PEER_USER));
    expect(peers.to).not.toContain(ROOMS.user(PEER_USER));
  });

  it('la remise suit SA trace : un lecteur qui ne coupe que la lecture reçoit encore la remise', async () => {
    const emissions = await receiptEmissions('received', { [PEER_USER]: { showReadReceipts: false, showDeliveryReceipts: true } });
    const [peers] = emissions.filter((e) => e.to.includes(ROOMS.conversation(CONVERSATION)));
    // #25121 — il la reçoit dans SA room, sans la lecture des autres : retiré de l'éventail, servi à part.
    expect(peers.except).toContain(ROOMS.user(PEER_USER));
    expect(emissions.filter((e) => e.to.includes(ROOMS.user(PEER_USER)) && !e.except.includes(ROOMS.user(PEER_USER)))).toHaveLength(1);
  });

  it('un lecteur qui a coupé la remise ne reçoit pas la REMISE d’un autre', async () => {
    const [peers] = await receipt('received', { [PEER_USER]: { showDeliveryReceipts: false } });
    expect(peers.except).toContain(ROOMS.user(PEER_USER));
  });

  it('un invité sans compte n’a pas de réglage : il n’est jamais retiré', async () => {
    const [peers] = await receipt('read', { [PEER_USER]: { showReadReceipts: false } });
    expect(peers.except).not.toContain(ROOMS.user(GUEST_PARTICIPANT));
    expect(peers.to).toContain(ROOMS.user(GUEST_PARTICIPANT));
  });

  it('un acteur qui a coupé la remise ne publie pas sa lecture : lire révèle qu’on a reçu', async () => {
    expect(await receipt('read', { [ACTOR_USER]: { showDeliveryReceipts: false } })).toEqual([]);
  });
});
