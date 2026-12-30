import * as z from 'zod/mini';
import * as invitationsEndpoints from '@meeshy/shared/api/endpoints/invitations';

import type { DataSource } from './config';
import type { ApiFailure, ApiResult, HttpTransport } from './http';
import { reachFailureOf, unreadableFailure, type ReachFailure } from './link-failure';

/**
 * **LE LIEN « NE PLUS RECEVOIR D'INVITATION »** (#19321) — l'e-mail d'invitation
 * porte `…/invitations/opt-out?address=…&key=…` : l'empreinte de l'adresse et sa
 * clé, jamais l'adresse. La page les remet à la passerelle dans le CORPS, au
 * CLIC : un pré-chargeur de liens ne désinscrit personne.
 */

export type InvitationOptOutDeps = {
  readonly source: DataSource;
  readonly transport: HttpTransport;
};

export type InvitationOptOutLink = { readonly address: string; readonly key: string };

export type InvitationOptOutResult = { readonly optedOut: boolean };

const HEX_64 = /^[0-9a-f]{64}$/;

/** La forme que la passerelle exige des deux valeurs : un lien tronqué par une messagerie se dit sans l'appeler. */
export const isInvitationOptOutLink = (link: InvitationOptOutLink): boolean => HEX_64.test(link.address) && HEX_64.test(link.key);

const ServedOptOut = z.object({ optedOut: z.literal(true) });

export async function optOutOfInvitations(deps: InvitationOptOutDeps, link: InvitationOptOutLink): Promise<ApiResult<InvitationOptOutResult>> {
  if (__FIXTURES__ && deps.source === 'fixtures') return { ok: true, data: { optedOut: true } };
  const result = await deps.transport.request<unknown>({ method: 'POST', path: invitationsEndpoints.emailOptOut, body: { address: link.address, key: link.key } });
  if (!result.ok) return result;
  return ServedOptOut.safeParse(result.data).success ? { ok: true, data: { optedOut: true } } : unreadableFailure('Désinscription des invitations');
}

export type InvitationOptOutFailure = 'invalid' | ReachFailure;

/** Une clé qui n'est pas celle de l'empreinte (404) ou un corps refusé (400) : réessayer n'y changerait rien. */
export function invitationOptOutFailureOf(failure: ApiFailure): InvitationOptOutFailure {
  if (failure.status === 404 || failure.status === 400) return 'invalid';
  return reachFailureOf(failure);
}
