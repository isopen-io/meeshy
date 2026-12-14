/**
 * UNE FICHE LUE PAR IDENTIFIANT OU PAR PSEUDO COMPTE DANS LE BUDGET D'IDENTITÉS
 * DISTINCTES (#23295).
 *
 * `servirProfilPublic` sert pseudo, nom et avatar à partir d'un identifiant ou
 * d'un pseudo, sous le seul plafond de débit par adresse : ~432 000 identités
 * par jour, quand `GET /users/identities` en sert 5 000. Le budget est celui de
 * la route par lot, le même site (`utils/identity-lookup-budget.ts`) : une
 * personne demandée par l'une puis lue par l'autre ne coûte qu'une fois.
 *
 * | ce qui coûte | ce qui ne coûte rien |
 * |---|---|
 * | la fiche d'une personne jamais demandée dans la fenêtre, connue ou non (un pseudo inconnu se compte tel quel) | sa propre fiche ; relire une fiche déjà lue |
 *
 * **Exemption d'un ami, seulement quand le budget refuse ou que Redis se tait.**
 * Un lien d'au moins Ami exige l'accord de la personne : il ne se balaye pas.
 * Le lire à chaque fiche coûterait une requête au chemin nominal ; le lire au
 * refus seul garde intacte la fiche d'un ami derrière un NAT d'opérateur dont
 * le budget d'adresse est épuisé. Un co-participant non ami n'est PAS exempté :
 * la liste des conversations sert déjà son nom entier à un lecteur au budget
 * bas (#23289), seule l'ouverture de sa fiche attend la fin de la fenêtre.
 *
 * Au-delà : `429 IDENTITY_LOOKUP_BUDGET_EXCEEDED` + `Retry-After`, la réponse
 * de la route par lot ; Redis muet : `503 IDENTITY_LOOKUP_BUDGET_UNAVAILABLE`
 * (fail-closed). Un lecteur sans compte puise dans le budget des lecteurs sans compte de son adresse,
 * distinct de celui des inscrits. Un pseudo inconnu se compte par son empreinte.
 *
 * **Les autres portes d'une personne passent ici (#23298)** : `/users/:userId/stats`,
 * `/users/:id/highlights`, le fil d'un auteur (`/social/posts?scope=author`, `/posts/user/:userId`)
 * par `admitProfileIdentity`, et la carte `og` d'une fiche par `profileIdentityVerdict`, qui ne
 * répond rien : la carte d'un robot d'aperçu dégrade vers le générique au lieu de refuser.
 */
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { isValidObjectId } from '@meeshy/shared/utils/object-id';

import { amitieAcceptee } from '../../services/friendship';
import {
  admitIdentityLookup,
  IdentityLookupBudgetUnavailable,
  refuseIdentityLookupBudget,
  refuseIdentityLookupUnavailable,
} from '../../utils/identity-lookup-budget';
import { logError, logWarn } from '../../utils/logger';
import { profileViewerId } from './profile-block-gate';

export type ProfileLookup = {
  readonly handle: string;
  /** L'identifiant du compte trouvé, `undefined` quand le handle ne désigne personne. */
  readonly targetId: string | undefined;
};

const isFriend = (fastify: FastifyInstance, viewerId: string | undefined, targetId: string | undefined): Promise<boolean> =>
  viewerId && targetId ? amitieAcceptee(fastify.prisma, viewerId, targetId).catch(() => false) : Promise.resolve(false);

/** Un pseudo inconnu se compte par son empreinte : la mémoire reste bornée à celle d'un identifiant, et Redis ne garde pas ce qui a été tapé. */
const unknownHandleKey = (handle: string): string =>
  `h:${createHash('sha256').update(handle.trim().toLowerCase()).digest('hex').slice(0, 24)}`;

export type ProfileIdentityVerdict =
  | { readonly kind: 'served' }
  | { readonly kind: 'refused'; readonly retryAfterMs: number }
  | { readonly kind: 'unavailable' };

/**
 * Le verdict, sans rien envoyer : une porte qui ne répond pas par un refus (la carte `og`
 * des robots d'aperçu, #23298) dégrade elle-même. `admitProfileIdentity` en est la forme
 * qui répond 429 ou 503.
 */
export async function profileIdentityVerdict(
  fastify: FastifyInstance,
  request: FastifyRequest,
  lookup: ProfileLookup,
): Promise<ProfileIdentityVerdict> {
  const viewerId = profileViewerId(request);
  if (viewerId && viewerId === lookup.targetId) return { kind: 'served' };
  const key = lookup.targetId ?? unknownHandleKey(lookup.handle);
  try {
    const verdict = await admitIdentityLookup(fastify, { viewerId, ip: request.ip }, [key]);
    if (verdict.allowed) return { kind: 'served' };
    if (verdict.evicted) logWarn(fastify.log, '[profile] A distinct-identity budget was evicted by Redis before its window ended: refusing until it does (#23292)');
    if (await isFriend(fastify, viewerId, lookup.targetId)) return { kind: 'served' };
    return { kind: 'refused', retryAfterMs: verdict.retryAfterMs };
  } catch (error) {
    if (!(error instanceof IdentityLookupBudgetUnavailable)) throw error;
    if (await isFriend(fastify, viewerId, lookup.targetId)) return { kind: 'served' };
    logError(fastify.log, '[profile] Identity budget store unavailable, refusing (#23295)', error);
    return { kind: 'unavailable' };
  }
}

/**
 * `true` : la fiche peut être servie. `false` : le refus est déjà envoyé (429 ou 503).
 */
export async function admitProfileIdentity(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  lookup: ProfileLookup,
): Promise<boolean> {
  const verdict = await profileIdentityVerdict(fastify, request, lookup);
  if (verdict.kind === 'served') return true;
  if (verdict.kind === 'refused') refuseIdentityLookupBudget(reply, verdict.retryAfterMs);
  else refuseIdentityLookupUnavailable(reply);
  return false;
}

/**
 * Une porte qui reçoit l'identifiant d'une personne SANS le résoudre (stories à la une, fil
 * d'un auteur, #23298) : un ObjectId se compte tel quel (en minuscules, la forme de
 * l'ensemble), toute autre chaîne par son empreinte, comme un pseudo inconnu.
 */
export const personLookupOf = (raw: string): ProfileLookup =>
  isValidObjectId(raw) ? { handle: raw, targetId: raw.toLowerCase() } : { handle: raw, targetId: undefined };
