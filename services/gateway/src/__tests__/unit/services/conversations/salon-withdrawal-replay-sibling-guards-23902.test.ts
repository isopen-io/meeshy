/**
 * #23902 — une réouverture de ligne par une garde relit aussi les AUTRES gardes.
 *
 * Le rejeu des fermetures manquées relit sa garde avant de refermer, et la
 * relit APRÈS pour rouvrir la ligne si elle ne s'applique plus (#21034). Cette
 * seconde relecture ne regardait que la garde de l'entrée traitée : la ligne se
 * rouvrait alors qu'une AUTRE garde la refuse toujours.
 *
 * PRÉMISSE CORRIGÉE (mesurée dans ce lot, voir le dernier témoin) : l'issue
 * parle de « deux gardes INSCRITES par ligne, qui coexistent », et le registre
 * n'en garde qu'UNE — son hachage porte un champ par ligne `Participant`, donc
 * le second enregistrement REMPLACE le premier. La relecture ne peut donc pas
 * se faire sur les entrées inscrites : elle se DÉRIVE de l'état de la base, ce
 * qui couvre en prime la garde qui n'a jamais été inscrite.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/participant-lookup-cache', () => ({ invalidateParticipantLookup: jest.fn() }));
jest.mock('../../../../socketio/endConversationMembership', () => ({ endConversationMembership: jest.fn(async () => undefined) }));
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import {
  createSalonWithdrawalBacklog,
  useSalonWithdrawalBacklog,
  CONVERSATION_CLOSED_GUARD,
  type SalonWithdrawalBacklog,
} from '../../../../services/conversations/salonWithdrawalBacklog';
import { replayMissedSalonWithdrawals } from '../../../../services/conversations/salonWithdrawalReplay';

const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATOR = '507f1f77bcf86cd799439011';
const ENTRANT = '507f1f77bcf86cd799439033';
const PARTICIPANT = '507f1f77bcf86cd7994390c1';
const SALON = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-12-14T00:00:00Z');
const LATER = new Date('2026-12-14T01:00:00Z');

type Row = Record<string, unknown> & { id: string; isActive: boolean };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') return (expected as Record<string, unknown>[]).some((clause) => matches(row, clause));
    if (expected && typeof expected === 'object' && 'isSet' in (expected as object)) return !(key in row);
    return row[key] === expected;
  });
}

/**
 * La base en mémoire du lot : elle porte la CLÔTURE de la conversation, que le
 * harnais de #20950 ne modélisait pas (son `conversation.findFirst` ne rendait
 * que `communityId`, donc `isActive` valait `undefined` et toute conversation
 * y était close au sens de `conversationIsClosed`).
 */
function database(options: { member?: boolean; closed?: boolean; salonCommunity?: string | null; admitsAfterFirstRead?: boolean; reopensAfterFirstRead?: boolean; failConversationReadsFrom?: number } = {}) {
  const state = {
    row: { id: PARTICIPANT, isActive: true, leftAt: null, type: 'user', role: 'member', language: 'fr', shareLinkId: null } as Row,
    member: options.member ?? false,
    salonCommunityId: options.salonCommunity === undefined ? COMMUNITY : options.salonCommunity,
    conversationClosed: options.closed ?? false,
    community: { createdBy: CREATOR, isPrivate: true, isActive: true } as { createdBy: string; isPrivate: boolean; isActive: boolean } | null,
    readsFail: false,
    conversationReadsFail: false,
    memberReads: 0,
    conversationReads: 0,
  };
  const guardRead = () => {
    if (state.readsFail) throw new Error('mongo down');
  };
  const prisma = {
    participant: {
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        if (!matches(state.row, where)) return { count: 0 };
        state.row = { ...state.row, ...data };
        return { count: 1 };
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        guardRead();
        return matches(state.row, where) ? { ...state.row } : null;
      }),
    },
    communityMember: {
      findFirst: jest.fn(async () => {
        guardRead();
        state.memberReads += 1;
        const admitted = state.member || (options.admitsAfterFirstRead === true && state.memberReads > 1);
        return admitted ? { id: 'm1' } : null;
      }),
    },
    conversation: {
      findFirst: jest.fn(async () => {
        guardRead();
        state.conversationReads += 1;
        if (state.conversationReadsFail) throw new Error('mongo down');
        // La garde VOISINE lit la conversation APRÈS la garde propre : n'échouer
        // qu'à partir de son rang isole son échec de celui de la garde propre.
        if (options.failConversationReadsFrom !== undefined && state.conversationReads >= options.failConversationReadsFrom) {
          throw new Error('mongo down');
        }
        const closed = state.conversationClosed && !(options.reopensAfterFirstRead === true && state.conversationReads > 1);
        return {
          communityId: state.salonCommunityId,
          isActive: !closed,
          deletedAt: null,
          closedAt: closed ? NOW : null,
        };
      }),
    },
    community: { findFirst: jest.fn(async () => { guardRead(); return state.community ? { ...state.community, members: [] } : null; }) },
  };
  return { state, deps: { prisma: prisma as never } };
}

