import 'dotenv/config';
import Fastify from 'fastify';
import Redis from 'ioredis';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import { env } from './env';
import { createLlmProvider } from './llm/llm-factory';
import { describeLlmStartup } from './llm/llm-startup-log';
import { LlmRouter } from './llm/llm-router';
import { resolvePrimaryLlm } from './llm/primary-llm';
import { startingLlm } from './llm/unconfigured-llm';
import { LlmBudgetGate, resolveDailyBudgetUsd, resolveMaxConcurrentCalls } from './llm/budgeted-llm';
import type { LlmProvider } from './llm/types';
import { ZmqAgentPublisher } from './zmq/zmq-publisher';
import { RedisStateManager } from './memory/redis-state';
import { MongoPersistence } from './memory/mongo-persistence';
import { RedisDeliveryQueue } from './delivery/redis-delivery-queue';
import { ConfigCache } from './config/config-cache';
import { DailyBudgetManager } from './scheduler/daily-budget';
import { privateAssistant, type AssistantLlm } from './assistant/destination';
import { assistantRoutes } from './routes/assistant';
import { configRoutes } from './routes/config';
import { deliveryRoutes } from './routes/delivery';
import { readingRoutes } from './routes/reading';
import { installInternalGuard } from './routes/internal-guard';
import { seasonProposalRoutes } from './routes/season-proposal';
import { createBridgeReadingOutlet, messageReaderFromStore } from './reading/bridge-reading-outlet';
import { startTopicUsageCleanupCron } from './cron/topic-usage-cleanup';
import { TopicSeedService } from './topics/TopicSeedService';

const server = Fastify({ logger: true });
// #10242 — toute route sauf /health exige le secret interne de la passerelle (fermée sans lui).
installInternalGuard(server, { internalToken: env.AGENT_INTERNAL_TOKEN });
const prisma = new PrismaClient();
const redis = new Redis(env.REDIS_URL);

// #10287 — la porte du budget : posée sous la relance de CHAQUE fournisseur de base
// (`createLlmProvider(…, budgetGate.wrap)`), elle borne toute sortie LLM de l'agent —
// lecture, saison, assistant — au budget du jour en dollars et à maxConcurrentCalls,
// lus dans AgentGlobalConfig (cache Redis). Configuration illisible ⇒ refus (fermé).
const persistence = new MongoPersistence(prisma);
const configCache = new ConfigCache(redis, persistence);
const budgetManager = new DailyBudgetManager(redis);
const globalConfigForBudget = () => configCache.getGlobalConfig();
const budgetGate = new LlmBudgetGate(budgetManager, {
  budgetUsd: async () => resolveDailyBudgetUsd(await globalConfigForBudget()),
  maxConcurrentCalls: async () => resolveMaxConcurrentCalls(await globalConfigForBudget().catch(() => null)),
});

server.get('/health', { logLevel: 'warn' }, async () => ({
  status: 'ok',
  service: 'agent',
  uptime: process.uptime(),
  provider: env.LLM_PROVIDER,
  assistant: assistantLlm ? 'ready' : 'not-configured',
}));

// #24284 — l'assistant privé n'emploie que le fournisseur PRINCIPAL, sans secours.
let assistantLlm: AssistantLlm | null = null;

async function buildLlmFromConfig(): Promise<LlmProvider> {
  // Precedence: AgentLlmConfig (admin LLM tab) > AgentGlobalConfig.defaultProvider/Model
  // (Global tab) > env vars. API keys always come from env: the agent never
  // reads AgentLlmConfig.apiKeyEncrypted (sealed at rest by the gateway with
  // SECRETS_AT_REST_KEY, which the agent does not hold).
  const [llmConfig, globalConfig] = await Promise.all([
    prisma.agentLlmConfig.findFirst({ orderBy: { updatedAt: 'desc' } }).catch(() => null),
    prisma.agentGlobalConfig.findFirst({ orderBy: { updatedAt: 'desc' } }).catch(() => null),
  ]);

  const chosen = resolvePrimaryLlm({ llmConfig, globalConfig, env });
  const { provider: primaryProvider, model: primaryModel } = chosen;

  if (!chosen.apiKey) {
    assistantLlm = null;
    throw new Error(`Missing API key for LLM provider "${primaryProvider}". Set ${primaryProvider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'} env var.`);
  }

  const primary = createLlmProvider({
    provider: primaryProvider,
    apiKey: chosen.apiKey,
    model: primaryModel,
    baseUrl: llmConfig?.baseUrl ?? undefined,
    temperature: llmConfig?.temperature ?? undefined,
    maxTokens: llmConfig?.maxTokens ?? undefined,
  }, budgetGate.wrap);
  assistantLlm = privateAssistant({ provider: primaryProvider, model: primaryModel, llm: primary });
  if (!assistantLlm) server.log.error({ provider: primaryProvider }, '[Assistant] closed: the LLM base URL is not the provider\'s own address');

  const fallbackProviderName = (llmConfig?.fallbackProvider as 'openai' | 'anthropic' | null)
    ?? (globalConfig?.fallbackProvider as 'openai' | 'anthropic' | null)
    ?? (primaryProvider === 'openai' ? 'anthropic' : 'openai');
  const fallbackKey = fallbackProviderName === 'openai' ? env.OPENAI_API_KEY : env.ANTHROPIC_API_KEY;
  const fallbackModel = llmConfig?.fallbackModel
    ?? globalConfig?.fallbackModel
    ?? (fallbackProviderName === 'openai' ? env.OPENAI_MODEL : env.ANTHROPIC_MODEL);

  const fallbackArmed = Boolean(fallbackKey && fallbackProviderName !== primaryProvider);
  const startupLog = describeLlmStartup({
    primaryProvider,
    primaryModel,
    fallbackProviderName,
    fallbackModel,
    fallbackArmed,
  });
  server.log[startupLog.level](startupLog.message);

  if (fallbackKey && fallbackArmed) {
    const { withFallback } = await import('./llm/llm-fallback');
    const fallback = createLlmProvider({ provider: fallbackProviderName, apiKey: fallbackKey, model: fallbackModel }, budgetGate.wrap);
    return withFallback(primary, fallback);
  }
  return primary;
}

