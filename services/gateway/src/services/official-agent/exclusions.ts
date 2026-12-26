import { isOfficialAgentAccount } from '@meeshy/shared/utils/official-agent';

export const AGENT_ACTIVATION_REQUIRED = 'AGENT_ACTIVATION_REQUIRED';

export type AgentInvitationRefusal = {
  readonly statusCode: number;
  readonly error: string;
  readonly code?: string;
};

/**
 * L'agent n'entre dans une conversation que par son activation (`PUT /me/agent`), qui crée
 * le tête-à-tête. Un groupe ne peut pas l'inviter : il lirait des personnes qui n'ont donné
 * aucun accord.
 */
export function agentInvitationRefusal({
  type,
  accounts,
}: {
  readonly type: string;
  readonly accounts: readonly { readonly username?: string | null; readonly role?: string | null }[];
}): AgentInvitationRefusal | null {
  if (!accounts.some(isOfficialAgentAccount)) return null;
  return type === 'direct'
    ? { statusCode: 409, error: 'Activez l\'agent Meeshy dans vos réglages pour lui écrire', code: AGENT_ACTIVATION_REQUIRED }
    : { statusCode: 404, error: 'User to invite not found' };
}

/** L'agent parmi des participants déjà lus : rien ne lui sonne, il n'a pas d'écran. */
export const officialAgentUserIds = (
  participants: readonly { readonly userId: string | null; readonly user?: { readonly username?: string | null; readonly role?: string | null } | null }[],
): ReadonlySet<string> =>
  new Set(participants.flatMap(({ userId, user }) => (userId && isOfficialAgentAccount(user) ? [userId] : [])));
