import type { Prisma, PrismaClient, Report } from '@meeshy/shared/prisma/client';
import type { ReportAttachedPeriod, ReportAttachmentRequest } from '@meeshy/shared/types/report';
import { REPORT_ATTACHMENT_BOUNDS } from '@meeshy/shared/utils/lapsed-message-retention';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import type { HistoryReader } from '../historyFloor';
import { promisesDestruction } from '../MessageLifetimeSweepService';
import { messageRowSealedFromServer } from '../messaging/e2eePlaintextAdmission';
import { CONVERSATION_OBSOLESCENCE_SELECT, wasSilenced, type ConversationObsolescence } from '../messaging/messageSilence';
import { datesWithin, readingWindowOf, writtenWithin, type ReadingWindow } from '../messaging/readingWindow';
import type { AtRestKeyring } from '../messaging/serverAtRest';
import { SNAPSHOT_SELECT, snapshotOf } from './messageSnapshot';
import { contentsOf, lapsedCopyOf, lapsedMessagesOf, messagesOfReport, sealCopy, type CopyToSeal, type FileToKeep, type Vault, type WrittenMessage } from './messageVault';
import type { EvidenceBudget } from './reportEvidenceBudget';

/**
 * LES MESSAGES JOINTS À UN SIGNALEMENT (#26336, #19351).
 *
 * Qui signale choisit ce qu'il remet : des messages un par un, une période d'une
 * conversation, ou le texte qu'il recopie d'un message de bout en bout, que
 * Meeshy ne lit pas. Le message signalé, lui, est toujours gardé : son auteur
 * peut le supprimer avant qu'on l'examine.
 *
 * Un message se joint aux trois conditions du signalement lui-même : la personne
 * l'a LU (#26373), il vient d'elle ou de qui elle met en cause, et personne ne
 * l'a retiré. Échu, il se joint encore, depuis sa ligne ou depuis sa copie : c'est
 * la raison d'être de cette copie.
 *
 * Ce qui ne remplit pas ces conditions est laissé de côté SANS LE DIRE, et rien
 * n'annule le signalement : le nommer ferait de la porte un oracle, et un
 * harcèlement signalé ne se perd pas pour une pièce jointe. L'accusé rend le
 * nombre de messages que le signalement tient.
 */

const log = enhancedLogger.child({ module: 'reportEvidence' });

export const EVIDENCE_LIMITS = { copiesPerReport: 300, fileBytesPerRequest: 100 * 1024 * 1024 } as const;

export type EvidenceDesk = {
  readonly prisma: PrismaClient;
  readonly keyring: AtRestKeyring;
  readonly uploadRoot: string;
  readonly budget: EvidenceBudget;
  readonly fileBytesPerRequest?: number;
  readonly now?: Date;
};

export type EvidenceOrder = {
  readonly report: Pick<Report, 'id' | 'reportedType' | 'reportedEntityId'>;
  readonly reader: HistoryReader;
  readonly attachments: ReportAttachmentRequest;
};

const CANDIDATE_SELECT = {
  ...SNAPSHOT_SELECT,
  deletedAt: true,
  lifetimeAnnouncedAt: true,
} as const satisfies Prisma.MessageSelect;

type Candidate = Prisma.MessageGetPayload<{ select: typeof CANDIDATE_SELECT }>;
type Author = { readonly userId: string | null; readonly displayName: string | null };

/** Ce que vise le signalement. Une publication, un son, une communauté : aucun message ne s'y joint. */
type Aim =
  | { readonly kind: 'account'; readonly userId: string }
  | { readonly kind: 'seat'; readonly conversationId: string; readonly participantId: string }
  | { readonly kind: 'conversation'; readonly conversationId: string };

/** Ce qui se joint d'une conversation. `senders` nul : ce que chacun y a écrit. */
type Scope = ReadingWindow & { readonly senders: readonly string[] | null; readonly obsolescence: ConversationObsolescence | null };
type ScopeOf = (conversationId: string) => Promise<Scope | null>;

async function aimOf(prisma: PrismaClient, { reportedType, reportedEntityId }: EvidenceOrder['report']): Promise<Aim | null> {
  if (reportedType === 'user') return { kind: 'account', userId: reportedEntityId };
  if (reportedType === 'conversation') return { kind: 'conversation', conversationId: reportedEntityId };
  if (reportedType !== 'message') return null;
  const message = await prisma.message.findUnique({ where: { id: reportedEntityId }, select: { conversationId: true, senderId: true } });
  return message && { kind: 'seat', conversationId: message.conversationId, participantId: message.senderId };
}