async function start() {
  // Le routeur enveloppe le fournisseur actif : un changement fait dans l'administration
  // s'applique sans redémarrage (écouteur d'invalidation ci-dessous).
  const llmRouter = new LlmRouter(await startingLlm(buildLlmFromConfig, (error) =>
    server.log.error({ err: error }, '[LLM] No usable provider at startup — running without a model until one is configured')));
  const llm = llmRouter;

  await new TopicSeedService(prisma).run();

  const stateManager = new RedisStateManager(redis);
  const zmqPublisher = new ZmqAgentPublisher(env.ZMQ_HOST, env.ZMQ_PUB_PORT);

  await zmqPublisher.initialize();

  await configCache.startListening();

  // Rebuild the LLM provider in-place whenever the global config or the
  // dedicated LLM config changes. Closes the loop on /admin/agent/llm and
  // /admin/agent/global-config so provider swaps take effect immediately.
  configCache.onGlobalInvalidated(async () => {
    try {
      const next = await buildLlmFromConfig();
      llmRouter.swap(next);
      server.log.info('[LLM] Provider rebuilt from updated config');
    } catch (err) {
      server.log.error({ err }, '[LLM] Failed to rebuild provider on config change — keeping previous instance');
    }
  });

  // Registered AFTER configCache is constructed so the cache-invalidation
  // endpoint can mutate the live cache instance.
  server.register((instance) => configRoutes(instance, prisma, redis, configCache));

  // #24282 — la file reste CONSULTABLE et effaçable par l'administration ; plus rien ne la remplit
  // et plus rien ne la relève. Aucune conversation n'est écoutée, copiée ni scannée : l'imitation de
  // vrais membres n'est plus câblée (garde : `__tests__/server/no-impersonation-wiring.test.ts`).
  const deliveryQueue = new RedisDeliveryQueue(redis, zmqPublisher, persistence, {
    maxMessagesPerUserPer10Min: 4,
  }, stateManager);
  server.register((instance) => deliveryRoutes(instance, deliveryQueue));
  // G-126 — débouché de LECTURE du pont ✦ (contrat §5.1, C3). Adossé à l'observer, il lit la
  // fenêtre glissante par un port réduit à la seule lecture et rend une ligne bornée à une plage.
  // Il ne traverse ni `generator` ni la file de livraison, n'emprunte aucune identité, et ne fait
  // rien tant que personne ne l'appelle : ni scan, ni abonnement, ni horloge. `agent_grammar`
  // reste OFF — rien ici ne l'allume.
  const bridgeReadingOutlet = createBridgeReadingOutlet({
    llm,
    reader: messageReaderFromStore(stateManager),
  });
  server.register((instance) => readingRoutes(instance, bridgeReadingOutlet));
  // #10234 — proposition de saison (l'IA propose, un humain valide). Ne reçoit que le LLM :
  // ni base, ni file, ni horloge — la route rend un brouillon validé par la loi partagée.
  server.register((instance) => seasonProposalRoutes(instance, llm, { internalToken: env.AGENT_INTERNAL_TOKEN }));

  server.register((instance) => assistantRoutes(instance, () => assistantLlm));

  server.get('/debug/scanner-status', async () => {
    const budgetUsd = resolveDailyBudgetUsd(await globalConfigForBudget().catch(() => null));
    return {
      pendingDeliveries: await deliveryQueue.pendingCount,
      uptime: process.uptime(),
      // #10287 — la dépense LLM du jour (UTC) face au budget appliqué.
      llmSpentTodayUsd: await budgetManager.getLlmSpendToday(),
      llmDailyBudgetUsd: budgetUsd,
    };
  });

  const topicUsageCleanupInterval = startTopicUsageCleanupCron(prisma);

  await server.listen({ port: env.PORT, host: '0.0.0.0' });
  server.log.info(`Agent service running on port ${env.PORT} with ${llm.name} provider`);

  const shutdown = async () => {
    server.log.info('Shutting down agent service...');
    clearInterval(topicUsageCleanupInterval);
    await configCache.stopListening();
    await zmqPublisher.close();
    await redis.quit();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((error) => {
  console.error('Failed to start agent service:', error);
  process.exit(1);
});
