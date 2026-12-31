import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { contentPrismsFor, electForRecipient, type ContentPrism } from '../notifications/recipient-prism';
import { generateDefaultConversationTitle } from '@meeshy/shared/utils/conversation-helpers';
import { resolveParticipantAvatar, resolveParticipantDisplayName } from '@meeshy/shared/utils/participant-helpers';
import { sharedTranslationServerReadsMessage } from '@meeshy/shared/utils/shared-translation-eligibility';
import type { GlobalSearchPagination, MessageSearchHit } from '@meeshy/shared/types/global-search';
import { contentExitLaw, type ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';

import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { withExistingConversations } from '../conversations/existingConversations';
import { buildLastMessagePreviewTranslations } from '../conversations/last-message-preview';
import { applyHistoryFloor, HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloorsOrFail } from '../historyFloor';
import { applyPersonalHistoryHiding, loadPersonalHistoryHidingByConversation, NO_PERSONAL_HIDING } from '../personalHistoryFilter';
import { withoutCaptureNotices } from '../messaging/captureNoticeVisibility';
import { withOrphanedSenderRepair } from '../messaging/withOrphanedSenderRepair';
import { keepAliveForReader } from '../messaging/quoteCascade';
import { appearsInSearch, SEARCH_EXIT_LAW_SELECT, onlyDiscoverable } from '../messaging/searchExitLaw';
import { newestPlace, readVisibleRows } from '../messaging/searchVisibleRows';
import { discoverableBits, messagesSaying, readDesignated, searchedScope, transcribedLot, transcribedTextsOf, translatedLot, type Lot } from '../messaging/designatedMessages';
import { AT_REST_EMPTY_SCAN_LIMIT, AT_REST_SCAN_LIMIT, openForSearch, scanAtRest, searchKeyring } from '../messaging/atRestSearch';
import { isServerAtRestMode, type AtRestKeyring } from '../messaging/serverAtRest';
import { decodeCursor, encodeCursor, isAtOrNewerThan, keysetBeforeClause, type CursorData } from '../../utils/keyset-cursor';
import {
  answeringPiece,
  SEARCH_HIT_ATTACHMENT_SELECT,
  servedTranscript,
  type SearchHitAttachment,
} from './searchHitTranscript';

/**
 * #14619 — LA RECHERCHE DE MESSAGES DE LA LISTE DES CONVERSATIONS.
 *
 * Elle cherche dans TOUTES les conversations du lecteur à la fois, et chaque
 * loi que la recherche d'UNE conversation (`messages-search.ts`) applique y
 * vaut, conversation par conversation :
 * - l'appartenance VIVANTE (`PARTICIPATION_VIVANTE`) : jamais un salon dont on
 *   n'est pas membre actif, ni une conversation désactivée ;
 * - le serveur ne cherche que ce qu'il LIT : une conversation `e2ee` sort de la
 *   portée, un message chiffré aussi (#12994) — la recherche e2ee est locale ;
 * - le plancher d'historique et le masquage personnel, posés dans la REQUÊTE
 *   par les mêmes constructeurs, une clause par conversation qui en porte ;
 * - la loi de sortie (#10429) : vue unique, éphémère, pièce jointe protégée,
 *   réponse à ce qui est mort pour le lecteur ;
 * - les avis de capture, qui ne se trouvent jamais par leur texte ici.
 *
 * Le texte SERVI est celui du Prisme du lecteur (`resolvePrismTranslation`).
 *
 * #14367 — un message `server`/`hybrid` se cherche ouvert (`atRestSearch.ts`),
 * et se sert ouvert, quelle que soit la lecture qui l'a trouvé.
 *
 * #16957 — LE FLOU VOYAGE AVEC LE RÉSULTAT. Un flouté paraît (ce n'est pas une
 * disparition), mais porte `isBlurred` pour que le client le VOILE. Un client
 * qui ne déclare pas `protectionCaps` ne sait pas voiler : il ne reçoit aucun
 * flouté, et aucune transcription n'est cherchée pour lui (#16958).
 */

export type GlobalMessageSearchParams = {
  readonly userId: string;
  readonly languages: readonly string[];
  readonly query: string;
  readonly limit: number;
  readonly cursor?: string;
  readonly protectionCaps?: boolean;
  /** Demandé avant d'ouvrir plus de messages qu'à l'ordinaire pour une page vide. */
  readonly mayGoLong?: () => Promise<boolean>;
};

export type GlobalMessageSearchPage = {
  readonly data: MessageSearchHit[];
  readonly pagination: GlobalSearchPagination;
};

/** Messages traduits (et transcrits) lus par requête, au plus, tour après tour. */
const ORDINARY_LOTS = [200, 800];
/** Les mêmes, tant que la page est VIDE : un client livré affiche « aucun résultat » (#26907). */
const LOTS = [...ORDINARY_LOTS, ...Array.from({ length: 9 }, () => 1000)];
const total = (lots: readonly number[]): number => lots.reduce((sum, lot) => sum + lot, 0);
export const TRANSLATED_SCAN_LIMIT = total(ORDINARY_LOTS);
export const TRANSLATED_EMPTY_SCAN_LIMIT = total(LOTS);
/** Identifiants relus à la fois : au-delà, une liste `in` coûte comme son carré. */
const READ_TOGETHER = 100;
const TITLE_MEMBER_SAMPLE = 5;

type Scope = {
  readonly participantByConversation: ReadonlyMap<string, string>;
  readonly modeByConversation: ReadonlyMap<string, string | null>;
  readonly clauses: Record<string, unknown>[];
};

const EMPTY_PAGE = (limit: number): GlobalMessageSearchPage => ({ data: [], pagination: { limit, hasMore: false, nextCursor: null } });

async function readerScope(prisma: PrismaClient, userId: string): Promise<Scope | null> {
  const memberships = await withExistingConversations(
    await prisma.participant.findMany({
      where: { userId, ...PARTICIPATION_VIVANTE },
      select: { id: true, conversationId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
    }),
    (ids) => prisma.conversation.findMany({ where: { id: { in: ids } }, take: ids.length, select: { id: true, isActive: true, encryptionMode: true } }),
  );
  const readable = memberships.filter((m) => {
    if (m.conversation.isActive !== true) return false;
    return sharedTranslationServerReadsMessage({ conversationEncryptionMode: m.conversation.encryptionMode, messageIsEncrypted: false, messageEncryptionMode: null });
  });
  if (readable.length === 0) return null;

  const { floors, unreadableConversationIds } = await loadHistoryFloorsOrFail(prisma, readable);
  const unreadable = new Set(unreadableConversationIds);
  const served = readable.filter((m) => !unreadable.has(m.conversationId));
  if (served.length === 0) return null;

  const ids = served.map((m) => m.conversationId);
  const hidings = await loadPersonalHistoryHidingByConversation(prisma, { userId, conversationIds: ids });
  const bounded = ids.filter((id) => floors.has(id) || hidings.has(id));
  const plain = ids.filter((id) => !floors.has(id) && !hidings.has(id));
  const clauses = [
    ...(plain.length > 0 ? [{ conversationId: { in: plain } }] : []),
    ...bounded.map((id) => applyPersonalHistoryHiding(applyHistoryFloor({ conversationId: id }, floors.get(id) ?? null), hidings.get(id) ?? NO_PERSONAL_HIDING)),
  ];
  return {
    participantByConversation: new Map(served.map((m) => [m.conversationId, m.id])),
    modeByConversation: new Map(served.map((m) => [m.conversationId, m.conversation.encryptionMode ?? null])),
    clauses,
  };
}

const HIT_SELECT = {
  id: true,
  conversationId: true,
  content: true,
  originalLanguage: true,
  messageType: true,
  messageSource: true,
  translations: true,
  createdAt: true,
  replyToId: true,
  isEncrypted: true,
  encryptionMode: true,
  encryptedContent: true,
  encryptionMetadata: true,
  ...SEARCH_EXIT_LAW_SELECT,
  attachments: SEARCH_HIT_ATTACHMENT_SELECT,
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatar: true,
      user: { select: { username: true, displayName: true, avatar: true } },
    },
  },
} as const;

