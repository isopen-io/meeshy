import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { withoutAttachmentReplyTo } from '../services/messaging/attachmentReplySnapshot';
import { withSealedQuote } from '../services/messaging/servedQuotedMessage';
import { readQuoteCascadeAudience, type QuoteCascadePrisma } from '../services/messaging/quoteCascade';
import { enhancedLogger } from '../utils/logger-enhanced';
import { withoutDeadShareLinks } from '../services/attachments/fileReaderAdmission';
import { BORN_MASKED_AT } from './maskedReaders';
import { readersBelowFloor } from './translationReaders';

const logger = enhancedLogger.child({ module: 'QuotedEphemeralAudience' });

export type QuotedEphemeralSubject = {
  readonly id?: string | null;
  readonly senderId?: string | null;
  readonly sender?: { readonly userId?: string | null } | null;
  readonly ephemeralDuration?: number | null;
  readonly effectFlags?: number | null;
  readonly createdAt?: Date | string | null;
};

/**
 * L'auteur de la réponse, par son PARTICIPANT et par son COMPTE : il faut les deux. Une ligne qui sort d'un envoi porte
 * le compte dans `senderId` et le participant dans `senderParticipantId`, alors que le cité garde son participant.
 */
export type QuotingAuthor = {
  readonly keys: ReadonlyArray<string | null | undefined>;
  readonly conversationId: string;
  /** Les participants que l'appelant tient DÉJÀ : personne arrivé après le cité, et la règle du plancher ne lit rien. */
  readonly participants?: ReadonlyArray<{ readonly joinedAt: Date; readonly historyVisibleFrom: Date | null | undefined }>;
};

/**
 * Ce qu'une citation retire, par clé de room personnelle. Deux faits distincts, portés à part parce qu'un même lecteur
 * peut relever des deux (#26082) : `deaths`, la réponse est morte pour lui ; `masked`, le cité lui est masqué, ou se tient
 * avant son plancher d'historique (#26215).
 * `deathsComplete` à `false` : des morts peuvent manquer, et une sortie qui ne sait pas sceller se tait (#26183).
 * `authorOnly` : masques illisibles, la citation ne va qu'à ces clés, celles de l'auteur. `null` : tous la lisent. VIDE :
 * plancher illisible ou trop de membres dessous ({@link QUOTED_FLOOR_SCAN_CAP}), elle ne va à personne.
 * `barred` : sous plancher ET hors de la porte de lecture (lien d'entrée mort). La room perd ces clés, et leur room
 * personnelle ne reçoit rien : la variante sans citation porterait encore la réponse.
 */
