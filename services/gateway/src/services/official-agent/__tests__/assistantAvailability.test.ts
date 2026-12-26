import { describe, expect, it, jest } from '@jest/globals';
import { assistantAvailability, type AssistantStatus } from '../assistantAvailability';

const setup = ({ opened = true as boolean | null, account = true, status = async (): Promise<AssistantStatus> => ({ ready: true, provider: 'anthropic' }) } = {}) => {
  const clock = { at: 0 };
  const ask = jest.fn(status);
  const findFirst = jest.fn(async () => (opened === null ? null : { assistantEnabled: opened }));
  const prisma = { user: { findFirst: async () => (account ? { id: 'agent' } : null) }, agentGlobalConfig: { findFirst } };
  const report = jest.fn();
  return { clock, ask, findFirst, report, read: assistantAvailability({ prisma: prisma as never, status: ask, report, now: () => clock.at }) };
};

describe('assistantAvailability (#24284)', () => {
  it('prêt quand il est ouvert, que son compte existe et que le service répond', async () => {
    await expect(setup().read()).resolves.toEqual({ state: 'ready', provider: 'anthropic' });
  });

  it.each([[{ opened: false }], [{ opened: null }], [{ account: false }]])('fermé : %j, sans interroger le service', async (world) => {
    const w = setup(world);
    await expect(w.read()).resolves.toEqual({ state: 'off', provider: null });
    expect(w.ask).not.toHaveBeenCalled();
  });

  it('fermé quand le service n’est pas déployé ou que la base ne répond pas', async () => {
    const report = jest.fn();
    const prisma = { user: { findFirst: async () => ({ id: 'agent' }) }, agentGlobalConfig: { findFirst: async () => { throw new Error('mongo'); } } };
    await expect(assistantAvailability({ prisma: prisma as never, status: null, report })()).resolves.toMatchObject({ state: 'off' });
    await expect(assistantAvailability({ prisma: prisma as never, status: async () => ({ ready: true, provider: null }), report })()).resolves.toMatchObject({ state: 'off' });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('en panne quand le service ne répond pas, et le redemande vite', async () => {
    const answers = [new Error('refused'), null];
    const w = setup({ status: async () => { const next = answers.shift(); if (next) throw next; return { ready: true, provider: 'openai' }; } });
    await expect(w.read()).resolves.toEqual({ state: 'down', provider: null });
    w.clock.at = 10_001;
    await expect(w.read()).resolves.toEqual({ state: 'ready', provider: 'openai' });
  });

  it('prêt sans dire qui lira les messages vaut une panne : personne ne peut l’avoir accepté', async () => {
    await expect(setup({ status: async () => ({ ready: true, provider: null }) }).read()).resolves.toEqual({ state: 'down', provider: null });
  });

  it('ne demande qu’une fois au service, même à plusieurs, et relit l’interrupteur à chaque fois', async () => {
    const w = setup();
    await Promise.all([w.read(), w.read(), w.read()]);
    await w.read();
    expect(w.ask).toHaveBeenCalledTimes(1);
    expect(w.findFirst).toHaveBeenCalledTimes(4);
  });
});
