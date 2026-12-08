import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { sendSuccess } from '../utils/response';

/**
 * **LA CONFIGURATION DES SERVICES TIERS QU'UN CLIENT EMPLOIE LUI-MÊME** (#22989).
 *
 * Certains fournisseurs veulent être appelés depuis l'APPAREIL : KLIPY exige
 * que la recherche de GIF et le chargement des médias partent du client
 * (docs.klipy.com/integration-requirements). Leur clé est donc publique par
 * nature, mais elle ne s'embarque dans AUCUNE livraison : la passerelle la
 * DISTRIBUE, une par plateforme, si bien qu'une rotation dans le `.env`
 * atteint tous les clients déjà livrés sans nouvelle version. Elle ne relaie
 * rien (décision porteur du 2026-12-08,
 * `decisions/2026-12-08-la-passerelle-distribue-les-cles-klipy-elle-ne-relaie-pas-la-recherche-22989.md`).
 *
 * `CLIENT_INTEGRATIONS` est la table UNIQUE : ajouter un service, c'est y
 * écrire une ligne (et son témoin). La réponse et son schéma s'en dérivent,
 * donc chaque service de la table y figure TOUJOURS — `null` quand il n'est
 * pas configuré pour la plateforme, et le client retire alors la fonction, il
 * ne la grise pas.
 *
 * La plateforme se lit sur `X-Meeshy-Platform` (posé par les trois clients),
 * puis `X-App-Platform`.
 */
export const CLIENT_PLATFORMS = ['ios', 'web', 'android'] as const;
export type ClientPlatform = (typeof CLIENT_PLATFORMS)[number];

export const CLIENT_INTEGRATIONS = {
  klipy: { ios: 'KLIPY_IOS_API_KEY', web: 'KLIPY_WEB_API_KEY', android: 'KLIPY_ANDROID_API_KEY' },
} as const satisfies Readonly<Record<string, Readonly<Record<ClientPlatform, string>>>>;

export type ClientIntegrationName = keyof typeof CLIENT_INTEGRATIONS;
export type ClientIntegrations = Readonly<Record<ClientIntegrationName, { readonly key: string } | null>>;

const INTEGRATION_NAMES = Object.keys(CLIENT_INTEGRATIONS) as readonly ClientIntegrationName[];

/** Une clé s'écrit dans un CHEMIN ou un en-tête chez le fournisseur : ni barre, ni point, ni requête. */
const CLIENT_KEY = /^[A-Za-z0-9_-]{16,128}$/;

const headerText = (value: string | string[] | undefined): string | undefined =>
  typeof value === 'string' ? value.trim().toLowerCase() : undefined;

export function clientPlatformOf(headers: FastifyRequest['headers']): ClientPlatform | undefined {
  const declared = headerText(headers['x-meeshy-platform']) ?? headerText(headers['x-app-platform']);
  return CLIENT_PLATFORMS.find((platform) => platform === declared);
}

export function clientIntegrationsFor(
  platform: ClientPlatform | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ClientIntegrations {
  const keyOf = (name: ClientIntegrationName): { readonly key: string } | null => {
    if (platform === undefined) return null;
    const key = env[CLIENT_INTEGRATIONS[name][platform]]?.trim();
    return key !== undefined && CLIENT_KEY.test(key) ? { key } : null;
  };
  return Object.fromEntries(INTEGRATION_NAMES.map((name) => [name, keyOf(name)])) as ClientIntegrations;
}

const integrationSchema = {
  type: ['object', 'null'],
  properties: { key: { type: 'string' } },
  required: ['key'],
} as const;

const integrationsResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      properties: Object.fromEntries(INTEGRATION_NAMES.map((name) => [name, integrationSchema])),
      required: [...INTEGRATION_NAMES],
    },
  },
} as const;

export async function clientIntegrationRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/integrations',
    {
      onRequest: [fastify.authenticate],
      schema: {
        description: 'Configuration des services tiers employés par le client de la plateforme déclarée',
        tags: ['app'],
        response: { 200: integrationsResponseSchema, 401: errorResponseSchema },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('cache-control', 'private, no-store');
      reply.header('vary', 'X-Meeshy-Platform, X-App-Platform');
      return sendSuccess(reply, clientIntegrationsFor(clientPlatformOf(request.headers)));
    },
  );
}
