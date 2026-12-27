import { describe, expect, it } from '@jest/globals';
import { findConversationsIn, participationsOf, type DirectDoc } from '../../../__tests__/helpers/direct-pair-world';
import { findFirstIn, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { KeyedMutex } from '../../../utils/keyed-mutex';
import {
  activateAgent, agentState, AgentAccountMissing, AgentConsentOutdated, AgentUnavailableForActivation, deactivateAgent, forgetAgentExchange,
  saveAgentSettings, type ActivationDeps,
} from '../activation';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const TERMS = 'v1:anthropic';

function world({ availability = { state: 'ready', provider: 'anthropic' }, agentExists = true, host = true, createFails = false } = {}) {
  const awa: MongoDocument = { id: 'awa', aiAgentConsentAt: null, aiAgentConsentVersion: null, userPreferences: null };
  const agent: MongoDocument = { id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true };
  const people = [awa, ...(agentExists ? [agent] : [])];
  const conversations: DirectDoc[] = [];
  const welcomed: string[] = [];
  const stopped: string[] = [];
  const locks = new KeyedMutex();
  const prisma = {
    user: {
      findFirst: findFirstIn(people),
      findUnique: async ({ where }: { where: { id: string } }) => people.find((row) => row.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: MongoDocument }) =>
        Object.assign(people.find((row) => row.id === where.id)!, data),
    },
    participant: { findMany: participationsOf(conversations) },
    conversation: findConversationsIn(conversations),
  };
  const deps: ActivationDeps = {
    prisma: prisma as never,
    host: host
      ? ({
          assistant: { answer: async () => undefined, welcome: async ({ conversationId }: { conversationId: string }) => { welcomed.push(conversationId); }, stop: (userId: string) => { stopped.push(`${userId} ${String(awa.aiAgentConsentAt)}`); } },
          availability: async () => availability,
          quota: { remaining: async () => 12 },
        } as never)
      : null,
    policyVersion: 'v1',
    createConversation: async ({ userId, peerId }) => {
      if (createFails) throw new Error('mongo down');
      const id = `dm${conversations.length + 1}`;
      conversations.push({ id, type: 'direct', encryptionMode: 'server', createdAt: NOW, participants: [userId, peerId].map((member) => ({ userId: member, isActive: true })) });
      return { id };
    },
    exclusively: (key, run) => locks.runExclusive(key, run),
    forget: async () => { conversations.forEach((conversation) => Object.assign(conversation, { deletedAt: NOW })); return true; },
    mergeSettings: async (_userId, patch) => { awa.userPreferences = { agent: patch }; },
    now: () => NOW,
  };
  return { deps, awa, agent, conversations, welcomed, stopped };
}