/** Les places de la personne mise en cause ; vide : elle n'a jamais été dans cette conversation. */
async function accusedSeats(prisma: PrismaClient, aim: Exclude<Aim, { kind: 'conversation' }>, conversationId: string): Promise<readonly string[]> {
  if (aim.kind === 'seat') return [aim.participantId];
  const seats = await prisma.participant.findMany({ where: { conversationId, userId: aim.userId }, select: { id: true }, take: 10 });
  return seats.map(({ id }) => id);
}

const scopesOf = (prisma: PrismaClient, reader: HistoryReader, aim: Aim, now: Date): ScopeOf => {
  const read = async (conversationId: string): Promise<Scope | null> => {
    if (aim.kind !== 'account' && aim.conversationId !== conversationId) return null;
    const window = await readingWindowOf(prisma, reader, conversationId, now);
    if (!window) return null;
    const accused = aim.kind === 'conversation' ? null : await accusedSeats(prisma, aim, conversationId);
    if (accused?.length === 0) return null;
    const obsolescence = await prisma.conversation.findUnique({ where: { id: conversationId }, select: CONVERSATION_OBSOLESCENCE_SELECT });
    return { ...window, senders: accused && [...accused, window.participantId], obsolescence };
  };
  const known = new Map<string, Promise<Scope | null>>();
  return (conversationId) => {
    const scope = known.get(conversationId) ?? read(conversationId);
    known.set(conversationId, scope);
    return scope;
  };
};

const mayBeAttached = (row: Candidate, scope: Scope): boolean =>
  writtenWithin(scope, row.createdAt)
  && (scope.senders === null || scope.senders.includes(row.senderId))
  && (row.deletedAt === null || wasSilenced(row, row.deletedAt, scope.obsolescence));

/** Les messages d'une période dont il reste quelque chose, les plus récents d'abord. */
async function messagesOfPeriod(prisma: PrismaClient, vault: Vault, scope: Scope, { conversationId, seconds }: ReportAttachedPeriod, now: Date): Promise<readonly string[]> {
  const take = REPORT_ATTACHMENT_BOUNDS.periodMessages;
  const { senders, obsolescence } = scope;
  const createdAt = datesWithin(scope, new Date(now.getTime() - seconds * 1000));
  const inLine = (state: Prisma.MessageWhereInput): Promise<readonly WrittenMessage[]> => prisma.message.findMany({
    where: { conversationId, createdAt, ...(senders === null ? {} : { senderId: { in: [...senders] } }), messageSource: { not: 'system' }, ...state },
    select: { id: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take,
  });
  const found = await Promise.all([
    inLine({ deletedAt: null }),
    inLine({ lifetimeAnnouncedAt: { isSet: true, not: null }, ...unsetOrNull('lifetimeSettledAt') }),
    obsolescence?.purgeAfter && obsolescence.deletedAt ? inLine({ deletedAt: obsolescence.deletedAt }) : [],
    lapsedMessagesOf(vault, { conversationId, sentAt: createdAt, senders, take }),
  ]);
  return [...new Map(found.flat().map(({ id, createdAt: written }) => [id, written.getTime()]))]
    .sort(([, one], [, other]) => other - one)
    .slice(0, take)
    .map(([id]) => id);
}

type Evidence = Pick<CopyToSeal, 'body' | 'files' | 'proven'>;

/** Ce que ce message laisse au signalement ; `null` : rien. Lève quand il ne se lit pas à cet instant. */
async function evidenceOf(desk: EvidenceDesk, vault: Vault, row: Candidate, declared: string | undefined, author: Author | undefined): Promise<Evidence | null> {
  const lapsed = row.lifetimeAnnouncedAt ? await lapsedCopyOf(vault, row.id) : null;
  if (lapsed) return contentsOf(vault, lapsed);
  const senderName = author?.displayName ?? null;
  if (messageRowSealedFromServer(row)) {
    if (declared === undefined || promisesDestruction(row)) return null;
    const { originalLanguage: language, messageType, messageSource } = row;
    return { body: { content: declared, language, messageType, messageSource, senderName, place: null, sticker: null, poll: null }, files: [], proven: false };
  }
  const snapshot = await snapshotOf(row, desk);
  return snapshot && { body: { ...snapshot.body, senderName }, files: snapshot.files, proven: true };
}

/** La part de cet envoi, puis celle de la journée. Un fichier de trop est décrit, il n'est pas gardé. */
function fileGate({ budget, fileBytesPerRequest = EVIDENCE_LIMITS.fileBytesPerRequest }: EvidenceDesk): (file: FileToKeep) => Promise<FileToKeep> {
  let room = fileBytesPerRequest;
  return async (file) => {
    if (file.bytes === null) return file;
    const { size } = file.bytes;
    if (size > room || !(await budget.file(size))) return { ...file, bytes: null };
    room -= size;
    return file;
  };
}

const authorsOf = async (prisma: PrismaClient, rows: readonly Candidate[]): Promise<ReadonlyMap<string, Author>> => {
  const ids = [...new Set(rows.map(({ senderId }) => senderId))];
  const authors = await prisma.participant.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true, displayName: true }, take: ids.length });
  return new Map(authors.map(({ id, ...author }) => [id, author]));
};

