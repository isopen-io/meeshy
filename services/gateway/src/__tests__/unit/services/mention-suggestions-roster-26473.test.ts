/**
 * Chaque lettre après « @ » ne recharge pas les fiches de tous les membres (#26473).
 *
 * La liste filtre des noms : la lettre suivante repose la même question aux mêmes
 * personnes. Leurs fiches se gardent donc une minute, par conversation. QUI est
 * membre se relit à chaque lettre : un arrivé se propose tout de suite, un parti
 * plus du tout.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { withBlockRawRead } from '../../helpers/block-raw-read';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));

import { MentionSuggestionFinder } from '../../../services/mentions/mentionSuggestions';

const CONVERSATION = 'c'.repeat(24);
const ME = 'f'.repeat(24);
const id = (n: number): string => n.toString(16).padStart(24, '0');
const MEMBERS = 250;
const LONGEST_READ = 100;

const account = (n: number, username = `alix${n}`) => ({
  id: id(n), username, firstName: null, lastName: null, displayName: null, avatar: null, equippedAvatarRing: null, blockedUserIds: [],
});

function world() {
  const accounts = Array.from({ length: MEMBERS }, (_, n) => account(n));
  const state = { accounts, memberIds: accounts.map((a) => a.id), accountsRead: [] as number[], cacheDown: false };
  const stored = new Map<string, string>();
  const cache = {
    get: async (key: string) => {
      if (state.cacheDown) throw new Error('cache down');
      return stored.get(key) ?? null;
    },
    set: async (key: string, value: string) => { stored.set(key, value); },
    keys: async (pattern: string) => [...stored.keys()].filter((key) => key.startsWith(pattern.replace('*', ''))),
    del: async (key: string) => { stored.delete(key); },
  };
  const participations = () => [ME, ...state.memberIds].map((userId) => ({ conversationId: CONVERSATION, userId, isActive: true, bannedAt: null, leftAt: null }));
  const prisma = {
    conversation: { findUnique: async () => ({ id: CONVERSATION, type: 'group' }) },
    participant: {
      findFirst: async () => ({ id: 'p-me' }),
      findMany: async ({ where, include }: { where: MongoDocument; include?: { user?: unknown } }) => {
        const rows = participations().filter((row) => matchesMongoWhere(row, where));
        if (!include?.user) return rows;
        // La jointure de Prisma : une seconde lecture, avec tous les identifiants d'un coup.
        state.accountsRead.push(rows.length);
        return rows.map((row) => ({ ...row, user: state.accounts.find((a) => a.id === row.userId) ?? null }));
      },
    },
    conversationMessageStats: { findUnique: async () => ({ participantStats: { [id(200)]: { lastMessageAt: '2026-12-25T10:00:00.000Z' } } }) },
    user: withBlockRawRead({
      findUnique: async () => ({ blockedUserIds: [] }),
      findFirst: async () => null,
      findMany: async ({ where }: { where: MongoDocument }) => {
        const asked = (where.id as { in?: string[] } | undefined)?.in;
        if (asked) state.accountsRead.push(asked.length);
        return state.accounts.filter((row) => matchesMongoWhere(row, where));
      },
    }),
    userRelation: { findMany: async () => [] },
    friendRequest: { findMany: async () => [] },
    userPreferences: { findMany: async () => [] },
  };
  const finder = new MentionSuggestionFinder(prisma as never, cache as never);
  const type = async (query: string) => (await finder.forConversation(CONVERSATION, ME, query)).map((s) => s.username);
  return { state, finder, type };
}

describe('la liste « @ » d’une conversation de 250 membres', () => {
  it('lit la fiche de chaque membre une fois pour trois lettres, par lectures de cent au plus', async () => {
    const { state, type } = world();
    await type('a');
    await type('al');
    await type('ali');
    expect(Math.max(...state.accountsRead)).toBeLessThanOrEqual(LONGEST_READ);
    expect(state.accountsRead.reduce((total, count) => total + count, 0)).toBe(MEMBERS);
  });

  it('garde l’ordre : qui a écrit ici d’abord, puis par nom', async () => {
    const { type } = world();
    const first = await type('a');
    const second = await type('al');
    expect(first.slice(0, 3)).toEqual(['alix200', 'alix0', 'alix1']);
    expect(second).toEqual(first);
  });

  it('propose tout de suite un membre arrivé entre deux lettres', async () => {
    const { state, type } = world();
    await type('z');
    state.accounts.push(account(900, 'zoe'));
    state.memberIds.push(id(900));
    expect(await type('zo')).toEqual(['zoe']);
  });

  it('ne propose plus un membre parti entre deux lettres', async () => {
    const { state, type } = world();
    expect(await type('alix249')).toEqual(['alix249']);
    state.memberIds = state.memberIds.filter((memberId) => memberId !== id(249));
    expect(await type('x249')).toEqual([]);
  });

  it('oublie les fiches quand la conversation est invalidée', async () => {
    const { state, finder, type } = world();
    await type('a');
    state.accounts[3] = account(3, 'renamed');
    await finder.invalidateConversation(CONVERSATION);
    expect(await type('ren')).toEqual(['renamed']);
  });

  it('se passe du cache quand il ne répond pas', async () => {
    const { state, type } = world();
    state.cacheDown = true;
    expect(await type('alix200')).toEqual(['alix200']);
  });
});
