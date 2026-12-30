/**
 * #8682 — sans l'index unique de `mutation_logs`, dix requêtes de même clé s'exécutent dix fois et rien ne le signale.
 *
 * @jest-environment node
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockWarn = jest.fn();
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => ({ warn: (...args: unknown[]) => mockWarn(...args) }) } }));

import { warnWithoutMutationLogIndex } from '../../../services/mutation-log-index-check';

const KEY = { userId: 1, clientMutationId: 1 };
const base = (indexes: readonly object[]) => ({ $runCommandRaw: async () => ({ cursor: { firstBatch: indexes } }) }) as never;

beforeEach(() => { mockWarn.mockClear(); });

describe('le contrôle de l’index du journal des mutations, au démarrage', () => {
  it.each([['mutation_logs_userId_clientMutationId_unique'], ['mutation_logs_userId_clientMutationId_key']])('se tait quand l’index unique est posé, sous le nom %s', async (name) => {
    await warnWithoutMutationLogIndex(base([{ name: '_id_', key: { _id: 1 } }, { name, key: KEY, unique: true }]));

    expect(mockWarn).not.toHaveBeenCalled();
  });

  it.each([
    ['aucun index', []],
    ['un index simple', [{ key: KEY }]],
    ['un index partiel', [{ key: KEY, unique: true, partialFilterExpression: { kind: 'x' } }]],
  ])('avertit une fois, en nommant la migration : %s', async (_case, indexes) => {
    await warnWithoutMutationLogIndex(base(indexes));

    expect(mockWarn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mockWarn.mock.calls)).toContain('2026-05-11-mutation-log');
  });

  it('une lecture refusée avertit et ne fait jamais tomber le démarrage', async () => {
    await expect(warnWithoutMutationLogIndex({ $runCommandRaw: async () => { throw new Error('refusé'); } } as never)).resolves.toBeUndefined();

    expect(mockWarn).toHaveBeenCalledTimes(1);
  });
});
