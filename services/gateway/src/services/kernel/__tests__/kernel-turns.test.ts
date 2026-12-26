/** Une demande de place à la fois par coffre (#25158), et aucune qui retienne les autres. */
import { itemBody, kernelWorld } from './kernel-deposit-world';
import { kernelTurns } from '../kernel-turns';

const held = () => {
  let release!: () => void;
  const until = new Promise<void>((resolve) => { release = resolve; });
  return { until, release };
};
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('chacun son tour', () => {
  it('l’une après l’autre, dans l’ordre d’arrivée ; un échec va à son appelant et n’arrête pas la suite', async () => {
    const turns = kernelTurns();
    const seen: string[] = [];
    const ask = (name: string, fails = false) => turns('coffre', async () => {
      seen.push(`début ${name}`);
      await settle();
      seen.push(`fin ${name}`);
      if (fails) throw new Error(name);
      return name;
    });
    const answers = await Promise.allSettled([ask('a'), ask('b', true), ask('c')]);
    expect(seen).toEqual(['début a', 'fin a', 'début b', 'fin b', 'début c', 'fin c']);
    expect(answers).toEqual([{ status: 'fulfilled', value: 'a' }, { status: 'rejected', reason: new Error('b') }, { status: 'fulfilled', value: 'c' }]);
  });

  it('deux coffres ne s’attendent pas', async () => {
    const turns = kernelTurns();
    const first = held();
    const slow = turns('un', () => first.until);
    const answered = jest.fn();
    const other = turns('deux', async () => 'libre').then(answered);
    await settle();
    // Tout de suite : après la durée d'un tour, une file commune répondrait aussi.
    expect(answered).toHaveBeenCalledWith('libre');
    first.release();
    await Promise.all([slow, other]);
  });

  it('une demande qui ne finit pas laisse passer la suivante, et sa réponse arrive quand même', async () => {
    jest.useFakeTimers();
    try {
      const turns = kernelTurns(5_000);
      const first = held();
      const slow = turns('coffre', async () => { await first.until; return 'enfin'; });
      const next = jest.fn(async () => 'suivante');
      const answer = turns('coffre', next);
      await jest.advanceTimersByTimeAsync(4_999);
      expect(next).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(await answer).toBe('suivante');
      first.release();
      expect(await slow).toBe('enfin');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  describe('une longueur maximale par coffre (#26565)', () => {
    const AGAIN = { code: 'UNAVAILABLE', details: { retryAfter: 2 } };
    /** Deux demandes au plus ; `first` ne répond que lorsqu'on la relâche. */
    const fullLine = () => {
      const turns = kernelTurns(5_000, 2);
      const first = held();
      const slow = turns('coffre', async () => { await first.until; return 'enfin'; });
      const second = turns('coffre', async () => 'deuxième');
      return { turns, first, slow, second };
    };

    it('au-delà, la demande n’attend pas : elle recommencera, et une réponse libère une place', async () => {
      const { turns, first, slow, second } = fullLine();
      const beyond = jest.fn(async () => 'de trop');
      await expect(turns('coffre', beyond)).rejects.toMatchObject(AGAIN);
      expect(beyond).not.toHaveBeenCalled();
      expect(await turns('un autre coffre', async () => 'libre')).toBe('libre');
      first.release();
      expect(await Promise.all([slow, second])).toEqual(['enfin', 'deuxième']);
      expect(await turns('coffre', async () => 'ensuite')).toBe('ensuite');
    });

    it('un échec libère sa place aussi', async () => {
      const turns = kernelTurns(5_000, 1);
      await expect(turns('coffre', async () => { throw new Error('refus'); })).rejects.toThrow('refus');
      expect(await turns('coffre', async () => 'ensuite')).toBe('ensuite');
    });

    it('une demande qui a dépassé son tour compte tant qu’elle n’a pas répondu : une base en panne n’accumule rien', async () => {
      jest.useFakeTimers();
      try {
        const { turns, first, slow, second } = fullLine();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(await second).toBe('deuxième');
        const third = held();
        const waiting = turns('coffre', () => third.until);
        await expect(turns('coffre', async () => 'de trop')).rejects.toMatchObject(AGAIN);
        first.release();
        third.release();
        await Promise.all([slow, waiting]);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('un ajout avec code n’attend pas derrière un dépôt', async () => {
    const w = await kernelWorld();
    const { kernelItem } = w.prisma;
    const { create } = kernelItem;
    const writing = held();
    const inside = held();
    kernelItem.create = async (args: unknown) => {
      kernelItem.create = create;
      inside.release();
      await writing.until;
      return create(args);
    };
    const deposit = w.start('sans-code');
    await inside.until;
    expect((await w.withCode('POST', '/kernel/items', itemBody('avec-code'))).status).toBe(200);
    writing.release();
    expect((await deposit).status).toBe(200);
  });

  it('les dépôts d’un même coffre cherchent leur place l’un après l’autre, les ajouts avec code aussi', async () => {
    const w = await kernelWorld();
    const { kernelItem } = w.prisma;
    const { create } = kernelItem;
    let writing = 0;
    let most = 0;
    kernelItem.create = async (args: unknown) => {
      writing += 1;
      most = Math.max(most, writing);
      await settle();
      const row = await create(args);
      await settle();
      writing -= 1;
      return row;
    };
    const statuses = async (ask: (name: string) => Promise<{ status: number }>) => (await Promise.all(['a', 'b', 'c', 'd'].map(ask))).map(({ status }) => status);
    expect(await statuses((name) => w.start(name))).toEqual([200, 200, 200, 200]);
    expect(await statuses((name) => w.withCode('POST', '/kernel/items', itemBody(`code-${name}`)))).toEqual([200, 200, 200, 200]);
    expect(most).toBe(1);
  });
});