type HitRow = ContentExitProjection & {
  readonly id: string;
  readonly conversationId: string;
  readonly content: string | null;
  readonly originalLanguage: string | null;
  readonly messageType: string | null;
  readonly translations: unknown;
  readonly createdAt: Date;
  readonly isEncrypted: boolean | null;
  readonly encryptionMode: string | null;
  readonly isBlurred: boolean | null;
  readonly effectFlags: number | null;
  readonly attachments: readonly SearchHitAttachment[];
  readonly sender: {
    readonly id: string;
    readonly userId: string | null;
    readonly displayName: string | null;
    readonly avatar: string | null;
    readonly user: { readonly username: string | null; readonly displayName: string | null; readonly avatar: string | null } | null;
  } | null;
};

const translationMatches = (translations: unknown, needle: string): boolean => {
  if (!translations || typeof translations !== 'object' || Array.isArray(translations)) return false;
  return Object.values(translations as Record<string, unknown>).some((entry) => {
    if (typeof entry === 'string') return entry.toLowerCase().includes(needle);
    if (!entry || typeof entry !== 'object') return false;
    const record = entry as { isEncrypted?: unknown; text?: unknown };
    if (record.isEncrypted === true) return false;
    return typeof record.text === 'string' && record.text.toLowerCase().includes(needle);
  });
};

