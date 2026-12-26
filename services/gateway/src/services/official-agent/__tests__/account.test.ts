import { describe, expect, it, jest } from '@jest/globals';
import { forgetOfficialAgentId, officialAgentId } from '../account';

const clientWith = (...answers: Array<{ id: string } | null>) => {
  const findFirst = jest.fn<any>();
  answers.forEach((answer) => findFirst.mockResolvedValueOnce(answer));
  return { client: { user: { findFirst } } as never, findFirst };
};

describe('officialAgentId', () => {
  it('exige le pseudo ET le rôle, sur un compte actif', async () => {
    const { client, findFirst } = clientWith({ id: 'agent-1' });
    await expect(officialAgentId(client)).resolves.toBe('agent-1');
    expect(findFirst).toHaveBeenCalledWith({
      where: { username: 'meeshy_ia', role: 'AGENT', isActive: true },
      select: { id: true },
    });
  });

  it('ne relit pas un compte déjà trouvé', async () => {
    const { client, findFirst } = clientWith({ id: 'agent-1' });
    await officialAgentId(client);
    await expect(officialAgentId(client)).resolves.toBe('agent-1');
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('relit un compte trouvé au bout de cinq minutes : désactivé, l’agent se tait', async () => {
    const { client } = clientWith({ id: 'agent-1' }, null);
    await expect(officialAgentId(client, () => 0)).resolves.toBe('agent-1');
    await expect(officialAgentId(client, () => 299_999)).resolves.toBe('agent-1');
    await expect(officialAgentId(client, () => 300_001)).resolves.toBeNull();
  });

  it('ne garde l’absence qu’une minute : le compte se sème au démarrage', async () => {
    const { client, findFirst } = clientWith(null, { id: 'agent-1' });
    await expect(officialAgentId(client, () => 0)).resolves.toBeNull();
    await expect(officialAgentId(client, () => 59_999)).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
    await expect(officialAgentId(client, () => 60_001)).resolves.toBe('agent-1');
  });

  it('oublie sur demande', async () => {
    const { client } = clientWith(null, { id: 'agent-1' });
    await officialAgentId(client);
    forgetOfficialAgentId(client);
    await expect(officialAgentId(client)).resolves.toBe('agent-1');
  });
});
