import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withSealedQuote } from '../services/messaging/servedQuotedMessage';
import { readQuoteCascadeAudience, type QuoteCascadePrisma } from '../services/messaging/quoteCascade';
import { enhancedLogger } from '../utils/logger-enhanced';
import { BORN_MASKED_AT } from './maskedReaders';

const logger = enhancedLogger.child({ module: 'QuotedEphemeralAudience' });

export type QuotedEphemeralSubject = {
  readonly id?: string | null;
  readonly senderId?: string | null;
  readonly sender?: { readonly userId?: string | null } | null;
  readonly ephemeralDuration?: number | null;
  readonly effectFlags?: number | null;
};

/**
 * L'auteur de la réponse, par son PARTICIPANT et par son COMPTE : il faut les deux. Une ligne qui sort d'un envoi porte
 * le compte dans `senderId` et le participant dans `senderParticipantId`, alors que le cité garde son participant.
 */
export type QuotingAuthor = { readonly keys: ReadonlyArray<string | null | undefined> };

/**
 * Ce qu'une citation retire, par clé de room personnelle. Deux faits distincts, portés à part parce qu'un même lecteur
 * peut relever des deux (#26082) : `deaths`, la réponse est morte pour lui ; `masked`, le cité lui est masqué.
 * `deathsComplete` à `false` : des morts peuvent manquer, et une sortie qui ne sait pas sceller se tait (#26183).
 * `authorOnly` : masques illisibles, la citation ne va qu'à ces clés, celles de l'auteur. `null` : tous la lisent.
 */
export type SealedQuoteAudience = {
  readonly deaths: ReadonlyMap<string, Date>;
  readonly deathsComplete: boolean;
  readonly masked: ReadonlySet<string>;
  readonly authorOnly: ReadonlySet<string> | null;
};

export const NO_SEALED_QUOTE: SealedQuoteAudience = { deaths: new Map(), deathsComplete: true, masked: new Set(), authorOnly: null };