const byRecency = (a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }): number =>
  b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const placeOf = ({ createdAt, id }: { readonly createdAt: Date; readonly id: string }): CursorData => ({ createdAt: createdAt.toISOString(), id });

/** Ce qu'une des moitiés de la recherche a lu : ce qu'elle a trouvé, et où elle s'est arrêtée (`null` : tout est lu). */
type Reading = { readonly rows: readonly HitRow[]; readonly bound: CursorData | null };
type Readings = { readonly content: Reading; readonly translations: Reading; readonly transcripts: Reading };

const NOTHING: Reading = { rows: [], bound: null };

type ScanOptions = {
  readonly needle: string;
  readonly limit: number;
  readonly cursor: CursorData | null;
  readonly transcripts: boolean;
  readonly keyring: AtRestKeyring;
  /** Les messages traduits, et les transcrits, lus à ce tour. */
  readonly lot: number;
  /** Les messages chiffrés au repos déjà ouverts par les tours précédents. */
  readonly opened: number;
  /** Les tours précédents ont déjà trouvé : inutile d'ouvrir plus qu'à l'ordinaire. */
  readonly answered: boolean;
  /** Ce que le tour précédent a lu : une moitié qui a lu plus loin que son arrêt n'est pas relue. */
  readonly before?: Readings;
  readonly mayGoLong?: () => Promise<boolean>;
};

/** De quoi juger une pièce transcrite, son message, et rien de plus : ni segments, ni voix clonée. */
const TRANSCRIBED_PIECE = {
  isEncrypted: 1, encryptionMode: 1, isViewOnce: 1, isBlurred: 1, effectFlags: 1, 'transcription.text': 1,
  translations: transcribedTextsOf('$translations'),
} as const;
const PROTECTION_COLUMNS = { isViewOnce: 1, isBlurred: 1, effectFlags: 1, ephemeralDuration: 1, expiresAt: 1 } as const;

const textAnswers = (row: Pick<HitRow, 'content' | 'translations'>, needle: string): boolean =>
  (row.content ?? '').toLowerCase().includes(needle) || translationMatches(row.translations, needle);

