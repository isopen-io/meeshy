import { describe, it, expect, jest } from '@jest/globals';
import { loadConversationListActivity } from '../list-activity';

/**
 * #20986, côté REST — `GET /conversations` servait le même extrait que le fan-out,
 * et c'est ce qui rendait le défaut IRRÉPARABLE par rafraîchissement.
 *
 * Deux faits mesurés avant d'écrire, et le second corrige l'issue :
 *
 *  1. **`userMessageDeletion` manquait aux DEUX consommateurs** — zéro
 *     occurrence dans `last-reaction.ts`, `list-activity.ts` et
 *     `emitConversationActivityUpdate.ts` ;
 *  2. **`clearHistoryBefore` ne manquait qu'au temps réel.** Ce chemin-ci le
 *     replie déjà dans le PLANCHER qu'il sert par conversation (`core-list.ts`,
 *     `historyFloorFor` : `max(historyFloors, clearHistoryBefore)`), donc le
 *     seuil y est honoré avant que la résolution ne commence.
 *
 * Et le point 2 est l'argument du lot plutôt qu'une excuse : **une loi qui vit
 * chez UN appelant est une loi que l'autre appelant n'a pas.** C'est exactement
 * pourquoi elle descend dans la résolution, où les deux la paient.
 *
 * @jest-environment node
 */

const NOW = new Date('2026-11-29T12:00:00Z');
const MESSAGE_AT = new Date('2026-11-29T10:00:00Z');

const reactionRow = {
  id: 'r1',
  emoji: '👍',
  createdAt: new Date('2026-11-29T11:00:00Z'),
  participantId: 'p-alice',
  participant: { id: 'p-alice', userId: 'u-alice', displayName: 'Alice', user: null },
  message: {
    id: 'm1',
    senderId: 'p-bob',
    createdAt: MESSAGE_AT,
    deletedAt: null,
    content: 'Le code est 4521',
    originalLanguage: 'fr',
    translations: null,
    sender: { userId: 'u-bob' },
  },
};

const makePrisma = (options: { hidden?: readonly string[]; probeFails?: boolean } = {}) => ({
  reaction: { findMany: jest.fn(async () => [reactionRow] as unknown[]) },
  callSession: { findMany: jest.fn(async () => [] as unknown[]) },
  userMessageDeletion: {
    findMany: jest.fn(async (_args: unknown) => {
      if (options.probeFails) throw new Error('mongo down');
      return (options.hidden ?? []).map((messageId) => ({ messageId }));
    }),
  },
});

const load = async (
  options: { hidden?: readonly string[]; probeFails?: boolean; userId?: string | null } = {},
) => {
  const prisma = makePrisma(options);
  const activity = await loadConversationListActivity(
    prisma as never,
    [{ id: 'c1', lastReactionId: 'r1', activeCallId: null }],
    {
      viewerLanguages: ['fr'],
      historyFloorFor: () => null,
      userId: options.userId === undefined ? 'u-carol' : options.userId,
    },
    NOW,
  );
  return { prisma, lastReaction: activity.get('c1')?.lastReaction };
};

describe('#20986 — la ligne REST se tait aussi sur un message réagi masqué POUR MOI', () => {
  it('se TAIT quand le lecteur a fait « supprimer pour moi » sur le message réagi', async () => {
    expect((await load({ hidden: ['m1'] })).lastReaction).toBeNull();
  });

  it('sert l’extrait quand il n’a rien masqué — le témoin de non-régression', async () => {
    expect((await load()).lastReaction).toMatchObject({ emoji: '👍', excerpt: 'Le code est 4521' });
  });

  it('se TAIT quand la sonde tombe — le même arbitrage fail-CLOSED que le fan-out', async () => {
    // La moitié « appel » de cette lecture reste fail-closed PAR MOITIÉ : une
    // ligne sans réaction reste une ligne juste, jamais une page en erreur.
    expect((await load({ probeFails: true })).lastReaction).toBeNull();
  });

  it('ne sonde RIEN pour un invité de lien — il n’a aucune ligne dans ces tables, et ce n’est pas « unknown »', async () => {
    const h = await load({ userId: null });

    expect(h.prisma.userMessageDeletion.findMany).not.toHaveBeenCalled();
    // `visible`, donc l'extrait est servi : un lecteur sans compte ne masque
    // rien, et le faire taire serait retirer une ligne à toute une population.
    expect(h.lastReaction).toMatchObject({ emoji: '👍' });
  });

  it('sonde les messages RÉAGIS de la page, en UNE lecture indexée', async () => {
    const h = await load();

    expect(h.prisma.userMessageDeletion.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.userMessageDeletion.findMany).toHaveBeenCalledWith({
      where: { userId: 'u-carol', messageId: { in: ['m1'] } },
      select: { messageId: true },
    });
  });
});
