import type { QueryClient } from '@tanstack/react-query';
import * as z from 'zod/mini';
import * as conversationsEndpoints from '@meeshy/shared/api/endpoints/conversations';

import { managementFailureOf, type MemberActionOutcome } from './conversation-member-actions';
import { conversationMembersQueryKey } from './conversation-members';
import type { ConversationsDeps } from './conversations';
import type { ApiResult } from './http';

/**
 * **LEVER UN BANNISSEMENT DEPUIS LE WEB** (#23697) — le pendant de
 * `ConversationSettingsViewModel.unbanParticipant` sur iOS.
 *
 * La liste vient de `GET /conversations/:id/participants/banned` (modérateur et
 * au-dessus, chaque ligne disant si l'appelant peut la lever) ; la levée part
 * sur `PATCH …/participants/:participantId/unban`, la clé de participant étant
 * la seule identité d'un visiteur sans compte.
 *
 * Lever un bannissement lève TOUJOURS le bannissement ; rendre l'appartenance
 * est une seconde décision, qu'une règle peut retenir. La passerelle le dit par
 * `membershipRestored` et `membershipWithheld { code, message,
 * existingConversationId?, retryAfter? }`, et le modérateur doit le lire au lieu
 * de croire la personne réintégrée. Une cause illisible n'est pas inventée.
 *
 * OPTIMISTE : la personne quitte la liste des bannis avant la réponse, et y
 * revient à sa place sur un refus ou une panne.
 */
export type BannedMember = {
  readonly participantId: string;
  readonly userId: string | null;
  readonly username: string | null;
  readonly displayName: string;
  readonly avatar: string | undefined;
  readonly role: string;
  readonly bannedAt: string;
  readonly canLift: boolean;
};

export type MembershipWithheld = {
  readonly code: string;
  readonly message: string;
  readonly existingConversationId?: string;
  readonly retryAfter?: number;
};

export type LiftBanOutcome =
  | { readonly ok: true; readonly restored: boolean; readonly withheld: MembershipWithheld | null }
  | Extract<MemberActionOutcome, { readonly ok: false }>;

export const BANNED_MEMBERS_STALE_TIME = 30_000;

export const bannedMembersQueryKey = (conversationId: string) => ['conversation-banned-members', conversationId] as const;

const text = z.optional(z.nullable(z.string()));

const WireBanned = z.object({
  participantId: z.string().check(z.minLength(1)),
  userId: text,
  username: text,
  displayName: text,
  avatar: text,
  role: text,
  bannedAt: z.string(),
  canLift: z.optional(z.boolean()),
});

const WireWithheld = z.object({
  code: z.string().check(z.minLength(1)),
  message: z.string(),
  existingConversationId: z.optional(z.nullable(z.string())),
  retryAfter: z.optional(z.nullable(z.number())),
});

const WireUnban = z.object({
  membershipRestored: z.optional(z.boolean()),
  membershipWithheld: z.optional(z.unknown()),
});

const present = (value: string | null | undefined): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

export function decodeBannedMembers(raw: unknown): readonly BannedMember[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): readonly BannedMember[] => {
    const parsed = WireBanned.safeParse(entry);
    if (!parsed.success) return [];
    const wire = parsed.data;
    const username = present(wire.username);
    return [{
      participantId: wire.participantId,
      userId: present(wire.userId),
      username,
      displayName: present(wire.displayName) ?? username ?? '',
      avatar: present(wire.avatar) ?? undefined,
      role: present(wire.role) ?? 'member',
      bannedAt: wire.bannedAt,
      // Une passerelle qui ne le dit pas n'autorise rien : pas de bouton qu'elle refuserait.
      canLift: wire.canLift === true,
    }];
  });
}

function decodeWithheld(raw: unknown): MembershipWithheld | null {
  const parsed = WireWithheld.safeParse(raw);
  if (!parsed.success) return null;
  const { code, message, existingConversationId, retryAfter } = parsed.data;
  const conversation = present(existingConversationId);
  return {
    code,
    message,
    ...(conversation === null ? {} : { existingConversationId: conversation }),
    ...(typeof retryAfter === 'number' && retryAfter > 0 ? { retryAfter } : {}),
  };
}

function decodeUnban(raw: unknown): { readonly restored: boolean; readonly withheld: MembershipWithheld | null } {
  const parsed = WireUnban.safeParse(raw);
  if (!parsed.success) return { restored: false, withheld: null };
  return { restored: parsed.data.membershipRestored === true, withheld: decodeWithheld(parsed.data.membershipWithheld) };
}

export async function loadBannedMembers(
  params: ConversationsDeps & { readonly conversationId: string; readonly signal?: AbortSignal },
): Promise<ApiResult<readonly BannedMember[]>> {
  if (params.source !== 'gateway') return { ok: true, data: [] };
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: conversationsEndpoints.byIdParticipantsBanned(params.conversationId),
    ...(params.signal === undefined ? {} : { signal: params.signal }),
  });
  if (!result.ok) return result;
  return { ok: true, data: decodeBannedMembers(result.data) };
}

export function bannedMembersQueryOptions(deps: ConversationsDeps, conversationId: string) {
  return {
    queryKey: bannedMembersQueryKey(conversationId),
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }): Promise<readonly BannedMember[]> => {
      const result = await loadBannedMembers({ ...deps, conversationId, ...(signal === undefined ? {} : { signal }) });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
    staleTime: BANNED_MEMBERS_STALE_TIME,
  };
}

export async function liftConversationBan(params: {
  readonly deps: ConversationsDeps & { readonly queryClient: QueryClient };
  readonly conversationId: string;
  readonly member: BannedMember;
}): Promise<LiftBanOutcome> {
  const { deps, conversationId, member } = params;
  const key = bannedMembersQueryKey(conversationId);
  // Une lecture en vol rendrait la personne à la liste après le retrait optimiste.
  await deps.queryClient.cancelQueries({ queryKey: key });
  const place = deps.queryClient.getQueryData<readonly BannedMember[]>(key)?.findIndex((b) => b.participantId === member.participantId) ?? -1;
  deps.queryClient.setQueryData<readonly BannedMember[]>(key, (list) => list?.filter((b) => b.participantId !== member.participantId));
  // On remet la SEULE ligne retirée, sans écraser ce qu'une lecture plus fraîche a posé entre-temps.
  const restore = () => {
    deps.queryClient.setQueryData<readonly BannedMember[]>(key, (list) => {
      if (list === undefined || list.some((b) => b.participantId === member.participantId)) return list;
      const at = place < 0 ? list.length : Math.min(place, list.length);
      return [...list.slice(0, at), member, ...list.slice(at)];
    });
    void deps.queryClient.invalidateQueries({ queryKey: key });
  };

  let result: ApiResult<unknown>;
  try {
    result = await deps.transport.request<unknown>({
      method: 'PATCH',
      path: conversationsEndpoints.byIdParticipantsByUserIdUnban(conversationId, member.participantId),
      body: {},
    });
  } catch (error) {
    restore();
    return { ok: false, reason: 'failed', error: error instanceof Error ? error.message : 'network' };
  }
  if (!result.ok) {
    restore();
    return managementFailureOf(result);
  }
  const outcome = decodeUnban(result.data);
  void deps.queryClient.invalidateQueries({ queryKey: key });
  if (outcome.restored) void deps.queryClient.invalidateQueries({ queryKey: conversationMembersQueryKey(conversationId) });
  return { ok: true, ...outcome };
}