async function scanCandidates(prisma: PrismaClient, scope: Scope, options: ScanOptions) {
  const { needle, limit, cursor, transcripts, keyring, lot, opened, answered, before, mayGoLong } = options;
  const base = withoutCaptureNotices(onlyDiscoverable({
    deletedAt: null,
    AND: [{ OR: scope.clauses }, ...(cursor ? [keysetBeforeClause(cursor)] : [])],
  }));
  const scoped = searchedScope(base, { blurred: transcripts });
  const contentTake = limit * 3 + 1;
  const repaired = <T>(read: () => Promise<T>): Promise<T> =>
    withOrphanedSenderRepair({ prisma, conversationIds: [...scope.participantByConversation.keys()] }, read);
  // Ce que le lecteur RECEVRA, compté à la place de ce que la base a trouvé : une réponse morte ne remplit pas la page, et ne la fait pas finir.
  const served = async (rows: readonly HitRow[]) => servableForReader(prisma, scope, await openForSearch(rows, keyring), options);
  const hitsAmong = async (ids: readonly string[]) => (await repaired(() => prisma.message.findMany({
    where: { AND: [base, { id: { in: [...ids] } }] },
    select: HIT_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ids.length,
  }))) as unknown as HitRow[];
  const readByIds = async (ids: readonly string[]) => served(await hitsAmong(ids));

  const stillAhead = (reading: Reading | undefined): Reading | null => {
    if (!reading || !cursor || (reading.bound !== null && isAtOrNewerThan({ createdAt: new Date(reading.bound.createdAt), id: reading.bound.id }, cursor))) return null;
    return { rows: reading.rows.filter((row) => !isAtOrNewerThan(row, cursor)), bound: reading.bound };
  };

  /** Ne relit d'un lot que ce qui répond, jusqu'à remplir la page. */
  const answersOf = async ({ answering, last }: Lot): Promise<Reading> => {
    const collect = async (ids: readonly string[], found: readonly HitRow[]): Promise<readonly HitRow[]> =>
      ids.length === 0 || found.length >= contentTake ? found : collect(ids.slice(READ_TOGETHER), [...found, ...(await readByIds(ids.slice(0, READ_TOGETHER)))]);
    const found = await collect(answering, []);
    if (found.length >= contentTake) return { rows: found.slice(0, contentTake), bound: placeOf(found[contentTake - 1]) };
    return { rows: found, bound: last && placeOf(last) };
  };

  const readingInClear = repaired(() => Promise.all([
    stillAhead(before?.content) ?? readVisibleRows(contentTake, readDesignated(messagesSaying(prisma, scoped, needle), hitsAmong), served),
    stillAhead(before?.translations) ?? translatedLot(prisma, scoped, needle, lot).then(answersOf),
    !transcripts ? NOTHING : stillAhead(before?.transcripts) ?? transcribedLot<SearchHitAttachment, HitRow>(prisma, scoped, lot, {
      piece: TRANSCRIBED_PIECE,
      carrier: PROTECTION_COLUMNS,
      answers: (pieces, row) => answeringPiece(pieces, row, needle) !== null,
    }).then(answersOf),
  ])).then(([content, translations, transcripts]) => ({
    readings: { content, translations, transcripts },
    readBound: newestPlace([content.bound, translations.bound, transcripts.bound]),
    inClear: [...content.rows, ...translations.rows, ...transcripts.rows],
  }));
  const scanning = scanAtRest<HitRow>(prisma, {
    where: base,
    ahead: before === undefined && [...scope.modeByConversation.values()].some(isServerAtRestMode),
    downTo: readingInClear.then(({ readBound }) => readBound && new Date(readBound.createdAt)),
    also: discoverableBits({ blurred: transcripts }),
    keyring,
    answers: (row) => textAnswers(row as Pick<HitRow, 'content' | 'translations'>, needle),
    read: readByIds,
    wanted: contentTake,
    budget: Math.max(0, AT_REST_SCAN_LIMIT - opened),
    emptyBudget: AT_REST_EMPTY_SCAN_LIMIT - opened,
    answeredDownTo: async (reached) => answered || (await readingInClear).inClear.some((row) => isAtOrNewerThan(row, reached)),
    mayGoLong,
  });
  const [{ readings, readBound, inClear }, sealed] = await Promise.all([readingInClear, scanning]);
  const bound = newestPlace([readBound, sealed.stoppedAt]);
  const servable = [...new Map([...inClear, ...sealed.found].map((row) => [row.id, row] as const)).values()]
    .filter((row) => bound === null || isAtOrNewerThan(row, bound))
    .sort(byRecency);
  return { servable, bound, opened: opened + sealed.scanned, readings };
}

/** Une recherche ne débite qu'un long balayage, quel que soit le nombre de ses tours. */
const askedOnce = (ask: () => Promise<boolean>): (() => Promise<boolean>) => {
  const answers: Promise<boolean>[] = [];
  return () => answers[0] ?? (answers.push(ask()), answers[0]);
};