export type SealedQuoteAudience = {
  readonly deaths: ReadonlyMap<string, Date>;
  readonly deathsComplete: boolean;
  readonly masked: ReadonlySet<string>;
  readonly authorOnly: ReadonlySet<string> | null;
  readonly barred?: ReadonlySet<string>;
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
 *
 * #26215 — `masked` porte aussi qui a le cité sous son plancher d'historique, l'auteur de la réponse compris
 * ({@link authorQuoteVariant}). Le plancher est celui de `readersBelowFloor`, jamais une seconde loi.
 */
export async function loadSealedQuoteAudience(
  prisma: Pick<PrismaClient, 'message' | 'messageStatusEntry' | 'userMessageDeletion' | 'participant' | 'conversationShareLink'>,
  quoted: QuotedEphemeralSubject | null | undefined,
  quoting: QuotingAuthor | null,
  now: Date = new Date(),
): Promise<SealedQuoteAudience> {
  if (!quoted?.id) return NO_SEALED_QUOTE;
  const reading = readQuoteCascadeAudience(prisma, quoted.id, now);
  if (!quoting) {
    const { deaths, complete } = await reading;
    return { ...NO_SEALED_QUOTE, deaths, deathsComplete: complete };
  }
  const [cascade, masks, floored] = await Promise.all([
    reading,
    bornMasks(prisma, quoted.id, [quoted.senderId, quoted.sender?.userId], quoting),
    flooredReaders(prisma, quoting, quoted.createdAt instanceof Date ? quoted.createdAt : reading.then(({ quotedAt }) => quotedAt), now),
  ]);
  return {
    deaths: cascade.deaths,
    deathsComplete: cascade.complete,
    masked: floored?.keys.size ? new Set([...masks.masked, ...floored.keys]) : masks.masked,
    authorOnly: floored === null ? new Set() : masks.authorOnly,
    ...(floored?.barred.size ? { barred: floored.barred } : {}),
  };
}

type FlooredReaders = { readonly keys: ReadonlySet<string>; readonly barred: ReadonlySet<string> };
const NOBODY_FLOORED: FlooredReaders = { keys: new Set(), barred: new Set() };

/** Les lignes qu'une réponse accepte de lire. Au-delà, elle part sans citation pour tous, et la relecture du fil la rend. */
export const QUOTED_FLOOR_SCAN_CAP = 1_000;

const keyOf = ({ userId, id }: { readonly userId: string | null; readonly id: string }): string => userId ?? id;

/** Qui a le cité sous son plancher. `null` : on ne sait pas le dire, la citation ne part à personne. */
async function flooredReaders(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink'>,
  { conversationId, participants }: QuotingAuthor,
  quotedAt: Date | null | Promise<Date | null>,
  now: Date,
): Promise<FlooredReaders | null> {
  try {
    const citedAt = await quotedAt;
    const arrivedAfter = (at: Date | null | undefined): boolean => citedAt === null || (at instanceof Date && at > citedAt);
    if (participants && !participants.some(({ joinedAt, historyVisibleFrom }) => arrivedAfter(joinedAt) || arrivedAfter(historyVisibleFrom))) return NOBODY_FLOORED;
    const { complete, floorsUnreadable, rows } = await readersBelowFloor(prisma, conversationId, citedAt, {
      scanLabel: 'quoted-message-floor',
      cap: QUOTED_FLOOR_SCAN_CAP,
      narrowedToFloors: true,
    });
    if (!complete || floorsUnreadable) return null;
    if (rows.length === 0) return NOBODY_FLOORED;
    const admitted = new Set((await withoutDeadShareLinks(prisma, rows, now)).map(keyOf));
    const keys = new Set(rows.map(keyOf));
    return { keys, barred: new Set([...keys].filter((key) => !admitted.has(key))) };
  } catch (error) {
    logger.warn('history floors unreadable — the reply leaves without its quote', { conversationId, error });
    return null;
  }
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

export const withoutQuote = <T extends object>(payload: T): T => ({
  ...payload,
  replyToId: undefined,
  replyTo: undefined,
  ...('metadata' in payload ? { metadata: withoutAttachmentReplyTo(payload.metadata) } : {}),
});

/** Les clés que la room ne peut pas servir : chacune reçoit sa variante ({@link sealedQuoteVariant}). */
export const sealedQuoteReaders = ({ deaths, masked, authorOnly }: SealedQuoteAudience): ReadonlySet<string> =>
  new Set([...deaths.keys(), ...masked, ...(authorOnly ?? [])]);

/**
 * Les mêmes, moins l'auteur de la réponse, que sa propre charge sert. Un auteur SANS compte sous plancher reste nommé :
 * aucune room de compte ne l'écarte de la diffusion commune.
 */
export const peerQuoteReaders = (audience: SealedQuoteAudience, author: { readonly userId: string | null; readonly keys: ReadonlyArray<string | null | undefined> }): string[] =>
  [...sealedQuoteReaders(audience)].filter((key) => !author.keys.includes(key) || (author.userId === null && audience.masked.has(key)));

/** L'écho à l'auteur : sa réponse entière, sans la citation quand le cité est avant SON plancher, ou qu'on ne sait pas. */
export const authorQuoteVariant = <T extends object>({ masked, authorOnly }: SealedQuoteAudience, keys: QuotingAuthor['keys'], payload: T): T =>
  authorOnly?.size === 0 || known(keys).some((key) => masked.has(key)) ? withoutQuote(payload) : payload;

/** Qui ne reçoit RIEN de la réponse : ceux à qui la ligne est masquée, et {@link SealedQuoteAudience.barred}. */
export const withheldFromReply = ({ barred }: SealedQuoteAudience, masked: ReadonlySet<string>): ReadonlySet<string> =>
  barred ? new Set([...masked, ...barred]) : masked;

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