/** Dans l'ordre où ils se gardent : le message visé, les choisis, les recopiés, la période. */
async function wantedMessages(desk: EvidenceDesk, vault: Vault, scopeOf: ScopeOf, { report, attachments }: EvidenceOrder, now: Date): Promise<readonly string[]> {
  const { attachedMessageIds = [], declaredMessages = [], attachedPeriod: period } = attachments;
  const scope = period ? await scopeOf(period.conversationId) : null;
  return [...new Set([
    ...(report.reportedType === 'message' ? [report.reportedEntityId] : []),
    ...attachedMessageIds,
    ...declaredMessages.map(({ messageId }) => messageId),
    ...(period && scope ? await messagesOfPeriod(desk.prisma, vault, scope, period, now) : []),
  ])];
}

type Outcome = 'kept' | 'nothing' | 'spent';
type Keeper = (row: Candidate) => Promise<Outcome>;

function keeperFor(desk: EvidenceDesk, vault: Vault, { report, attachments }: EvidenceOrder, authors: ReadonlyMap<string, Author>): Keeper {
  const declared = new Map((attachments.declaredMessages ?? []).map(({ messageId, text }) => [messageId, text]));
  const withinShare = fileGate(desk);
  return async (row) => {
    const author = authors.get(row.senderId);
    const evidence = await evidenceOf(desk, vault, row, declared.get(row.id), author);
    if (!evidence) return 'nothing';
    if (!(await desk.budget.copy())) return 'spent';
    const files: FileToKeep[] = [];
    for (const file of evidence.files) files.push(await withinShare(file));
    await sealCopy(vault, {
      ...evidence, files,
      messageId: row.id, conversationId: row.conversationId, sentAt: row.createdAt,
      senderParticipantId: row.senderId, senderUserId: author?.userId ?? null,
      origin: 'report', reportId: report.id, destroyAfter: null,
    });
    return 'kept';
  };
}

/** Un message échu peut quitter sa ligne pendant qu'on le recopie : sa copie est alors faite, et la seconde lecture la trouve. */
async function attempt(keep: Keeper, row: Candidate, reportId: string): Promise<Outcome> {
  for (const isLast of row.lifetimeAnnouncedAt ? [false, true] : [true]) {
    try {
      return await keep(row);
    } catch (error) {
      if (isLast) log.warn('message not attached to its report', { reportId, messageId: row.id, error });
    }
  }
  return 'nothing';
}

/** Combien de messages le signalement tient de cette demande, celui qu'il vise compris. */
export async function attachToReport(desk: EvidenceDesk, order: EvidenceOrder): Promise<number> {
  const { prisma, uploadRoot, now = new Date() } = desk;
  const { report, reader } = order;
  const aim = await aimOf(prisma, report);
  if (!aim) return 0;

  const vault: Vault = { prisma, uploadRoot };
  const scopeOf = scopesOf(prisma, reader, aim, now);
  const wanted = await wantedMessages(desk, vault, scopeOf, order, now);
  if (wanted.length === 0) return 0;

  const rows = await prisma.message.findMany({ where: { id: { in: [...wanted] } }, select: CANDIDATE_SELECT, take: wanted.length });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const keep = keeperFor(desk, vault, order, await authorsOf(prisma, rows));
  const held = new Set(await messagesOfReport(vault, report.id));

  for (const id of wanted) {
    const row = byId.get(id);
    if (!row || held.has(id)) continue;
    if (held.size >= EVIDENCE_LIMITS.copiesPerReport) break;
    const scope = await scopeOf(row.conversationId);
    if (!scope || !mayBeAttached(row, scope)) continue;
    const outcome = await attempt(keep, row, report.id);
    if (outcome === 'spent') break;
    if (outcome === 'kept') held.add(id);
  }
  return wanted.filter((id) => held.has(id)).length;
}
