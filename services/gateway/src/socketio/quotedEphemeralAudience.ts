import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withSealedQuote } from '../services/messaging/servedQuotedMessage';
import { loadQuoteCascadeAudience } from '../services/messaging/quoteCascade';
import { enhancedLogger } from '../utils/logger-enhanced';
import { scanLiveParticipants } from './conversationAudienceRooms';
import { BORN_MASKED_AT, isBornMaskedAt } from './maskedReaders';

const logger = enhancedLogger.child({ module: 'QuotedEphemeralAudience' });

export type QuotedEphemeralSubject = {
  readonly id?: string | null;
  readonly senderId?: string | null;
  readonly ephemeralDuration?: number | null;
  readonly effectFlags?: number | null;
};

/** Qui cite, et où : `keys` nomme l'auteur de la réponse, par son participant ou par son compte. */
export type QuotingAuthor = { readonly conversationId: string; readonly keys: ReadonlyArray<string | null | undefined> };

/**
 * #8562 — les lecteurs pour qui le message CITÉ par une diffusion est déjà
 * échu, par clé de room personnelle (`userId ?? participantId`), avec LEUR
 * échéance.
 *
 * Une diffusion de room sert UNE charge à tous : elle ne peut pas porter
 * l'échéance d'un éphémère, qui est PAR LECTEUR (`D(u)`). Sans cette audience,
 * une réponse neuve citant une flamme-œil déjà consommée par B republiait son
 * texte à B en temps réel — le scellement n'existait que dans le cache du web,
 * et se perdait au rechargement.
 *
 * #8630 — la chaîne ENTIÈRE : un message cité qui cite lui-même un éphémère
 * mort pour B est mort pour B, et la réponse qui le cite aussi. La variante
 * ({@link sealedQuoteVariant}) tue la réponse pour ces lecteurs.
 *
 * L'auteur du message cité n'y figure jamais : sa règle reste la sienne.
 *
 * Une lecture qui échoue rend une audience VIDE — la même règle que la liste
 * (`loadEphemeralReaderDeadlines`) : sans échéance connue, la citation est
 * servie comme au lecteur dont le décompte n'a pas démarré.
 *
 * #26042 — y figure aussi, sous l'échéance `BORN_MASKED_AT`, qui a le message cité masqué DEPUIS SA NAISSANCE : la
 * réponse n'est pas morte pour lui, elle lui part SANS citation ({@link sealedQuoteVariant}). Rien ne lui dit qu'une
 * ligne existe. Masques illisibles, ce sont tous les autres quand l'auteur se cite lui-même (#26082) : lui seul voit une
 * telle ligne, lui seul peut donc la citer. `quoting` à `null` : l'appelant ne lit que les échéances.
 */
export async function loadSealedQuoteAudience(
  prisma: Pick<PrismaClient, 'message' | 'messageStatusEntry' | 'userMessageDeletion' | 'participant'>,
  quoted: QuotedEphemeralSubject | null | undefined,
  quoting: QuotingAuthor | null,
  now: Date = new Date(),
): Promise<ReadonlyMap<string, Date>> {
  if (!quoted?.id) return new Map();
  const [deaths, masked] = await Promise.all([loadQuoteCascadeAudience(prisma, quoted.id, now), bornMaskedReaders(prisma, { id: quoted.id, senderId: quoted.senderId }, quoting)]);
  return masked.length === 0 ? deaths : new Map([...deaths, ...masked.map((userId) => [userId, BORN_MASKED_AT] as const)]);
}

async function bornMaskedReaders(
  prisma: Pick<PrismaClient, 'userMessageDeletion' | 'participant'>,
  quoted: Pick<QuotedEphemeralSubject, 'senderId'> & { readonly id: string },
  quoting: QuotingAuthor | null,
): Promise<readonly string[]> {
  if (!quoting) return [];
  try {
    const rows = await prisma.userMessageDeletion.findMany({ where: { messageId: quoted.id, deletedAt: BORN_MASKED_AT }, select: { userId: true } });
    return rows.map(({ userId }) => userId);
  } catch (error) {
    logger.warn('born-masked quote readers unreadable', { messageId: quoted.id, error });
    return everyoneButSelfQuoter(prisma, quoted.senderId, quoting);
  }
}

/** Les autres lecteurs, si la citation est de soi-même ou d'un auteur inconnu ; personne si elle est d'un autre. */
async function everyoneButSelfQuoter(prisma: Pick<PrismaClient, 'participant'>, quotedSenderId: string | null | undefined, { conversationId, keys }: QuotingAuthor): Promise<readonly string[]> {
  const { rows } = await scanLiveParticipants<{ readonly id: string; readonly userId: string | null }>(prisma, conversationId, { id: true, userId: true });
  const isQuoting = ({ id, userId }: { readonly id: string; readonly userId: string | null }) => keys.includes(id) || (userId !== null && keys.includes(userId));
  const author = rows.find(isQuoting);
  if (author && quotedSenderId && quotedSenderId !== author.id && quotedSenderId !== author.userId) return [];
  return rows.filter((row) => !isQuoting(row)).map(({ id, userId }) => userId ?? id);
}

const withoutQuote = <T extends object>(payload: T): T => ({ ...payload, replyToId: undefined, replyTo: undefined });

/** La charge que reçoit la room personnelle `key` : scellée — réponse morte — si le lecteur est échu ; sans citation si le cité lui est masqué. */
export function sealedQuoteVariant<T extends object>(audience: ReadonlyMap<string, Date>, key: string, payload: T): T {
  const sealedAt = audience.get(key);
  if (!sealedAt) return payload;
  return isBornMaskedAt(sealedAt) ? withoutQuote(payload) : withSealedQuote(payload, sealedAt);
}

/** La charge unique d'une diffusion qui ne sait plus distinguer ses lecteurs : la plus stricte de leurs variantes. */
export function sealedForEveryone<T extends object>(audience: ReadonlyMap<string, Date>, payload: T): T {
  const deaths = [...audience.values()].filter((at) => !isBornMaskedAt(at)).map((at) => at.getTime());
  const unquoted = deaths.length === audience.size ? payload : withoutQuote(payload);
  return deaths.length === 0 ? unquoted : withSealedQuote(unquoted, new Date(Math.min(...deaths)));
}

/**
 * #8686 — la mort de la chaîne citée pour le lecteur d'une room personnelle
 * (`userId ?? id`, la clé de l'audience) : `conversation:updated` lui sert sa
 * ligne de liste « expirée », comme `GET /conversations`.
 */
export function quotedDeathFor(
  audience: ReadonlyMap<string, Date> | undefined,
  participant: { readonly id: string; readonly userId?: string | null },
): Date | null {
  const at = audience?.get(participant.userId ?? participant.id);
  return at && !isBornMaskedAt(at) ? at : null;
}
