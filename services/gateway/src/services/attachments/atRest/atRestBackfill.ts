/**
 * #13100 — le RATTRAPAGE : les pièces jointes des conversations `server` /
 * `hybrid` déposées avant le scellement au repos sont encore en clair sur le
 * disque. Ce balayage les scelle par le MÊME site que l'envoi
 * (`sealAttachmentFiles`) ; il est donc idempotent — une pièce déjà scellée
 * est comptée, jamais rescellée — et se rejoue après une interruption.
 *
 * À blanc, il ne fait que LIRE (`planAttachmentSealing`) et compte : pièces,
 * fichiers à sceller, pièces déjà scellées, pièces écartées et pourquoi. Il ne
 * journalise ni nom, ni chemin, ni contenu : des identifiants et des nombres.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sealsAtRest } from '../../messaging/atRestWrite';
import { isServerAtRestMode } from '../../messaging/serverAtRest';
import { objectIdAtOrAfter } from '../../storage/objects/mediaMirrorCli';
import { planAttachmentSealing, sealAttachmentFiles, type SealAttachmentDeps } from './sealAttachmentFiles';

export type AtRestBackfillDeps = SealAttachmentDeps & {
  readonly prisma: Pick<PrismaClient, 'messageAttachment' | 'message' | 'conversation'>;
};

export type AtRestBackfillReport = {
  readonly conversations: number;
  readonly pieces: number;
  readonly toSeal: number;
  readonly filesToSeal: number;
  readonly sealed: number;
  readonly alreadySealed: number;
  readonly skipped: Readonly<Record<string, number>>;
  readonly failed: number;
};

const MESSAGE_BATCH = 500;
const PIECE_PAGE = 500;
/** Un message et son identifiant naissent ensemble, à l'horloge près : la date du message tranche ensuite. */
const CLOCK_MARGIN_MS = 60 * 60 * 1000;

type RegimeRow = { readonly id: string; readonly encryptionMode?: string | null; readonly encryptionEnabledAt?: Date | null };

async function atRestConversations(prisma: AtRestBackfillDeps['prisma']): Promise<readonly string[]> {
  const rows: readonly RegimeRow[] = await prisma.conversation.findMany({
    where: { encryptionMode: { in: ['server', 'hybrid', 'SERVER', 'HYBRID', 'Server', 'Hybrid'] } },
    select: { id: true, encryptionMode: true, encryptionEnabledAt: true },
  });
  return rows.filter((row) => isServerAtRestMode(row.encryptionMode) && sealsAtRest(row)).map((row) => row.id);
}

type Piece = { readonly id: string; readonly conversationId: string };
type PieceBatch = { readonly conversations: number; readonly pieces: readonly Piece[] };

async function piecesOf(prisma: AtRestBackfillDeps['prisma'], conversationId: string): Promise<readonly Piece[]> {
  const messages = await prisma.message.findMany({ where: { conversationId }, select: { id: true } });
  const batches = Array.from({ length: Math.ceil(messages.length / MESSAGE_BATCH) }, (_, index) =>
    messages.slice(index * MESSAGE_BATCH, (index + 1) * MESSAGE_BATCH).map((message) => message.id)
  );
  const pieces = await Promise.all(
    batches.map((ids) => prisma.messageAttachment.findMany({ where: { messageId: { in: ids } }, select: { id: true } }))
  );
  return pieces.flat().map(({ id }) => ({ id, conversationId }));
}

/** Le rattrapage complet : conversation par conversation. */
async function* everyPiece(prisma: AtRestBackfillDeps['prisma']): AsyncGenerator<PieceBatch> {
  const conversations = await atRestConversations(prisma);
  yield { conversations: conversations.length, pieces: [] };
  for (const conversationId of conversations) yield { conversations: 0, pieces: await piecesOf(prisma, conversationId) };
}

