import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { officialAgentId } from './account';

/**
 * L'agent privé peut-il répondre ? (#24284)
 *
 * - `off` : l'administration ne l'a pas ouvert (`assistantEnabled`), le service n'est pas
 *   déployé, ou son compte n'existe pas. Il se tait et l'écran le dit.
 * - `down` : ouvert, mais le service ou sa clé ne répond pas. Une question reçoit « réessaie ».
 * - `ready` : il répond, et l'on sait QUI lira les messages. Un service prêt qui ne le dit pas
 *   vaut une panne : personne n'a pu l'accepter.
 *
 * Une lecture en échec vaut `off` ou `down`, jamais `ready`.
 */
export type AssistantAvailability =
  | { readonly state: 'off' | 'down'; readonly provider: string | null }
  | { readonly state: 'ready'; readonly provider: string };

type AvailabilityPrisma = Pick<PrismaClient, 'user' | 'agentGlobalConfig'>;

export type AssistantStatus = { readonly ready: boolean; readonly provider: string | null };

const READY_TTL_MS = 60_000;
const DOWN_TTL_MS = 10_000;
const DOWN: AssistantStatus = { ready: false, provider: null };

export function assistantAvailability({
  prisma,
  status,
  report,
  now = Date.now,
}: {
  readonly prisma: AvailabilityPrisma;
  /** `null` : la passerelle n'a pas l'adresse du service. */
  readonly status: (() => Promise<AssistantStatus>) | null;
  readonly report: (message: string, error: unknown) => void;
  readonly now?: () => number;
}): () => Promise<AssistantAvailability> {
  let known: { readonly status: AssistantStatus; readonly until: number } | null = null;
  let inFlight: Promise<AssistantStatus> | null = null;

  const ask = async (read: () => Promise<AssistantStatus>): Promise<AssistantStatus> => {
    const answer = await read().catch((error: unknown) => {
      report('agent assistant: status unreadable', error);
      return DOWN;
    });
    known = { status: answer, until: now() + (answer.ready ? READY_TTL_MS : DOWN_TTL_MS) };
    return answer;
  };

  const statusNow = (read: () => Promise<AssistantStatus>): Promise<AssistantStatus> => {
    if (known && known.until > now()) return Promise.resolve(known.status);
    inFlight ??= ask(read).finally(() => { inFlight = null; });
    return inFlight;
  };

  const opened = async (): Promise<boolean> => {
    const [config, agentId] = await Promise.all([
      prisma.agentGlobalConfig.findFirst({ orderBy: { updatedAt: 'desc' }, select: { assistantEnabled: true } }),
      officialAgentId(prisma),
    ]);
    return config?.assistantEnabled === true && agentId !== null;
  };

  return async () => {
    if (!status) return { state: 'off', provider: null };
    try {
      if (!(await opened())) return { state: 'off', provider: null };
    } catch (error) {
      report('agent assistant: switch unreadable, kept off', error);
      return { state: 'off', provider: null };
    }
    const { ready, provider } = await statusNow(status);
    return ready && provider ? { state: 'ready', provider } : { state: 'down', provider };
  };
}
