import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  AGENT_ASSISTANT_DAILY_LIMIT, readAgentSettings, type AgentAssistantState, type AgentSettingsPatch,
} from '@meeshy/shared/types/agent-assistant';
import { agentConsentVersion, isAgentConsentCurrent } from '@meeshy/shared/utils/agent-consent';
import type { DirectPair } from '../conversations/directPair';
import { officialAgentId, officialAgentIdEvenDisabled } from './account';
import { findAgentConversation } from './agentConversation';
import type { OfficialAgentHost } from './host';

/**
 * L'ESPACE « AGENT MEESHY » DES RÉGLAGES (#24284) — activer, régler, oublier.
 *
 * L'accord `ai-agent` ne s'écrit qu'ici : un seul interrupteur, une seule colonne. Il vaut pour
 * la politique ET le fournisseur affichés ; si l'un change, l'écran le redemande. Le retrait
 * marche toujours, même agent coupé ; l'octroi exige un agent qui peut répondre.
 */
export type ActivationDeps = {
  readonly prisma: PrismaClient;
  readonly host: OfficialAgentHost | null;
  readonly policyVersion: string;
  readonly createConversation: (pair: DirectPair) => Promise<{ readonly id: string }>;
  /** Un seul geste à la fois par clé, sur toutes les passerelles. */
  readonly exclusively: <T>(key: string, run: () => Promise<T>) => Promise<T>;
  readonly forget: (userId: string) => Promise<boolean>;
  readonly mergeSettings: (userId: string, patch: AgentSettingsPatch) => Promise<void>;
  readonly now: () => Date;
};

export class AgentUnavailableForActivation extends Error {}
export class AgentAccountMissing extends Error {}
/** La personne a accepté un autre texte ou un autre fournisseur que ceux d'aujourd'hui. */
export class AgentConsentOutdated extends Error {
  constructor(readonly expected: string) {
    super('agent consent outdated');
  }
}

const STATE_SELECT = { aiAgentConsentAt: true, aiAgentConsentVersion: true, userPreferences: { select: { agent: true } } } as const;

const lockOf = (userId: string): string => `agent:assistant:activation:${userId}`;

export async function agentState(deps: ActivationDeps, userId: string): Promise<AgentAssistantState> {
  const { prisma, host } = deps;
  const [row, availability, agentId] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: STATE_SELECT }),
    host?.availability() ?? null,
    officialAgentIdEvenDisabled(prisma),
  ]);
  if (!row) throw new AgentAccountMissing();
  const terms = { policyVersion: deps.policyVersion, provider: availability?.provider ?? null };
  const granted = isAgentConsentCurrent({ consentedAt: row.aiAgentConsentAt, version: row.aiAgentConsentVersion }, terms);
  const [conversationId, remaining] = await Promise.all([
    agentId ? findAgentConversation(prisma, { userId, peerId: agentId }) : null,
    host?.quota.remaining(userId) ?? 0,
  ]);
  return {
    available: availability?.state === 'ready',
    provider: terms.provider,
    granted,
    grantedAt: granted ? (row.aiAgentConsentAt?.toISOString() ?? null) : null,
    policyVersion: agentConsentVersion(terms),
    conversationId,
    quota: { limit: AGENT_ASSISTANT_DAILY_LIMIT, remaining },
    settings: readAgentSettings(row.userPreferences?.agent),
  };
}

/** Accorde et ouvre le tête-à-tête. Rejouable : ni seconde conversation, ni second accueil. */
export function activateAgent(deps: ActivationDeps, userId: string, citedVersion: string): Promise<AgentAssistantState> {
  const { prisma, host } = deps;
  return deps.exclusively(lockOf(userId), async () => {
    const [availability, agentId, row] = await Promise.all([
      host?.availability() ?? null,
      officialAgentId(prisma),
      prisma.user.findUnique({ where: { id: userId }, select: STATE_SELECT }),
    ]);
    if (!row) throw new AgentAccountMissing();
    if (!host || !agentId || availability?.state !== 'ready') throw new AgentUnavailableForActivation();
    const terms = { policyVersion: deps.policyVersion, provider: availability.provider };
    const expected = agentConsentVersion(terms);
    if (citedVersion !== expected) throw new AgentConsentOutdated(expected);

    const pair: DirectPair = { userId, peerId: agentId };
    const known = await findAgentConversation(prisma, pair);
    const conversationId = known ?? (await deps.createConversation(pair)).id;
    if (!isAgentConsentCurrent({ consentedAt: row.aiAgentConsentAt, version: row.aiAgentConsentVersion }, terms)) {
      await prisma.user.update({
        where: { id: userId },
        data: { aiAgentConsentAt: deps.now(), aiAgentConsentVersion: expected },
        select: { id: true },
      });
    }
    if (!known) await host.assistant.welcome({ conversationId, userId });
    return agentState(deps, userId);
  });
}

/**
 * Retire l'accord : plus rien ne part, et l'appel en cours s'arrête. L'échange reste, « Oublier » l'efface.
 * Écrit tout de suite, puis redit derrière une activation encore en cours : le dernier geste gagne.
 */
export async function deactivateAgent(deps: ActivationDeps, userId: string): Promise<AgentAssistantState> {
  const withdraw = () =>
    deps.prisma.user.update({
      where: { id: userId },
      data: { aiAgentConsentAt: null, aiAgentConsentVersion: null },
      select: { id: true },
    });
  await withdraw();
  deps.host?.assistant.stop(userId);
  await deps.exclusively(lockOf(userId), withdraw);
  return agentState(deps, userId);
}

export async function saveAgentSettings(deps: ActivationDeps, userId: string, patch: AgentSettingsPatch): Promise<AgentAssistantState> {
  await deps.mergeSettings(userId, patch);
  return agentState(deps, userId);
}

/** `erased: false` : retiré de partout, l'effacement en base se termine en tâche de fond. */
export async function forgetAgentExchange(deps: ActivationDeps, userId: string): Promise<{ readonly erased: boolean; readonly state: AgentAssistantState }> {
  const erased = await deps.exclusively(lockOf(userId), () => deps.forget(userId));
  return { erased, state: await agentState(deps, userId) };
}