const messageIsBlurred = (row: HitRow): boolean => !contentExitLaw(row).exportable;

const answersFor = (row: HitRow, options: ScanOptions): boolean =>
  (typeof row.content === 'string' && row.content.trim() !== '' && textAnswers(row, options.needle))
  || (options.transcripts && answeringPiece(row.attachments, row, options.needle) !== null);

async function servableForReader(prisma: PrismaClient, scope: Scope, rows: readonly HitRow[], options: ScanOptions): Promise<HitRow[]> {
  const readable = rows
    .filter((row) => sharedTranslationServerReadsMessage({
      conversationEncryptionMode: scope.modeByConversation.get(row.conversationId) ?? null,
      messageIsEncrypted: row.isEncrypted,
      messageEncryptionMode: row.encryptionMode,
    }))
    .filter((row) => answersFor(row, options))
    .filter(appearsInSearch)
    .filter((row) => options.transcripts || !messageIsBlurred(row));
  const groups = [...new Set(readable.map((row) => row.conversationId))];
  const alive = await Promise.all(
    groups.map(async (conversationId) => {
      const page = await keepAliveForReader(prisma, readable.filter((row) => row.conversationId === conversationId) as never[], scope.participantByConversation.get(conversationId), new Date(), { lapsed: 'drop' });
      return (page.alive as unknown as HitRow[]).filter((row) => !page.inherited.has(row.id));
    })
  );
  const kept = new Set(alive.flat().map((row) => row.id));
  return readable.filter((row) => kept.has(row.id));
}

/**
 * Les tours d'une page. Les premiers lisent ce que coûte une recherche
 * ordinaire ; les suivants ne se paient que si RIEN n'a répondu, avec le droit
 * aux longs balayages : une page vide dit alors qu'il n'y a rien dans
 * {@link TRANSLATED_EMPTY_SCAN_LIMIT} messages traduits (autant de transcrits)
 * et {@link AT_REST_EMPTY_SCAN_LIMIT} chiffrés au repos, ou qu'il en reste.
 */
async function collectServable(
  prisma: PrismaClient,
  scope: Scope,
  options: ScanOptions,
  round = 1,
  gathered: readonly HitRow[] = []
): Promise<{ servable: readonly HitRow[]; bound: CursorData | null }> {
  const { servable: found, bound, opened, readings } = await scanCandidates(prisma, scope, options);
  const servable = [...gathered, ...found];
  if (servable.length > options.limit || bound === null) return { servable, bound };
  const goesOn = round < ORDINARY_LOTS.length && opened < AT_REST_SCAN_LIMIT
    || (servable.length === 0 && round < LOTS.length && opened < AT_REST_EMPTY_SCAN_LIMIT && (await options.mayGoLong?.() ?? true));
  return goesOn
    ? collectServable(prisma, scope, { ...options, cursor: bound, lot: LOTS[round], opened, answered: servable.length > 0, before: readings }, round + 1, servable)
    : { servable, bound };
}

type ConversationCard = MessageSearchHit['conversation'];

const CARD_MEMBER_SELECT = {
  userId: true,
  displayName: true,
  avatar: true,
  user: { select: { id: true, username: true, displayName: true, firstName: true, lastName: true, avatar: true } },
} as const;

type CardColumns = { readonly type: string; readonly title: string | null; readonly avatar: string | null };

const isTitled = ({ title }: Pick<CardColumns, 'title'>): boolean => Boolean(title && title.trim() !== '');

/** Les membres ne servent qu'à nommer une conversation sans titre et à illustrer un tête-à-tête. */
const cardNeedsMembers = (conversation: CardColumns): boolean =>
  !isTitled(conversation) || (conversation.type === 'direct' && !conversation.avatar);

/** Une lecture par conversation : un `take` imbriqué lirait tous les membres de toutes, puis couperait en mémoire. */
const cardMembers = (prisma: PrismaClient, userId: string, conversationId: string) =>
  prisma.participant.findMany({
    where: { conversationId, isActive: true, userId: { not: userId } },
    select: CARD_MEMBER_SELECT,
    take: TITLE_MEMBER_SAMPLE,
  });

