import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_LIMITS } from '../../config/message-limits';
import { applyPersonalHistoryHiding, readPersonalHistoryHiding } from '../personalHistoryFilter';
import { translatableTextOf } from '../messaging/atRestTranslationSource';
import { withOrphanedSenderRepair } from '../messaging/withOrphanedSenderRepair';
import { contentDisappears } from '../messaging/sealMessageAttachments';
import { AT_REST_MESSAGE_SELECT, type AtRestKeyring } from '../messaging/serverAtRest';
import { isAgentNotice } from './agentNotices';
import type { IdentityMask } from './identityMask';

/**
 * CE QUE L'AGENT LIT (#24284) : les derniers messages écrits de CE tête-à-tête, depuis
 * l'accord de la personne, sans ce qu'elle a effacé, sans ce qui disparaît, sans les avis.
 */
export type ExchangeTurn = { readonly role: 'user' | 'assistant'; readonly text: string };

const EXCHANGE_MESSAGES = 14;
const EXCHANGE_CHARACTERS = 12_000;
const TURN_CHARACTERS = MESSAGE_LIMITS.MAX_MESSAGE_LENGTH;

const EXCHANGE_SELECT = {
  id: true,
  content: true,
  originalLanguage: true,
  messageType: true,
  createdAt: true,
  deletedAt: true,
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  ephemeralDuration: true,
  expiresAt: true,
  sender: { select: { userId: true } },
  ...AT_REST_MESSAGE_SELECT,
} as const;

type ExchangePrisma = Pick<PrismaClient, 'message'> & PrismaClient;

export type ReadMessage = {
  readonly id: string;
  readonly byAgent: boolean;
  /** `null` : rien d'écrit à lire (photo, vocal, message qui disparaît, message illisible). */
  readonly text: string | null;
  readonly language: string;
};

/** Du plus ancien au plus récent. */
export async function readExchange(
  { prisma, keyring }: { readonly prisma: ExchangePrisma; readonly keyring: AtRestKeyring },
  { conversationId, userId, agentId, since }: { readonly conversationId: string; readonly userId: string; readonly agentId: string; readonly since: Date },
): Promise<readonly ReadMessage[]> {
  const hiding = await readPersonalHistoryHiding(prisma, { userId, conversationId });
  const rows = await withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, () =>
    prisma.message.findMany({
      where: applyPersonalHistoryHiding({ conversationId, createdAt: { gte: since }, messageSource: { in: ['user', 'agent'] } }, hiding),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: EXCHANGE_MESSAGES,
      select: EXCHANGE_SELECT,
    }),
  );
  const read = await Promise.all(
    rows
      .filter((row) => !row.deletedAt && (row.sender?.userId === userId || row.sender?.userId === agentId))
      .map(async (row) => {
        const byAgent = row.sender?.userId === agentId;
        const text = contentDisappears(row) ? null : await translatableTextOf(row, keyring);
        return { id: row.id, byAgent, text: byAgent && text !== null && isAgentNotice(text) ? null : text, language: row.originalLanguage };
      }),
  );
  return [...read].reverse();
}

/** Les tours remis au modèle : masqués, réunis par auteur, bornés, la personne en premier et en dernier. */
export function maskedTurns(messages: readonly ReadMessage[], mask: IdentityMask): readonly ExchangeTurn[] {
  const masked = messages
    .filter((message): message is ReadMessage & { readonly text: string } => message.text !== null)
    .map((message) => ({ role: message.byAgent ? ('assistant' as const) : ('user' as const), text: mask.hide(message.text).slice(0, TURN_CHARACTERS) }));
  const joined = masked.reduce<readonly ExchangeTurn[]>((turns, turn) => {
    const last = turns.at(-1);
    return last && last.role === turn.role && last.text.length + turn.text.length < TURN_CHARACTERS
      ? [...turns.slice(0, -1), { role: turn.role, text: `${last.text}\n${turn.text}` }]
      : [...turns, turn];
  }, []);
  const kept = joined.reduceRight<{ readonly turns: readonly ExchangeTurn[]; readonly left: number }>(
    ({ turns, left }, turn) => (turn.text.length <= left ? { turns: [turn, ...turns], left: left - turn.text.length } : { turns, left: 0 }),
    { turns: [], left: EXCHANGE_CHARACTERS },
  ).turns;
  const start = kept.findIndex((turn) => turn.role === 'user');
  return start === -1 ? [] : kept.slice(start);
}