/** L'appelant n'a pas résolu l'audience : la citation ne part à personne. */
export const UNRESOLVED_QUOTE: SealedQuoteAudience = { ...NO_SEALED_QUOTE, deathsComplete: false, authorOnly: new Set() };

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
 * Une lecture qui échoue rend une audience VIDE et `deathsComplete: false` — la même règle que la liste
 * (`loadEphemeralReaderDeadlines`) : sans échéance connue, la citation est
 * servie comme au lecteur dont le décompte n'a pas démarré.
 *
 * #26042 — `masked` : qui a le message cité masqué DEPUIS SA NAISSANCE. La réponse lui part SANS citation, rien ne lui dit
 * qu'une ligne existe. Masques illisibles, la citation que l'auteur fait de lui-même (ou d'un auteur inconnu) ne va qu'à
 * lui (#26082) : lui seul voit une telle ligne, lui seul peut donc la citer. Cela se décide sans lire les participants,
 * dont la lecture peut échouer aussi. `quoting` à `null` : l'appelant ne lit que les échéances.
 */
export async function loadSealedQuoteAudience(
  prisma: Pick<PrismaClient, 'message' | 'messageStatusEntry' | 'userMessageDeletion'>,
  quoted: QuotedEphemeralSubject | null | undefined,
  quoting: QuotingAuthor | null,
  now: Date = new Date(),
): Promise<SealedQuoteAudience> {
  if (!quoted?.id) return NO_SEALED_QUOTE;
  const [cascade, masks] = await Promise.all([
    readQuoteCascadeAudience(prisma, quoted.id, now),
    quoting ? bornMasks(prisma, quoted.id, [quoted.senderId, quoted.sender?.userId], quoting) : NO_SEALED_QUOTE,
  ]);
  return { deaths: cascade.deaths, deathsComplete: cascade.complete, masked: masks.masked, authorOnly: masks.authorOnly };
}

const known = (keys: ReadonlyArray<string | null | undefined>): string[] => keys.filter((key): key is string => Boolean(key));

async function bornMasks(
  prisma: Pick<PrismaClient, 'userMessageDeletion'>,
  messageId: string,
  quotedAuthor: ReadonlyArray<string | null | undefined>,
  quoting: QuotingAuthor,
): Promise<Pick<SealedQuoteAudience, 'masked' | 'authorOnly'>> {
  try {
    const rows = await prisma.userMessageDeletion.findMany({ where: { messageId, deletedAt: BORN_MASKED_AT }, select: { userId: true } });
    return { masked: new Set(rows.map(({ userId }) => userId)), authorOnly: null };
  } catch (error) {
    logger.warn('born-masked quote readers unreadable', { messageId, error });
    const author = new Set(known(quoting.keys));
    const cited = known(quotedAuthor);
    return { masked: new Set(), authorOnly: cited.length === 0 || cited.some((key) => author.has(key)) ? author : null };
  }
}

/**
 * Pour qui la réponse est morte, à l'usage des sorties qui portent son texte sans pouvoir le sceller : mention, bannière,
 * traduction. `null` : lecture impossible, rien ne part (#26183).
 */
export const deadReplyReaders = ({ deaths, deathsComplete }: Pick<SealedQuoteAudience, 'deaths' | 'deathsComplete'>): ReadonlySet<string> | null =>
  deathsComplete ? new Set(deaths.keys()) : null;

/**
 * Les lecteurs déjà écartés d'une traduction ou d'une transcription, plus ceux pour qui la réponse est morte. LÈVE quand
 * la lecture est impossible : les appelants tiennent déjà une audience illisible pour « rien ne part ».
 */
export async function withDeadReplyReaders(
  prisma: QuoteCascadePrisma,
  replyToId: string | null | undefined,
  excluded: ReadonlySet<string>,
  now: Date = new Date(),
): Promise<ReadonlySet<string>> {
  const { deaths, complete } = await readQuoteCascadeAudience(prisma, replyToId, now);
  if (!complete) throw new Error('quoted message deadlines unreadable');
  return deaths.size === 0 ? excluded : new Set([...excluded, ...deaths.keys()]);
}

const withoutQuote = <T extends object>(payload: T): T => ({ ...payload, replyToId: undefined, replyTo: undefined });

/** Les clés que la room ne peut pas servir : chacune reçoit sa variante ({@link sealedQuoteVariant}). */
export const sealedQuoteReaders = ({ deaths, masked, authorOnly }: SealedQuoteAudience): ReadonlySet<string> =>
  new Set([...deaths.keys(), ...masked, ...(authorOnly ?? [])]);

/** La charge COMMUNE de la room : sans citation dès qu'on ne sait pas à qui la taire. */
export const commonQuoteVariant = <T extends object>({ authorOnly }: SealedQuoteAudience, payload: T): T => (authorOnly ? withoutQuote(payload) : payload);

/** La charge de la room personnelle `key`, depuis la charge ENTIÈRE : la mort s'applique d'abord, puis la citation se retire. */
export function sealedQuoteVariant<T extends object>({ deaths, masked, authorOnly }: SealedQuoteAudience, key: string, payload: T): T {
  const deathAt = deaths.get(key);
  const sealed = deathAt ? withSealedQuote(payload, deathAt) : payload;
  return masked.has(key) || (authorOnly !== null && !authorOnly.has(key)) ? withoutQuote(sealed) : sealed;
}

/** La charge unique d'une diffusion qui ne sait plus distinguer ses lecteurs : la plus stricte de leurs variantes. */
export function sealedForEveryone<T extends object>({ deaths, masked, authorOnly }: SealedQuoteAudience, payload: T): T {
  const sealed = deaths.size === 0 ? payload : withSealedQuote(payload, new Date(Math.min(...[...deaths.values()].map((at) => at.getTime()))));
  return masked.size > 0 || authorOnly !== null ? withoutQuote(sealed) : sealed;
}

/**
 * #8686 — la mort de la chaîne citée pour le lecteur d'une room personnelle
 * (`userId ?? id`, la clé de l'audience) : `conversation:updated` lui sert sa
 * ligne de liste « expirée », comme `GET /conversations`.
 */
export const quotedDeathFor = (
  audience: SealedQuoteAudience | undefined,
  participant: { readonly id: string; readonly userId?: string | null },
): Date | null => audience?.deaths.get(participant.userId ?? participant.id) ?? null;