async function conversationCards(prisma: PrismaClient, userId: string, ids: readonly string[]): Promise<Map<string, ConversationCard>> {
  if (ids.length === 0) return new Map();
  const conversations = await prisma.conversation.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, identifier: true, type: true, title: true, avatar: true },
  });
  return new Map(await Promise.all(conversations.map(async (conversation): Promise<readonly [string, ConversationCard]> => {
    const others = cardNeedsMembers(conversation) ? await cardMembers(prisma, userId, conversation.id) : [];
    const title = conversation.title && isTitled(conversation)
      ? conversation.title
      : generateDefaultConversationTitle(
          others.map((m) => ({ id: m.userId ?? '', displayName: m.user?.displayName ?? m.displayName, username: m.user?.username, firstName: m.user?.firstName, lastName: m.user?.lastName })),
          userId
        );
    const directAvatar = conversation.type === 'direct' ? (others[0]?.user?.avatar ?? others[0]?.avatar ?? null) : null;
    return [conversation.id, { id: conversation.id, identifier: conversation.identifier ?? null, type: conversation.type, title, avatar: conversation.avatar ?? directAvatar }];
  })));
}

function toHit(row: HitRow, card: ConversationCard, prism: ContentPrism, options: ScanOptions): MessageSearchHit {
  const piece = options.transcripts && !textAnswers(row, options.needle) ? answeringPiece(row.attachments, row, options.needle) : null;
  const transcript = piece ? servedTranscript(piece, row, options.needle, prism) : null;
  const original = row.content ?? '';
  const served = electForRecipient(
    {
      translations: buildLastMessagePreviewTranslations({ translations: row.translations, originalLanguage: row.originalLanguage, viewerLanguages: prism.ordered }) ?? {},
      originalLanguage: row.originalLanguage,
    },
    prism,
    'message',
  );
  const sender = row.sender;
  return {
    id: row.id,
    conversationId: row.conversationId,
    createdAt: row.createdAt.toISOString(),
    messageType: row.messageType ?? 'text',
    content: served?.text ?? original,
    servedLanguage: served?.language ?? null,
    originalContent: original,
    originalLanguage: row.originalLanguage ?? null,
    sender: sender
      ? {
          id: sender.id,
          userId: sender.userId ?? null,
          displayName: resolveParticipantDisplayName(sender) ?? sender.user?.username ?? '',
          username: sender.user?.username ?? null,
          avatar: resolveParticipantAvatar(sender) ?? null,
        }
      : null,
    conversation: card,
    isBlurred: messageIsBlurred(row),
    match: transcript ? 'transcript' : 'content',
    transcript,
  };
}

export async function searchMessagesForReader(prisma: PrismaClient, params: GlobalMessageSearchParams): Promise<GlobalMessageSearchPage> {
  const { userId, languages, query, limit, protectionCaps = false, mayGoLong } = params;
  const needle = query.trim().toLowerCase();
  const scope = await readerScope(prisma, userId);
  if (!scope) return EMPTY_PAGE(limit);

  const cursor = params.cursor ? decodeCursor(params.cursor) : null;
  const options: ScanOptions = {
    needle, limit, cursor, transcripts: protectionCaps, keyring: searchKeyring(prisma), lot: LOTS[0], opened: 0, answered: false,
    mayGoLong: mayGoLong && askedOnce(mayGoLong),
  };
  const { servable, bound } = await collectServable(prisma, scope, options);
  const pageFull = servable.length > limit;
  const rows = servable.slice(0, limit);
  const last = rows[rows.length - 1];
  const nextCursor = pageFull && last
    ? encodeCursor(last.createdAt, last.id)
    : bound
      ? encodeCursor(bound.createdAt, bound.id)
      : null;

  const cards = await conversationCards(prisma, userId, [...new Set(rows.map((row) => row.conversationId))]);
  const prismOf = await contentPrismsFor(prisma, { userId, languages }, [...cards.keys()]);
  const data = rows.flatMap((row) => {
    const card = cards.get(row.conversationId);
    return card ? [toHit(row, card, prismOf(row.conversationId), options)] : [];
  });
  return { data, pagination: { limit, hasMore: nextCursor !== null, nextCursor } };
}