/** Les pièces d'une page dont le message date d'après `since`, dans une conversation chiffrée au repos. */
async function sealablePieces(prisma: AtRestBackfillDeps['prisma'], page: readonly { readonly id: string; readonly messageId: string | null }[], since: Date): Promise<readonly Piece[]> {
  const messageIds = [...new Set(page.flatMap(({ messageId }) => (messageId ? [messageId] : [])))];
  if (messageIds.length === 0) return [];
  const messages = await prisma.message.findMany({ where: { id: { in: messageIds }, createdAt: { gte: since } }, select: { id: true, conversationId: true } });
  if (messages.length === 0) return [];
  const regimes: readonly RegimeRow[] = await prisma.conversation.findMany({
    where: { id: { in: [...new Set(messages.map(({ conversationId }) => conversationId))] } },
    select: { id: true, encryptionMode: true, encryptionEnabledAt: true },
  });
  const sealing = new Set(regimes.filter(sealsAtRest).map(({ id }) => id));
  const conversationOf = new Map(messages.map(({ id, conversationId }) => [id, conversationId]));
  return page.flatMap(({ id, messageId }) => {
    const conversationId = messageId ? conversationOf.get(messageId) : undefined;
    return conversationId !== undefined && sealing.has(conversationId) ? [{ id, conversationId }] : [];
  });
}

/**
 * Le balayage : part des pièces dont le MESSAGE est récent, sans lire une seule
 * conversation quand il n'y en a pas. `messageId` est indexé et porte la date du
 * message, quel que soit le jour où la pièce a été déposée.
 */
async function* recentPieces(prisma: AtRestBackfillDeps['prisma'], since: Date): AsyncGenerator<PieceBatch> {
  const seen = new Set<string>();
  let from = { messageId: objectIdAtOrAfter(new Date(since.getTime() - CLOCK_MARGIN_MS)), read: [] as readonly string[] };
  for (;;) {
    const page = await prisma.messageAttachment.findMany({
      where: { messageId: { gte: from.messageId }, id: { notIn: [...from.read] } },
      orderBy: { messageId: 'asc' },
      take: PIECE_PAGE,
      select: { id: true, messageId: true },
    });
    const pieces = await sealablePieces(prisma, page, since);
    const conversations = [...new Set(pieces.map(({ conversationId }) => conversationId))].filter((id) => !seen.has(id));
    conversations.forEach((id) => seen.add(id));
    yield { conversations: conversations.length, pieces };
    const last = page.at(-1)?.messageId;
    if (page.length < PIECE_PAGE || !last) return;
    const read = page.filter(({ messageId }) => messageId === last).map(({ id }) => id);
    from = { messageId: last, read: last === from.messageId ? [...from.read, ...read] : read };
  }
}

export async function backfillAtRestAttachments(
  deps: AtRestBackfillDeps,
  options: { readonly dryRun: boolean; readonly log: (line: string) => void; readonly since?: Date }
): Promise<AtRestBackfillReport> {
  const report = { conversations: 0, pieces: 0, toSeal: 0, filesToSeal: 0, sealed: 0, alreadySealed: 0, failed: 0 };
  const skipped: Record<string, number> = {};
  for await (const batch of options.since ? recentPieces(deps.prisma, options.since) : everyPiece(deps.prisma)) {
    report.conversations += batch.conversations;
    for (const { id: attachmentId, conversationId } of batch.pieces) {
      report.pieces += 1;
      const plan = await planAttachmentSealing(deps, attachmentId);
      if (plan.kind === 'skip') {
        if (plan.outcome.status === 'already-sealed') report.alreadySealed += 1;
        if (plan.outcome.status === 'skipped') skipped[plan.outcome.reason] = (skipped[plan.outcome.reason] ?? 0) + 1;
        continue;
      }
      report.toSeal += 1;
      report.filesToSeal += plan.toSeal.length;
      if (options.dryRun) continue;
      try {
        const outcome = await sealAttachmentFiles(deps, { attachmentId, conversationId });
        if (outcome.status === 'sealed') report.sealed += 1;
        if (outcome.status === 'skipped') skipped[outcome.reason] = (skipped[outcome.reason] ?? 0) + 1;
      } catch (error) {
        report.failed += 1;
        options.log(`  échec : pièce ${attachmentId} (${error instanceof Error ? error.name : 'inconnu'})`);
      }
    }
  }
  const final = { ...report, skipped };
  options.log(`  conversations server/hybrid activées : ${final.conversations}`);
  options.log(`  pièces jointes : ${final.pieces} — déjà scellées : ${final.alreadySealed}, à sceller : ${final.toSeal} (${final.filesToSeal} fichiers)`);
  options.log(`  écartées : ${JSON.stringify(final.skipped)}`);
  if (!options.dryRun) options.log(`  scellées : ${final.sealed}, échecs : ${final.failed}`);
  return final;
}
