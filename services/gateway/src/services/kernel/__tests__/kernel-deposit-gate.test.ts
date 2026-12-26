/**
 * L'interrupteur des dépôts du Kernel (#25158, § 6.1) : ouvert, il attend les index uniques dont les dépôts dépendent.
 *
 * @jest-environment node
 */
const mockLog = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog, ...mockLog } }));

import { kernelDepositGate } from '../kernel-deposit-gate';

type Index = { readonly key: Record<string, number>; readonly unique?: boolean; readonly partialFilterExpression?: object };
const ITEM: Index = { key: { vaultId: 1, clientItemId: 1 }, unique: true };
const FOLDER: Index = { key: { vaultId: 1, category: 1 }, unique: true };
const READY = { KernelItem: [ITEM], KernelCategoryKey: [FOLDER] };
const MINUTE = 60_000;

function database(indexes: Record<string, readonly Index[] | undefined>) {
  let served = indexes;
  const commands: object[] = [];
  return {
    commands,
    serve: (next: typeof indexes) => { served = next; },
    prisma: {
      async $runCommandRaw(command: { readonly listIndexes: string }) {
        commands.push(command);
        const firstBatch = served[command.listIndexes];
        if (!firstBatch) throw new Error('ns does not exist');
        return { cursor: { firstBatch: [{ key: { _id: 1 } }, ...firstBatch] }, ok: 1 };
      },
    } as never,
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));
const open = () => true;

beforeEach(() => jest.clearAllMocks());

describe('l’interrupteur ouvert attend ses index', () => {
  it('les deux index en place : les dépôts ouvrent, sans une ligne d’erreur', async () => {
    const { prisma, commands } = database(READY);
    const gate = kernelDepositGate(prisma, { opened: open });
    await settled();
    expect(gate.enabled()).toBe(true);
    expect(commands).toEqual([{ listIndexes: 'KernelCategoryKey' }, { listIndexes: 'KernelItem' }]);
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it.each([
    ['celui des éléments manque', { ...READY, KernelItem: [] }, ['KernelItem(vaultId, clientItemId)']],
    ['celui des dossiers manque', { ...READY, KernelCategoryKey: [] }, ['KernelCategoryKey(vaultId, category)']],
    ['un index sans unicité', { ...READY, KernelItem: [{ key: ITEM.key }] }, ['KernelItem(vaultId, clientItemId)']],
    ['un index partiel', { ...READY, KernelItem: [{ ...ITEM, partialFilterExpression: {} }] }, ['KernelItem(vaultId, clientItemId)']],
    ['les champs dans un autre ordre', { ...READY, KernelItem: [{ key: { clientItemId: 1, vaultId: 1 }, unique: true }] }, ['KernelItem(vaultId, clientItemId)']],
    ['aucune collection', {}, ['KernelCategoryKey(vaultId, category)', 'KernelItem(vaultId, clientItemId)']],
  ])('%s : fermés, et le journal du serveur nomme ce qui manque', async (_, indexes, missing) => {
    const { prisma, commands } = database(indexes);
    const gate = kernelDepositGate(prisma, { opened: open });
    await settled();
    expect(gate.enabled()).toBe(false);
    expect(mockLog.error).toHaveBeenCalledTimes(1);
    expect(mockLog.error).toHaveBeenCalledWith(expect.stringContaining('deposits stay closed'), Object.keys(indexes).length ? undefined : expect.any(Error), { missing });
    expect(commands.every((command) => Object.keys(command).join() === 'listIndexes')).toBe(true);
  });

  it('tant qu’on n’a pas lu, c’est fermé', async () => {
    const { prisma } = database(READY);
    expect(kernelDepositGate(prisma, { opened: open }).enabled()).toBe(false);
    await settled();
  });

  it('se relit au plus une fois par minute, et ouvre sans redémarrer dès que les index sont là', async () => {
    let now = 0;
    const db = database({});
    const gate = kernelDepositGate(db.prisma, { opened: open, now: () => now });
    await settled();
    db.serve(READY);
    now = MINUTE - 1;
    for (let n = 0; n < 5; n++) expect(gate.enabled()).toBe(false);
    await settled();
    expect(db.commands).toHaveLength(2);
    now = MINUTE;
    expect(gate.enabled()).toBe(false);
    await settled();
    expect(gate.enabled()).toBe(true);
    now = 10 * MINUTE;
    gate.enabled();
    expect(db.commands).toHaveLength(4);
  });

  it('interrupteur fermé : rien n’ouvre, et rien ne s’écrit au journal', async () => {
    const { prisma } = database({});
    const gate = kernelDepositGate(prisma, { opened: () => false });
    await settled();
    expect(gate.enabled()).toBe(false);
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it('un seul interrupteur par base, pour toutes les routes', () => {
    const { prisma } = database(READY);
    expect(kernelDepositGate(prisma)).toBe(kernelDepositGate(prisma));
  });
});
