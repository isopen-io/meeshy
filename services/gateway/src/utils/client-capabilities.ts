/**
 * Ce qu'un client ANNONCE savoir lire — l'en-tête `X-Meeshy-Capabilities`,
 * une liste de jetons séparés par des virgules, insensible à la casse.
 *
 * Il sert la rétrocompatibilité (#9223) : un client publié avant un
 * changement de forme décode parfois sa réponse en objet STRICT (le web
 * décode l'état d'onboarding avec `z.strictObject`) et rejetterait une clé ou
 * une valeur d'énumération qu'il ne connaît pas. Une route qui élargit une
 * telle forme ne sert l'élargissement qu'au client qui annonce le jeton ;
 * sans l'en-tête, elle rend EXACTEMENT ce qu'elle rendait avant.
 *
 * CORS : `@fastify/cors` est monté sans `allowedHeaders` (`server.ts`), il
 * reflète donc `Access-Control-Request-Headers` — l'en-tête est admis par la
 * pré-vérification d'un client web d'une autre origine, comme
 * `X-Device-Locale`. Témoin : `client-capabilities-cors.test.ts`.
 */

import { EXTERNAL_CONVERSATIONS_CAPABILITY } from '@meeshy/shared/types/external-conversation';
import { LIVE_RECEIPTS_CAPABILITY } from '@meeshy/shared/types/live-receipts';
import { IDENTITY_REF_CAPABILITY, IDENTITY_REF_SURFACE_CAPABILITIES } from '@meeshy/shared/utils/person-identity';

export const CLIENT_CAPABILITIES_HEADER = 'x-meeshy-capabilities';

export const CLIENT_CAPABILITIES = {
  /** #9927 — l'étape `age` de l'onboarding et `viewerWriteRestriction` dans son état. */
  onboardingAge: 'onboarding-age',
  /** #17235 — l'étape facultative `profile` (avatar et bannière) de l'onboarding. */
  onboardingProfile: 'onboarding-profile',
  /** #10872/#10878 — ce binaire présente le secret de liaison et sait demander « Se connecter en tant que @x ? ». */
  linkDeviceBinding: 'link-device-binding',
  /** #17117 — ce client sait lire une conversation `external` (un ami d'un réseau tiers) ; sans le jeton, la liste ne la sert pas. */
  externalConversations: EXTERNAL_CONVERSATIONS_CAPABILITY,
  /** #19049 — ce client tient ses accusés par la socket : la fenêtre de messages se revalide sans eux (ETag faible). */
  liveReceipts: LIVE_RECEIPTS_CAPABILITY,
  /** #23242 — ce client garde les personnes qu'il a vues : une personne décrite lui arrive réduite à `{ id, identityVersion }`. */
  identityRef: IDENTITY_REF_CAPABILITY,
  /** #23294 — la même réduction, surface par surface : messages d'une conversation, fil, commentaires. */
  identityRefMessages: IDENTITY_REF_SURFACE_CAPABILITIES.messages,
  identityRefFeed: IDENTITY_REF_SURFACE_CAPABILITIES.feed,
  identityRefComments: IDENTITY_REF_SURFACE_CAPABILITIES.comments,
  /** #9638 — ce client fusionne `?updatedSince=` dans la liste telle qu'elle est à l'arrivée : `GET /conversations` lui sert `updatedAt`. */
  listDelta: 'list-delta',
} as const;

export type ClientCapability = (typeof CLIENT_CAPABILITIES)[keyof typeof CLIENT_CAPABILITIES];

export function announcesCapability(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  capability: ClientCapability
): boolean {
  const raw = headers[CLIENT_CAPABILITIES_HEADER];
  const value = typeof raw === 'string' ? raw : (raw ?? []).join(',');
  return value
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .includes(capability);
}

/**
 * AJOUTE un en-tête à `Vary` au lieu de le remplacer : `@fastify/cors` y a
 * déjà posé `Origin`, et l'écraser laisserait un cache partagé servir à une
 * origine la réponse préparée pour une autre.
 */
export function appendVary(
  reply: { getHeader?(name: string): unknown; header(name: string, value: string): unknown },
  headerName: string
): void {
  const current = reply.getHeader?.('vary');
  const existing = (Array.isArray(current) ? current.join(',') : typeof current === 'string' ? current : '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (existing.some((name) => name === '*' || name.toLowerCase() === headerName.toLowerCase())) return;
  reply.header('Vary', [...existing, headerName].join(', '));
}
