import { describe, expect, it } from '@jest/globals';
import { findConversationsIn, participationsOf, type DirectDoc } from '../../../__tests__/helpers/direct-pair-world';
import { findFirstIn, type MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { KeyedMutex } from '../../../utils/keyed-mutex';
import {
  activateAgent, agentState, AgentAccountMissing, AgentUnavailableForActivation, deactivateAgent, forgetAgentExchange,
  saveAgentSettings, type ActivationDeps,
} from '../activation';

const NOW = new Date('2026-12-26T12:00:00.000Z');

function world({ availability = { state: 'ready', provider: 'anthropic' }, agentExists = true, host = true, createFails = false } = {}) {
  const awa: MongoDocument = { id: 'awa', aiAgentConsentAt: null, aiAgentConsentVersion: null, userPreferences: null };
  const people = [awa, ...(agentExists ? [{ id: 'agent', username: 'meeshy_ia', role: 'AGENT', isActive: true }] : [])];
  const conversations: DirectDoc[] = [];
  const welcomed: string[] = [];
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
          assistant: { answer: async () => undefined, welcome: async ({ conversationId }: { conversationId: string }) => { welcomed.push(conversationId); } },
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
  return { deps, awa, conversations, welcomed };
}

describe('L’agent dans les Réglages (#24284)', () => {
  it('avant activation : éteint, sans conversation, réglages par défaut', async () => {
    const { deps } = world();
    await expect(agentState(deps, 'awa')).resolves.toEqual({
      available: true, provider: 'anthropic', granted: false, grantedAt: null, policyVersion: 'v1', conversationId: null,
      quota: { limit: 30, remaining: 12 }, settings: { tone: 'friendly', length: 'short', language: null, interests: [], avoid: [] },
    });
  });

  it('activer accorde, ouvre la conversation et dit bonjour une fois', async () => {
    const w = world();
    const state = await activateAgent(w.deps, 'awa');
    expect(state).toMatchObject({ granted: true, grantedAt: NOW.toISOString(), conversationId: 'dm1' });
    expect(w.awa.aiAgentConsentVersion).toBe('v1');
    await activateAgent(w.deps, 'awa');
    expect(w.conversations).toHaveLength(1);
    expect(w.welcomed).toEqual(['dm1']);
  });

  it('couper puis réactiver garde la même conversation, sans second bonjour', async () => {
    const w = world();
    await activateAgent(w.deps, 'awa');
    const off = await deactivateAgent(w.deps, 'awa');
    expect(off).toMatchObject({ granted: false, grantedAt: null, conversationId: 'dm1' });
    expect(w.awa.aiAgentConsentVersion).toBeNull();
    await activateAgent(w.deps, 'awa');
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
    await expect(activateAgent(w.deps, 'awa')).rejects.toBeInstanceOf(AgentUnavailableForActivation);
    expect(w.awa.aiAgentConsentAt).toBeNull();
    expect(w.conversations).toEqual([]);
  });

  it('une création qui échoue n’accorde rien', async () => {
    const w = world({ createFails: true });
    await expect(activateAgent(w.deps, 'awa')).rejects.toThrow('mongo down');
    expect(w.awa.aiAgentConsentAt).toBeNull();
  });

  it('couper marche même quand l’agent est en panne', async () => {
    const w = world({ host: false });
    w.awa.aiAgentConsentAt = NOW;
    await expect(deactivateAgent(w.deps, 'awa')).resolves.toMatchObject({ granted: false, available: false });
  });

  it('couper pendant une activation encore en cours : le dernier geste gagne', async () => {
    const w = world();
    const { createConversation } = w.deps;
    let finish = (): void => undefined;
    const slow = new Promise<void>((resolve) => { finish = resolve; });
    const deps: ActivationDeps = { ...w.deps, createConversation: async (pair) => { await slow; return createConversation(pair); } };

    const turningOn = activateAgent(deps, 'awa');
    const turningOff = deactivateAgent(deps, 'awa');
    await new Promise((resolve) => setImmediate(resolve));
    finish();

    await turningOn;
    await expect(turningOff).resolves.toMatchObject({ granted: false });
    expect(w.awa.aiAgentConsentAt).toBeNull();
  });

  it('oublier garde l’accord et les réglages, la conversation disparaît', async () => {
    const w = world();
    await activateAgent(w.deps, 'awa');
    await saveAgentSettings(w.deps, 'awa', { tone: 'calm' });
    const { erased, state } = await forgetAgentExchange(w.deps, 'awa');
    expect(erased).toBe(true);
    expect(state).toMatchObject({ granted: true, conversationId: null, settings: { tone: 'calm' } });
    await expect(activateAgent(w.deps, 'awa')).resolves.toMatchObject({ conversationId: 'dm2' });
    expect(w.welcomed).toEqual(['dm1', 'dm2']);
  });

  it('un compte absent se dit', async () => {
    const { deps } = world();
    await expect(agentState(deps, 'nobody')).rejects.toBeInstanceOf(AgentAccountMissing);
    await expect(activateAgent(deps, 'nobody')).rejects.toBeInstanceOf(AgentAccountMissing);
  });
});
