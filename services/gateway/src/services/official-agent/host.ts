import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Redis } from 'ioredis';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { AgentHttpClient } from '../AgentHttpClient';
import { getCacheStore } from '../CacheStore';
import { CONSENT_POLICY_VERSION } from '../consentPolicyVersion';
import { gatewayKeyring } from '../messaging/atRestTranslationSource';
import { knownOfficialAgentId } from './account';
import type { PostSaveEngagementService } from '../messaging/messagePostSaveEffects';
import { isAgentConversation } from './agentConversation';
import { agentVoice, type AgentVoiceManager } from './agentVoice';
import { officialAssistant, type OfficialAssistant } from './assistant';
import { assistantAvailability, type AssistantAvailability } from './assistantAvailability';
import { assistantQuota, type AssistantQuota } from './assistantQuota';

/**
 * L'agent privé de CE processus (#24284) : posé au montage de Socket.IO, lu par l'envoi de
 * message et par `/me/agent`. Absent (tests, scripts, passerelle sans service d'agent) :
 * personne ne répond et l'écran dit « indisponible ».
 */
export type OfficialAgentHost = {
  readonly assistant: OfficialAssistant;
  readonly availability: () => Promise<AssistantAvailability>;
  readonly quota: AssistantQuota;
  readonly talksToAgent: (conversationId: string) => Promise<boolean>;
};

const logger = enhancedLogger.child({ module: 'OfficialAgent' });
const NOTICE_TTL_SECONDS = 2 * 24 * 60 * 60;

const agentServiceUrl = (): string | null =>
  process.env.AGENT_HOST ? `http://${process.env.AGENT_HOST}:${process.env.AGENT_HTTP_PORT || '3200'}` : null;

let shared: OfficialAgentHost | null = null;

export const setOfficialAgentHost = (host: OfficialAgentHost | null): void => {
  shared = host;
};

export const getOfficialAgentHost = (): OfficialAgentHost | null => shared;

export function buildOfficialAgentHost({ prisma, redis, manager, client }: {
  readonly prisma: PrismaClient;
  readonly redis: Redis | null;
  readonly manager: AgentVoiceManager;
  readonly client?: Pick<AgentHttpClient, 'assistantStatus' | 'assistantReply'>;
}): OfficialAgentHost {
  const report = (message: string, error: unknown): void => logger.error(message, error);
  const url = agentServiceUrl();
  const service = client ?? (url ? new AgentHttpClient(url) : null);
  const availability = assistantAvailability({ prisma, status: service ? () => service.assistantStatus() : null, report });
  const quota = assistantQuota({ redis, report });
  const assistant = officialAssistant({
    prisma,
    keyring: gatewayKeyring(prisma),
    policyVersion: CONSENT_POLICY_VERSION,
    availability,
    reply: (input, signal) => (service ? service.assistantReply(input, signal) : Promise.reject(new Error('agent service not deployed'))),
    quota,
    voice: agentVoice({ manager, agentId: () => knownOfficialAgentId(prisma), logger }),
    firstToday: (key) => getCacheStore().setnx(key, '1', NOTICE_TTL_SECONDS),
    report,
  });
  return { assistant, availability, quota, talksToAgent: (conversationId) => isAgentConversation(prisma, conversationId) };
}

/** Après l'écriture d'un message : l'agent répond si ce message lui parle. N'attend rien, ne lève jamais. */
export function askOfficialAssistant(message: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly authorUserId: string | null;
  readonly messageSource?: string | null;
}): void {
  const { conversationId, messageId, authorUserId, messageSource } = message;
  if (!shared || !authorUserId || (messageSource != null && messageSource !== 'user')) return;
  void shared.assistant
    .answer({ conversationId, messageId, authorUserId })
    .catch((error: unknown) => logger.error('agent assistant: question dropped', error));
}

/** Parler avec l'agent ne rapporte ni point, ni série, ni palier : ce n'est pas un échange entre personnes. */
export function engagementBetweenPeople(service: PostSaveEngagementService | null, conversationId: string): PostSaveEngagementService | null {
  const host = shared;
  if (!host || !service) return service;
  const { recordMessageSignals, recordConversationStarted } = service;
  const unlessAgent = async <T>(credit: () => Promise<T>): Promise<T | false> => ((await host.talksToAgent(conversationId)) ? false : credit());
  return {
    recordActivity: (userId, key, options) => unlessAgent(() => service.recordActivity(userId, key, options)),
    recordConversationActivity: async (userId, axis, id, options) => {
      await unlessAgent(() => service.recordConversationActivity(userId, axis, id, options));
    },
    ...(recordMessageSignals
      ? { recordMessageSignals: async (signals) => { await unlessAgent(() => recordMessageSignals.call(service, signals)); } }
      : {}),
    ...(recordConversationStarted
      ? { recordConversationStarted: async (started) => { await unlessAgent(() => recordConversationStarted.call(service, started)); } }
      : {}),
  };
}
