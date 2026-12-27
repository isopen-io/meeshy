/**
 * @jest-environment node
 */
const logged = jest.fn();
jest.mock('../../../utils/logger-enhanced', () => {
  const actual = jest.requireActual('../../../utils/logger-enhanced');
  return { ...actual, enhancedLogger: { ...actual.enhancedLogger, child: () => ({ ...actual.enhancedLogger, error: (...args: unknown[]) => logged(...args) }) } };
});

import { reactionCounterWritesOf } from '../../../__tests__/helpers/reaction-counter-writes';
import { eraseCountedReactions, writeCountedReaction, type ReactedContent } from '../reactionCounters';

const content: ReactedContent = { collection: 'Post', id: '507f1f77bcf86cd799439033', emoji: '❤️' };
const moved = (by: number, stamped: boolean) => ({ ...content, by, stamped });
const client = (run = jest.fn(async (_command: unknown): Promise<unknown> => ({ ok: 1 }))) => ({ run, prisma: { $runCommandRaw: run } as never });

beforeEach(() => logged.mockClear());

describe('writeCountedReaction', () => {
  it('compte, écrit la ligne, puis seulement date le contenu', async () => {
    const { run, prisma } = client();
    const seenByWrite: unknown[] = [];

    const row = await writeCountedReaction(prisma, content, async () => {
      seenByWrite.push(...reactionCounterWritesOf(run));
      return 'ligne';
    });

    expect(row).toBe('ligne');
    expect(seenByWrite).toEqual([moved(1, false)]);
    expect(reactionCounterWritesOf(run)).toEqual([moved(1, false), moved(0, true)]);
  });

  it('une ligne non écrite rend son compte, et son erreur remonte telle quelle', async () => {
    const { run, prisma } = client();
    const duplicate = { code: 'P2002' };

    await expect(writeCountedReaction(prisma, content, () => Promise.reject(duplicate))).rejects.toBe(duplicate);

    expect(reactionCounterWritesOf(run)).toEqual([moved(1, false), moved(-1, false)]);
  });

  it('un compteur en échec laisse la réaction écrite, se journalise, et se rattrape après la ligne', async () => {
    const { run, prisma } = client(jest.fn(async (_command: unknown): Promise<unknown> => ({ ok: 1 })).mockRejectedValueOnce(new Error('indisponible')));

    await expect(writeCountedReaction(prisma, content, async () => 'ligne')).resolves.toBe('ligne');

    expect(reactionCounterWritesOf(run)).toEqual([moved(1, false), moved(1, true)]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith('reaction counters not moved', expect.objectContaining({ message: 'indisponible' }), { collection: 'Post', contentId: content.id, by: 1 });
  });

  it('un compte jamais pris n’est jamais rendu', async () => {
    const { run, prisma } = client(jest.fn(async (_command: unknown): Promise<unknown> => { throw new Error('indisponible'); }));

    await expect(writeCountedReaction(prisma, content, () => Promise.reject(new Error('base perdue')))).rejects.toThrow('base perdue');

    expect(reactionCounterWritesOf(run)).toEqual([moved(1, false)]);
  });

  it.each(['$oid', '$x', 'a\0b'])('refuse le nom %j avant toute écriture', async (emoji) => {
    const { run, prisma } = client();
    const write = jest.fn(async () => 'ligne');

    await expect(writeCountedReaction(prisma, { ...content, emoji }, write)).rejects.toThrow('Invalid emoji format');

    expect(run).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('eraseCountedReactions', () => {
  it('décompte ce que la base a réellement effacé, après l’effacement', async () => {
    const { run, prisma } = client();

    await expect(eraseCountedReactions(prisma, content, async () => {
      expect(run).not.toHaveBeenCalled();
      return { count: 2 };
    })).resolves.toBe(2);

    expect(reactionCounterWritesOf(run)).toEqual([moved(-2, true)]);
  });

  it('rien d’effacé : le contenu n’est pas touché', async () => {
    const { run, prisma } = client();
    await expect(eraseCountedReactions(prisma, content, async () => ({ count: 0 }))).resolves.toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('un compteur en échec ne défait pas le retrait, et se journalise', async () => {
    const { prisma } = client(jest.fn(async (_command: unknown): Promise<unknown> => { throw new Error('indisponible'); }));
    await expect(eraseCountedReactions(prisma, content, async () => ({ count: 1 }))).resolves.toBe(1);
    expect(logged).toHaveBeenCalledTimes(1);
  });
});
