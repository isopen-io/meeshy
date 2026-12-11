/**
 * LES MESSAGES, LE FIL ET LES COMMENTAIRES SERVENT UNE PERSONNE CONNUE RÉDUITE À
 * SON IDENTIFIANT ET À SA VERSION (#23294).
 *
 * `GET /conversations` réduit seul depuis #23242 (`conversations/list-identity-refs.ts`,
 * qui garde sa forme propre : le niveau participant y porte un nom local). Les
 * autres lectures en masse répètent la même personne à chaque élément (un fil de
 * 50 messages, l'expéditeur 50 fois). Ce module étend la réduction à TROIS
 * surfaces, chacune sous SA capacité :
 *
 * | surface | capacité | routes |
 * |---|---|---|
 * | `messages` | `identity-ref-messages` | `GET /conversations/:id/messages` (avant son ETag) |
 * | `feed` | `identity-ref-feed` | `GET /social/posts` (tous scopes), ses alias (`/posts/feed`, `/feed/stories`, `/stories/mine`, `/feed/reels`, `/feed/statuses`, `/feed/statuses/discover`, `/user/:userId`, `/community/:communityId`, `/bookmarks`, `/hashtag/:tag`, `/nearby`), `/sounds/:id/posts` |
 * | `comments` | `identity-ref-comments` | `GET /posts/:postId/comments` et `/comments/:commentId/replies` |
 *
 * Hors surfaces : un post seul, un commentaire créé ou édité, et leurs événements socket — une personne par charge.
 *
 * Une capacité par surface, parce que chaque client hydrate ses décodeurs
 * surface par surface : un client qui annonce `identity-ref` pour sa liste ne
 * reçoit pas des messages qu'il ne saurait pas compléter (#9223).
 *
 * ## Ce qui est réduit
 *
 * Toute personne de la charge qui porte `identityVersion` (posée par
 * `servedPerson` / `accountIdentityVersion`, donc seulement sur une identité de
 * compte complète) et dont ce qui est SERVI a exactement cette version
 * (`reducedToIdentityRef`) : pseudo, nom, avatar et contour retirés ; présence,
 * rôle, bannière et identifiants gardés. Le compte d'une personne est son
 * `userId` s'il est présent (l'expéditeur d'un message est un PARTICIPANT), sinon
 * son `id` — c'est aussi la clé que le client résout.
 *
 * ## Ce qui part entier — les exceptions de la liste
 *
 * - un nom ou un avatar local (la version ne correspond plus) ;
 * - une personne qui a BLOQUÉ le lecteur : `GET /users/identities` la tait ;
 * - toute la charge quand le reste du budget d'identités ne couvre pas ses
 *   personnes plus une page de réserve, quand Redis ne répond pas, ou quand le
 *   lecteur n'a pas de compte (#23289) ;
 * - toute la charge sans la capacité : elle est alors exactement celle d'avant.
 *
 * ## Écarté : `message:new` par destinataire
 *
 * L'événement part UNE fois vers la room de la conversation et porte UN
 * expéditeur (quelques centaines d'octets). Le réduire par destinataire
 * demanderait de scinder l'émission par capacité de socket, et une lecture du
 * budget et du blocage par destinataire et par message : plus cher que ce qu'il
 * épargne. La répétition qui pèse est celle des pages, pas celle d'un événement.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { IDENTITY_REF_SURFACE_CAPABILITIES, reducedToIdentityRef, type IdentityRefSurface } from '@meeshy/shared/utils/person-identity';

import { isGuestViewer, type GuestViewerContext } from '../services/guests/guestMemberVisibility';
import { accountsBlockingViewer, type BlockersPrisma } from '../utils/accounts-blocking-viewer';
import { announcesCapability, appendVary, CLIENT_CAPABILITIES_HEADER, type ClientCapability } from '../utils/client-capabilities';
import { IDENTITY_LOOKUP_BUDGET, identityLookupRemaining } from '../utils/identity-lookup-budget';
import { logWarn } from '../utils/logger';
import { sendSuccess } from '../utils/response';
import { profileViewerId } from './users/profile-block-gate';

const MAX_DEPTH = 16;

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Le compte d'une personne versionnée : `userId` (participant) sinon `id` (compte). */
const personAccount = (node: Plain): string | undefined => {
  if (typeof node['identityVersion'] !== 'string') return undefined;
  if (typeof node['userId'] === 'string' && node['userId'].length > 0) return node['userId'];
  return typeof node['id'] === 'string' && node['id'].length > 0 ? node['id'] : undefined;
};

