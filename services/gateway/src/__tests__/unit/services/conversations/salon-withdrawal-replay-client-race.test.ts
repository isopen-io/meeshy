/**
 * #21034 — une fermeture de salon REJOUÉE au balayage :
 *  1. retire la conversation de la liste du client de la personne (et d'elle seule) ;
 *  2. ne referme pas, sans retour, la ligne d'une personne devenue membre entre la
 *     relecture de la garde et la fermeture : la garde est relue APRÈS, et la ligne
 *     rouverte dans son état d'avant la fermeture.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn() }));

const endConversationMembership = jest.fn(async (_params: unknown) => undefined);
jest.mock('../../../../socketio/endConversationMembership', () => ({
  endConversationMembership: (params: unknown) => endConversationMembership(params),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { writeSalonAdmission } from '../../../../services/conversations/salonEntryConfirmation';
import {
  createSalonWithdrawalBacklog,
  useSalonWithdrawalBacklog,
  type SalonWithdrawalBacklog,
} from '../../../../services/conversations/salonWithdrawalBacklog';
import { replayMissedSalonWithdrawals } from '../../../../services/conversations/salonWithdrawalReplay';
import type { CommunityAdmission, SalonCommunity } from '../../../../services/conversations/communityMembershipSync';

const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATOR = '507f1f77bcf86cd799439011';
const ENTRANT = '507f1f77bcf86cd799439033';
const PARTICIPANT = '507f1f77bcf86cd7994390c1';
const SALON = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-11-29T00:00:00Z');
const LATER = new Date('2026-11-29T01:00:00Z');
const TRASHED = new Date('2026-10-01T00:00:00Z');

const community: SalonCommunity = { communityId: COMMUNITY, createdBy: CREATOR, actorId: CREATOR, actorRole: 'admin' };
const nothingToWrite: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [] };

type Row = Record<string, unknown> & { id: string; isActive: boolean };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Record<string, unknown>[]).some((clause) => matches(row, clause));
    if (expected && typeof expected === 'object' && 'isSet' in (expected as object)) return !(key in row);
    if (expected instanceof Date) return row[key] instanceof Date && (row[key] as Date).getTime() === expected.getTime();
    return row[key] === expected;
  });
}

function database() {
  const state = {
    row: { id: PARTICIPANT, isActive: true, type: 'user', role: 'member', language: 'fr', shareLinkId: null, leftAt: null } as Row,
    member: false,
    writesFail: false,
    onClose: null as null | (() => void),
    onRead: null as null | (() => void),
  };
  const updateMany = jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    if (state.writesFail) throw new Error('mongo down');
    if (!matches(state.row, where)) return { count: 0 };
    const closing = state.row.isActive && data.isActive === false;
    state.row = { ...state.row, ...data };
    if (closing && state.onClose) {
      const hook = state.onClose;
      state.onClose = null;
      hook();
    }
    return { count: 1 };
  });
  const prisma = {
    participant: {
      updateMany,
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const found = matches(state.row, where) ? { ...state.row } : null;
        if (state.onRead) {
          const hook = state.onRead;
          state.onRead = null;
          hook();
        }
        return found;
      }),
    },
    communityMember: { findFirst: jest.fn(async () => (state.member ? { id: 'm1' } : null)) },
    // Le fil est OUVERT : `isActive`/`deletedAt` sont ce que le `select` du rejeu
    // demande, et sans eux `conversationIsClosed` déclare close toute conversation.
    conversation: { findFirst: jest.fn(async () => ({ communityId: COMMUNITY, isActive: true, deletedAt: null, closedAt: null })) },
    community: { findFirst: jest.fn(async () => ({ createdBy: CREATOR, isPrivate: true, isActive: true, members: [] })) },
  };
  return { state, prisma: prisma as never };
}

function socketDouble() {
  const emitted: { room: string; event: string; payload: Record<string, unknown> }[] = [];
  const io = {
    to: (room: string) => ({ emit: (event: string, payload: Record<string, unknown>) => emitted.push({ room, event, payload }) }),
  };
  const manager = { getIO: () => io };
  return { emitted, socketIOHandler: { getManager: () => manager as never } };
}

const entry = (overrides: Record<string, unknown> = {}) => ({
  community,
  admission: nothingToWrite,
  userId: ENTRANT,
  participantId: PARTICIPANT,
  conversationId: SALON,
  now: NOW,
  ...overrides,
});

const failingAdmission = async () => {
  throw new Error('community write failed');
};

async function missedWithdrawal(db: ReturnType<typeof database>, overrides: Record<string, unknown> = {}) {
  db.state.writesFail = true;
  await expect(writeSalonAdmission(db.prisma, entry(overrides), failingAdmission)).rejects.toThrow('community write failed');
  db.state.writesFail = false;
}

describe('#21034 — le rejeu d’une fermeture de salon prévient le client et tient sa course', () => {
  let previous: SalonWithdrawalBacklog;

  beforeEach(() => {
    endConversationMembership.mockClear();
    previous = useSalonWithdrawalBacklog(createSalonWithdrawalBacklog(() => null));
  });
  afterEach(() => {
    useSalonWithdrawalBacklog(previous);
  });

  it('une ligne refermée au rejeu : conversation:participant-left part vers user:<personne>, et vers elle seule', async () => {
    const db = database();
    await missedWithdrawal(db);
    const socket = socketDouble();

    await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: socket.socketIOHandler }, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(socket.emitted).toEqual([
      {
        room: `user:${ENTRANT}`,
        event: 'conversation:participant-left',
        payload: { conversationId: SALON, participantId: PARTICIPANT, userId: ENTRANT, displayName: '', leftAt: NOW.toISOString() },
      },
    ]);
  });

  it('rien ne part quand le rejeu ne referme rien (la garde ne s’applique plus)', async () => {
    const db = database();
    await missedWithdrawal(db);
    db.state.member = true;
    const socket = socketDouble();

    await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: socket.socketIOHandler }, { now: LATER });

    expect(socket.emitted).toEqual([]);
  });

  it('devenue membre PENDANT la fermeture : la ligne est rouverte dans son état d’avant, sans annonce ni fin d’appartenance', async () => {
    const db = database();
    await missedWithdrawal(db, { withdrawTo: { leftAt: TRASHED, deletedForMe: TRASHED, role: 'admin' } });
    db.state.onClose = () => { db.state.member = true; };
    const socket = socketDouble();

    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: socket.socketIOHandler }, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: true, role: 'member', leftAt: null });
    expect(db.state.row.deletedForMe ?? null).toBeNull();
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(socket.emitted).toEqual([]);
    expect(endConversationMembership).not.toHaveBeenCalled();
  });

  it('la réouverture ne rallume pas une ligne qu’une autre écriture a refermée entre-temps', async () => {
    const db = database();
    await missedWithdrawal(db);
    db.state.onClose = () => {
      db.state.member = true;
      db.state.row = { ...db.state.row, leftAt: LATER };
    };

    const socket = socketDouble();

    await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: socket.socketIOHandler }, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: false, leftAt: LATER });
    expect(socket.emitted).toEqual([]);
    expect(endConversationMembership).not.toHaveBeenCalled();
  });

  it('rallumée par une porte légitime après la fermeture : ni annonce de départ, ni fin d’appartenance (audit, 1)', async () => {
    const db = database();
    await missedWithdrawal(db);
    db.state.onClose = () => {
      db.state.member = true;
      db.state.row = { ...db.state.row, isActive: true, leftAt: null };
    };
    const socket = socketDouble();

    const replayed = await replayMissedSalonWithdrawals({ prisma: db.prisma, socketIOHandler: socket.socketIOHandler }, { now: LATER });

    expect(db.state.row).toMatchObject({ isActive: true, leftAt: null });
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
    expect(socket.emitted).toEqual([]);
    expect(endConversationMembership).not.toHaveBeenCalled();
  });

  it('une écriture entre la lecture d’avant et la fermeture n’est pas annulée par une réouverture (audit, 2)', async () => {
    const SEEN = new Date('2026-11-28T00:00:00Z');
    const MOVED = new Date('2026-11-29T00:30:00Z');
    const db = database();
    db.state.row = { ...db.state.row, historyVisibleFrom: SEEN };
    await missedWithdrawal(db, { withdrawTo: { leftAt: TRASHED, historyVisibleFrom: TRASHED } });
    db.state.onRead = () => {
      db.state.member = true;
      db.state.row = { ...db.state.row, historyVisibleFrom: MOVED };
    };

    await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(db.state.row.historyVisibleFrom).toEqual(MOVED);
  });

  it('une colonne requise lue nulle sur une ligne héritée n’est jamais réécrite à null (audit, 3)', async () => {
    const db = database();
    db.state.row = { ...db.state.row, language: null };
    await missedWithdrawal(db, { withdrawTo: { leftAt: TRASHED, language: 'en' } });
    db.state.onClose = () => { db.state.member = true; };

    await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(db.state.row.language).toBe('en');
  });
});

describe('#21034 — la réouverture ne rallume jamais une ligne bannie', () => {
  let previous: SalonWithdrawalBacklog;
  beforeEach(() => {
    previous = useSalonWithdrawalBacklog(createSalonWithdrawalBacklog(() => null));
  });
  afterEach(() => {
    useSalonWithdrawalBacklog(previous);
  });

  it('bannie pendant la fenêtre : la ligne reste fermée', async () => {
    const db = database();
    await missedWithdrawal(db);
    db.state.onClose = () => {
      db.state.member = true;
      db.state.row = { ...db.state.row, bannedAt: LATER };
    };

    await replayMissedSalonWithdrawals({ prisma: db.prisma }, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
  });
});
