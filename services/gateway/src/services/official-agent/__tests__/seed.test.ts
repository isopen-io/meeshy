import { describe, expect, it, jest } from '@jest/globals';
import { officialAgentId } from '../account';
import { ensureOfficialAgentAccount } from '../seed';

type Row = { id: string; username: string; role: string };

const world = (rows: Row[] = []) => {
  const users = [...rows];
  const create = jest.fn(async ({ data }: any) => {
    const row = { id: `new-${users.length}`, ...data };
    users.push(row);
    return row;
  });
  const findFirst = jest.fn(async ({ where }: any) => {
    const wanted = typeof where.username === 'string' ? where.username : where.username.equals;
    return users.find((u) => u.username.toLowerCase() === wanted.toLowerCase() && (!where.role || u.role === where.role)) ?? null;
  });
  const logger = { info: jest.fn(), error: jest.fn() };
  return { prisma: { user: { create, findFirst } } as never, create, logger, users };
};

describe('ensureOfficialAgentAccount', () => {
  it('sème un compte IA qui ne peut ni se connecter, ni recevoir d’e-mail', async () => {
    const { prisma, create, logger } = world();
    await ensureOfficialAgentAccount(prisma, logger);
    const { data } = (create.mock.calls[0] as any)[0];
    expect(data).toMatchObject({ username: 'meeshy_ia', role: 'AGENT', displayName: 'Meeshy', password: null, emailVerifiedAt: null });
    expect(data.email).toMatch(/\.invalid$/);
    expect(data.phoneNumber).toBeUndefined();
  });

  it('le sème introuvable et injoignable : ni recherche, ni demande de contact, ni appel, ni présence', async () => {
    const { prisma, create, logger } = world();
    await ensureOfficialAgentAccount(prisma, logger);
    const { data } = (create.mock.calls[0] as any)[0];
    expect(data.userPreferences.create.privacy).toMatchObject({
      hideProfileFromSearch: true,
      allowContactRequests: false,
      allowGroupInvites: false,
      acceptCallsFromNonContacts: false,
      showOnlineStatus: false,
      showLastSeen: false,
      notifyContactsOnReturn: false,
    });
  });

  it('ne crée rien au démarrage suivant', async () => {
    const { prisma, create, logger } = world([{ id: 'a', username: 'meeshy_ia', role: 'AGENT' }]);
    await ensureOfficialAgentAccount(prisma, logger);
    expect(create).not.toHaveBeenCalled();
  });

  it('n’adopte jamais le compte d’une personne qui porte déjà ce pseudo', async () => {
    const { prisma, create, logger } = world([{ id: 'humain', username: 'Meeshy_IA', role: 'USER' }]);
    await ensureOfficialAgentAccount(prisma, logger);
    expect(create).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
    await expect(officialAgentId(prisma)).resolves.toBeNull();
  });

  it('se trouve aussitôt semé, sans attendre la minute d’absence', async () => {
    const { prisma, logger } = world();
    await expect(officialAgentId(prisma)).resolves.toBeNull();
    await ensureOfficialAgentAccount(prisma, logger);
    await expect(officialAgentId(prisma)).resolves.toBe('new-0');
  });

  it('deux démarrages simultanés ne font pas tomber le second', async () => {
    const { prisma, create, logger, users } = world();
    create.mockImplementationOnce(async ({ data }: any) => {
      users.push({ id: 'other-gateway', ...data });
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    });
    await expect(ensureOfficialAgentAccount(prisma, logger)).resolves.toBeUndefined();
    await expect(officialAgentId(prisma)).resolves.toBe('other-gateway');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('une adresse déjà prise laisse l’agent absent, et le journal le dit', async () => {
    const { prisma, create, logger } = world();
    create.mockImplementationOnce(async () => {
      throw Object.assign(new Error('unique'), { code: 'P2002' });
    });
    await ensureOfficialAgentAccount(prisma, logger);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
