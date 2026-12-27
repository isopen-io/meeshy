import { describe, it, expect, jest } from '@jest/globals';
import { withRetry } from '../write-conflict-retry';

const failure = (code: string) => Object.assign(new Error(code), { code });

describe('withRetry', () => {
  it('rejoue une transaction annulée sur un conflit d’écriture, et rend son résultat', async () => {
    const operation = jest.fn<() => Promise<string>>().mockRejectedValueOnce(failure('P2034')).mockResolvedValueOnce('écrit');
    await expect(withRetry(operation, 3, 1)).resolves.toBe('écrit');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('tient quatre conflits de suite : ce que vit une publication que beaucoup regardent en même temps', async () => {
    const operation = jest.fn<() => Promise<string>>();
    Array.from({ length: 4 }).forEach(() => operation.mockRejectedValueOnce(failure('P2034')));
    operation.mockResolvedValueOnce('écrit');
    await expect(withRetry(operation, undefined, 1)).resolves.toBe('écrit');
  });

  it('rend le conflit quand les essais sont épuisés', async () => {
    const conflict = failure('P2034');
    const operation = jest.fn<() => Promise<string>>().mockRejectedValue(conflict);
    await expect(withRetry(operation, 2, 1)).rejects.toBe(conflict);
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('ne rejoue aucune autre erreur', async () => {
    const operation = jest.fn<() => Promise<string>>().mockRejectedValue(failure('P2002'));
    await expect(withRetry(operation, 3, 1)).rejects.toMatchObject({ code: 'P2002' });
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
