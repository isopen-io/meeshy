/**
 * @jest-environment node
 *
 * #26475 — quand redemander un lot : l'échec est passager, et rien de compté ne recompterait.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { countLot, UncountedEventsError, type CountingLot } from '../countingLot';

const failure = (code?: string, message = 'base indisponible') => Object.assign(new Error(message), { code });

const bench = (claimed: readonly string[]) => {
  const $runCommandRaw = jest.fn(async (_command: Record<string, unknown>) => ({ ok: 1 }));
  const receipts = { replays: new Set<string>(), claimed: new Map(claimed.map((item) => [item, `reçu-${item}`])) };
  const returned = () => $runCommandRaw.mock.calls.flatMap(([command]) =>
    (command as { deletes: { q: { eventKey: { $in: string[] } } }[] }).deletes.flatMap(({ q }) => q.eventKey.$in));
  const run = (effects: (lot: CountingLot<string>) => void) =>
    countLot({ $runCommandRaw }, receipts, async (lot) => { effects(lot); lot.askForReplay(); return 'enregistré'; });
  return { run, returned };
};

describe('countLot', () => {
  it('tout a compté : aucun reçu n’est rendu', async () => {
    const { run, returned } = bench(['a', 'b']);
    expect(await run((lot) => lot.counted(['a', 'b']))).toBe('enregistré');
    expect(returned()).toEqual([]);
  });

  it('un échec passager redemande le lot, et rend le seul reçu qui n’a pas compté', async () => {
    const { run, returned } = bench(['a', 'b']);
    await expect(run((lot) => { lot.counted(['a']); lot.failed(failure('P2024')); })).rejects.toThrow(UncountedEventsError);
    expect(returned()).toEqual(['reçu-b']);
  });

  it('un élément compté SANS reçu recompterait : le lot n’est pas redemandé, le reçu perdu est rendu quand même', async () => {
    const { run, returned } = bench(['b']);
    expect(await run((lot) => { lot.counted(['a']); lot.failed(failure('P2024')); })).toBe('enregistré');
    expect(returned()).toEqual(['reçu-b']);
  });

  it.each([['P2023'], ['P2032']])('%s échouera toujours : le lot n’est pas redemandé', async (code) => {
    const { run } = bench(['a']);
    expect(await run((lot) => lot.failed(failure(code)))).toBe('enregistré');
  });

  it('un échec définitif à côté d’un échec passager n’empêche pas de redemander', async () => {
    const { run } = bench(['a', 'b']);
    await expect(run((lot) => { lot.failed(failure('P2023')); lot.failed(failure('P2034')); })).rejects.toThrow('P2034');
  });

  it('l’erreur redonnée ne recopie jamais le message de la base, qui porte des identifiants (#10782)', async () => {
    const { run } = bench(['a']);
    const reader = '507f1f77bcf86cd799439099';
    const error = await run((lot) => lot.failed(failure('P2010', `where: { userId: "${reader}" }`))).catch((e: Error) => e);
    expect(JSON.stringify([(error as Error).message, (error as Error).stack])).not.toContain(reader);
  });
});