describe('L’agent dans les Réglages (#24284)', () => {
  it('avant activation : éteint, sans conversation, réglages par défaut', async () => {
    const { deps } = world();
    await expect(agentState(deps, 'awa')).resolves.toEqual({
      available: true, provider: 'anthropic', granted: false, grantedAt: null, policyVersion: TERMS, conversationId: null,
      quota: { limit: 30, remaining: 12 }, settings: { tone: 'friendly', length: 'short', language: null, interests: [], avoid: [] },
    });
  });

  it('activer accorde, ouvre la conversation et dit bonjour une fois', async () => {
    const w = world();
    const state = await activateAgent(w.deps, 'awa', TERMS);
    expect(state).toMatchObject({ granted: true, grantedAt: NOW.toISOString(), conversationId: 'dm1' });
    expect(w.awa.aiAgentConsentVersion).toBe(TERMS);
    await activateAgent(w.deps, 'awa', TERMS);
    expect(w.conversations).toHaveLength(1);
    expect(w.welcomed).toEqual(['dm1']);
  });

  it('couper puis réactiver garde la même conversation, sans second bonjour', async () => {
    const w = world();
    await activateAgent(w.deps, 'awa', TERMS);
    const off = await deactivateAgent(w.deps, 'awa');
    expect(off).toMatchObject({ granted: false, grantedAt: null, conversationId: 'dm1' });
    expect(w.awa.aiAgentConsentVersion).toBeNull();
    await activateAgent(w.deps, 'awa', TERMS);
    expect(w.conversations).toHaveLength(1);
    expect(w.welcomed).toEqual(['dm1']);
  });

  it.each([
    ['le service est en panne', { availability: { state: 'down', provider: 'anthropic' } }],
    ['l’administration l’a coupé', { availability: { state: 'off', provider: null as unknown as string } }],
    ['son compte n’existe pas', { agentExists: false }],
    ['aucun agent n’est monté', { host: false }],
  ])('refuse d’activer quand %s, et n’écrit rien', async (_why, over) => {
    const w = world(over);
    await expect(activateAgent(w.deps, 'awa', TERMS)).rejects.toBeInstanceOf(AgentUnavailableForActivation);
    expect(w.awa.aiAgentConsentAt).toBeNull();
    expect(w.conversations).toEqual([]);
  });

  it.each([
    ['le fournisseur a changé', 'v1:openai'],
    ['la politique a changé', 'v0:anthropic'],
    ['aucun fournisseur n’était nommé', 'v1'],
  ])('refuse un accord lu ailleurs : %s, et n’écrit rien', async (_why, cited) => {
    const w = world();
    const refusal = await activateAgent(w.deps, 'awa', cited).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(AgentConsentOutdated);
    expect((refusal as AgentConsentOutdated).expected).toBe(TERMS);
    expect(w.awa.aiAgentConsentAt).toBeNull();
    expect(w.conversations).toEqual([]);
  });

  it('un accord donné à un autre fournisseur se lit « coupé », et se redonne avec sa date', async () => {
    const w = world();
    const before = new Date('2026-11-01T00:00:00.000Z');
    Object.assign(w.awa, { aiAgentConsentAt: before, aiAgentConsentVersion: 'v1:openai' });
    await expect(agentState(w.deps, 'awa')).resolves.toMatchObject({ granted: false, grantedAt: null });
    await expect(activateAgent(w.deps, 'awa', TERMS)).resolves.toMatchObject({ granted: true, grantedAt: NOW.toISOString() });
    expect(w.awa.aiAgentConsentVersion).toBe(TERMS);
  });

  it('réactiver un accord en cours ne change pas sa date', async () => {
    const w = world();
    const before = new Date('2026-12-01T00:00:00.000Z');
    Object.assign(w.awa, { aiAgentConsentAt: before, aiAgentConsentVersion: TERMS });
    await expect(activateAgent(w.deps, 'awa', TERMS)).resolves.toMatchObject({ grantedAt: before.toISOString() });
  });

  it('pendant une panne, un accord en cours reste affiché', async () => {
    const w = world({ availability: { state: 'down', provider: null as unknown as string } });
    Object.assign(w.awa, { aiAgentConsentAt: NOW, aiAgentConsentVersion: TERMS });
    await expect(agentState(w.deps, 'awa')).resolves.toMatchObject({ available: false, granted: true, policyVersion: 'v1' });
  });

  it('le compte de l’agent désactivé, l’échange reste affiché : il peut encore s’oublier', async () => {
    const active = world();
    await activateAgent(active.deps, 'awa', TERMS);
    const disabled = world({ availability: { state: 'off', provider: null as unknown as string } });
    disabled.agent.isActive = false;
    disabled.conversations.push(...active.conversations);
    await expect(agentState(disabled.deps, 'awa')).resolves.toMatchObject({ available: false, conversationId: 'dm1' });
  });

  it('couper arrête la réponse en cours, une fois l’accord retiré', async () => {
    const w = world();
    await activateAgent(w.deps, 'awa', TERMS);
    await deactivateAgent(w.deps, 'awa');
    expect(w.stopped).toEqual(['awa null']);
  });

  it('une création qui échoue n’accorde rien', async () => {
    const w = world({ createFails: true });
    await expect(activateAgent(w.deps, 'awa', TERMS)).rejects.toThrow('mongo down');
    expect(w.awa.aiAgentConsentAt).toBeNull();
  });

  it('couper marche même quand l’agent est en panne', async () => {
    const w = world({ host: false });
    Object.assign(w.awa, { aiAgentConsentAt: NOW, aiAgentConsentVersion: TERMS });
    await expect(deactivateAgent(w.deps, 'awa')).resolves.toMatchObject({ granted: false, available: false });
  });

  it('couper pendant une activation encore en cours : le dernier geste gagne', async () => {
    const w = world();
    const { createConversation } = w.deps;
    let finish = (): void => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const deps: ActivationDeps = { ...w.deps, createConversation: async (pair) => { await slow; return createConversation(pair); } };

    const turningOn = activateAgent(deps, 'awa', TERMS);
    const turningOff = deactivateAgent(deps, 'awa');
    await new Promise((resolve) => setImmediate(resolve));
    finish();

    await turningOn;
    await expect(turningOff).resolves.toMatchObject({ granted: false });
    expect(w.awa.aiAgentConsentAt).toBeNull();
  });

  it('oublier garde l’accord et les réglages, la conversation disparaît', async () => {
    const w = world();
    await activateAgent(w.deps, 'awa', TERMS);
    await saveAgentSettings(w.deps, 'awa', { tone: 'calm' });
    const { erased, state } = await forgetAgentExchange(w.deps, 'awa');
    expect(erased).toBe(true);
    expect(state).toMatchObject({ granted: true, conversationId: null, settings: { tone: 'calm' } });
    await expect(activateAgent(w.deps, 'awa', TERMS)).resolves.toMatchObject({ conversationId: 'dm2' });
    expect(w.welcomed).toEqual(['dm1', 'dm2']);
  });

  it('un compte absent se dit', async () => {
    const { deps } = world();
    await expect(agentState(deps, 'nobody')).rejects.toBeInstanceOf(AgentAccountMissing);
    await expect(activateAgent(deps, 'nobody', TERMS)).rejects.toBeInstanceOf(AgentAccountMissing);
  });
});
