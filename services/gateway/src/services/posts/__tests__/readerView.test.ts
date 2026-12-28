import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { readerViewsInTurn } from '../readerView';

/** #26558 — l'ordre des lots de vues d'un même lecteur. */
describe('readerViewsInTurn', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('attend le lot précédent du même lecteur, jamais celui d’un autre', async () => {
    const written: string[] = [];
    const release: Array<() => void> = [];
    const first = readerViewsInTurn('alice', () => new Promise<void>((done) => { release.push(done); }).then(() => { written.push('ouverture'); }));
    const second = readerViewsInTurn('alice', async () => { written.push('sortie'); });
    await readerViewsInTurn('bob', async () => { written.push('bob'); });

    expect(written).toEqual(['bob']);
    release.forEach((done) => done());
    await Promise.all([first, second]);
    expect(written).toEqual(['bob', 'ouverture', 'sortie']);
  });

  it('un lot en échec rend son erreur et laisse passer le suivant', async () => {
    const refused = readerViewsInTurn('alice', () => Promise.reject(new Error('base indisponible')));
    const next = readerViewsInTurn('alice', async () => 'compté');

    await expect(refused).rejects.toThrow('base indisponible');
    await expect(next).resolves.toBe('compté');
  });

  it('un lot qui ne finit jamais ne retient pas le lecteur plus de dix secondes', async () => {
    jest.useFakeTimers();
    void readerViewsInTurn('alice', () => new Promise(() => undefined));
    const next = readerViewsInTurn('alice', async () => 'compté');

    await jest.advanceTimersByTimeAsync(10_000);
    await expect(next).resolves.toBe('compté');
  });
});