const children = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : isPlain(value) ? Object.values(value) : [];

/** Les comptes des personnes réductibles de la charge, dédoublonnés. */
export function servedPeopleAccounts(value: unknown, depth = 0): readonly string[] {
  if (depth > MAX_DEPTH) return [];
  const own = isPlain(value) ? personAccount(value) : undefined;
  const nested = children(value).flatMap((child) => servedPeopleAccounts(child, depth + 1));
  return [...new Set(own ? [own, ...nested] : nested)];
}

/** La charge, chaque personne dont le compte n'est pas dans `keepWhole` réduite si elle peut l'être. */
export function withPeopleReduced<T>(value: T, keepWhole: ReadonlySet<string>, depth = 0): T {
  if (depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => withPeopleReduced(item, keepWhole, depth + 1)) as T;
  if (!isPlain(value)) return value;
  const account = personAccount(value);
  const own = account && !keepWhole.has(account) ? (reducedToIdentityRef(value) as Plain) : value;
  return Object.fromEntries(
    Object.entries(own).map(([key, child]) => [key, withPeopleReduced(child, keepWhole, depth + 1)]),
  ) as T;
}

const registeredViewer = (request: FastifyRequest): string | undefined =>
  isGuestViewer((request as FastifyRequest & { authContext?: GuestViewerContext }).authContext) ? undefined : profileViewerId(request);

const capabilityOf = (surface: IdentityRefSurface): ClientCapability => IDENTITY_REF_SURFACE_CAPABILITIES[surface];

/**
 * La charge d'une surface telle qu'elle part vers CE lecteur : réduite s'il annonce la capacité de la surface et
 * peut résoudre ce qu'on lui retire, entière sinon. Pose `Vary: X-Meeshy-Capabilities` dès que la capacité est lue.
 */
export async function servedPeopleForSurface<T>(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  surface: IdentityRefSurface,
  data: T,
): Promise<T> {
  appendVary(reply, CLIENT_CAPABILITIES_HEADER);
  if (!announcesCapability(request.headers, capabilityOf(surface))) return data;
  const viewerId = registeredViewer(request);
  if (!viewerId) return data;
  const accounts = servedPeopleAccounts(data);
  if (accounts.length === 0) return data;
  try {
    const remaining = await identityLookupRemaining(fastify, { viewerId, ip: request.ip });
    if (remaining < accounts.length + IDENTITY_LOOKUP_BUDGET.listReserve) return data;
    const keepWhole = await accountsBlockingViewer(fastify.prisma as unknown as BlockersPrisma, viewerId, accounts);
    return withPeopleReduced(data, keepWhole);
  } catch (error) {
    logWarn(fastify.log, `[identity-ref:${surface}] Identity budget or blockers unreadable: serving whole (#23294)`, error);
    return data;
  }
}

/**
 * `sendSuccess` pour une surface réduite : la charge passe par {@link servedPeopleForSurface} AVANT d'être envoyée.
 * Pas un crochet `preSerialization` : un crochet asynchrone y renverrait un corps VIDE pour tout gestionnaire qui
 * rend `undefined` après `reply.send` (`return sendSuccess(...)`, la forme de toutes ces routes) — Fastify renvoie
 * alors `undefined` lui-même, la réponse n'étant pas encore partie (mesuré, #23294).
 */
export async function sendSurfaceSuccess<T>(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  surface: IdentityRefSurface,
  data: T,
  options?: Parameters<typeof sendSuccess>[2],
): Promise<void> {
  sendSuccess(reply, await servedPeopleForSurface(fastify, request, reply, surface, data), options);
}