const salonEntry = {
  participantId: PARTICIPANT,
  conversationId: SALON,
  userId: ENTRANT,
  communityId: COMMUNITY,
  createdBy: CREATOR,
  now: NOW,
  withdrawTo: { leftAt: NOW },
} as const;

const closedEntry = {
  guard: CONVERSATION_CLOSED_GUARD,
  participantId: PARTICIPANT,
  conversationId: SALON,
  userId: ENTRANT,
  now: NOW,
  withdrawTo: { leftAt: NOW },
} as const;

describe('#23902 — la réouverture relit les gardes VOISINES, pas la sienne seule', () => {
  let previous: SalonWithdrawalBacklog;
  let backlog: SalonWithdrawalBacklog;

  beforeEach(() => {
    backlog = createSalonWithdrawalBacklog(() => null);
    previous = useSalonWithdrawalBacklog(backlog);
  });
  afterEach(() => {
    useSalonWithdrawalBacklog(previous);
  });

  it('garde de SALON levée dans la fenêtre, mais le fil est CLOS : la ligne ne se rouvre pas', async () => {
    const db = database({ member: false, closed: true, admitsAfterFirstRead: true });
    await backlog.record(salonEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
  });

  it('garde du FIL CLOS levée dans la fenêtre, mais la communauté refuse : la ligne ne se rouvre pas', async () => {
    const db = database({ member: false, closed: true, reopensAfterFirstRead: true });
    await backlog.record(closedEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
  });

  it('AUCUNE garde voisine ne refuse : la ligne se rouvre comme avant (non-régression #21034)', async () => {
    const db = database({ member: false, closed: false, admitsAfterFirstRead: true });
    await backlog.record(salonEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
  });

  it('la garde du fil clos rouverte, et la communauté admet : la ligne se rouvre', async () => {
    const db = database({ member: true, closed: true, reopensAfterFirstRead: true });
    await backlog.record(closedEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
  });

  it('une garde voisine ILLISIBLE ne rouvre rien (fail-closed sur l’absence de preuve)', async () => {
    // La garde propre (salon) lit la conversation aux rangs 1 et 2 et se lève
    // dans la fenêtre ; la voisine (fil clos) lit au rang 3, et c'est elle qui
    // ne conclut pas. Sans preuve que le fil est ouvert, la ligne reste fermée.
    const db = database({ member: false, admitsAfterFirstRead: true, failConversationReadsFrom: 3 });
    await backlog.record(salonEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
  });

  it('DROP PRÉCOCE — la garde de l’entrée ne s’applique plus, une VOISINE refuse : la ligne se referme', async () => {
    // Le chemin dominant : la garde propre est inapplicable DÈS la première
    // lecture, donc la réouverture n’est jamais atteinte. Sans la question
    // posée aux voisines, la ligne est soldée ACTIVE et rien ne la referme.
    const db = database({ member: false, closed: false });
    await backlog.record(closedEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 0 });
  });

  it('DROP PRÉCOCE — aucune voisine ne refuse : l’entrée est soldée et la ligne reste active', async () => {
    const db = database({ member: true, closed: false });
    await backlog.record(closedEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 0, dropped: 1 });
  });

  it('DROP PRÉCOCE — une voisine ILLISIBLE garde l’entrée pour la passe suivante', async () => {
    const db = database({ member: false, closed: false, failConversationReadsFrom: 2 });
    await backlog.record(closedEntry);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(true);
    expect(replayed).toEqual({ closed: 0, kept: 1, dropped: 0 });
    expect(await backlog.pending(10, LATER)).toHaveLength(1);
  });

  it('DEUX GARDES (#23755) de bout en bout : le fil a rouvert, la communauté refuse encore, et la ligne se referme', async () => {
    // Les deux gardes d’une même ligne coexistent au registre (#23755). L’entrée
    // du fil clos ne s’applique plus — le fil a rouvert — mais celle de la
    // communauté refuse toujours, par elle-même comme par la relecture voisine.
    const db = database({ member: false, closed: false });
    await backlog.record(salonEntry);
    await backlog.record(closedEntry);
    expect(await backlog.pending(10, LATER)).toHaveLength(2);

    const replayed = await replayMissedSalonWithdrawals(db.deps, { now: LATER });

    expect(db.state.row.isActive).toBe(false);
    expect(replayed).toEqual({ closed: 1, kept: 0, dropped: 1 });
    expect(await backlog.pending(10, LATER)).toHaveLength(0);
  });

  it('MESURE — le registre garde les DEUX gardes d’une ligne (#23755) : la seconde ne remplace plus la première', async () => {
    const written = createSalonWithdrawalBacklog(() => null);
    await written.record(salonEntry);
    await written.record(closedEntry);

    const pending = await written.pending(10, LATER);

    expect(pending).toHaveLength(2);
    expect(pending.map((entry) => entry.guard ?? null)).toEqual(expect.arrayContaining([CONVERSATION_CLOSED_GUARD, null]));
  });
});
