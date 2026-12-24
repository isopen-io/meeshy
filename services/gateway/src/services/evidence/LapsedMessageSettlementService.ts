import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { lapsedCopyDestroyAfter } from '@meeshy/shared/utils/lapsed-message-retention';
import { guardedInterval } from '../../utils/guarded-timer';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { AttachmentService } from '../attachments/AttachmentService';
import { purgeTranslationCacheFor } from '../message-translation/translationCacheRegistry';
import { DESTROYED_CONTENT } from '../messaging/anonymizeDeletedAccountMessages';
import { gatewayKeyring } from '../messaging/atRestTranslationSource';
import { eraseOrphanedTrackingLinks } from '../messaging/messageRemovalEffects';
import {
  attachmentsGone,
  forgetDerivedContent,
  type ViewOncePurgeAttachmentRemover,
} from '../messaging/purgeViewOnceContent';
import { uploadRootFromEnv } from '../messaging/sealMessageAttachments';
import type { AtRestKeyring } from '../messaging/serverAtRest';
import { eraseSharedTranslations } from '../messaging/sharedTranslationErasure';
import { OPEN_REPORT_STATUSES } from '../reports/priorityQueue';
import { evidencePolicy, type EvidencePolicy } from './evidencePolicy';
import { SNAPSHOT_SELECT, snapshotOf } from './messageSnapshot';
import { destroyDueCopies, destroyLapsedCopiesOf, sealCopy, tidyVault, type Vault } from './messageVault';
import { followReports } from './reportCopyDeadlines';
import { unsettledMessageIds } from './unsettledMessages';

const log = enhancedLogger.child({ module: 'LapsedMessageSettlementService' });

/**
 * #26336 — UN MESSAGE ÉCHU QUITTE LA BASE.
 *
 * `MessageLifetimeSweepService` annonce la fin et laisse le contenu ; ce passage
 * l'en retire : texte, traductions, métadonnées, fichiers. La ligne vide reste,
 * comme pour toute suppression : c'est la pierre tombale que `/sync` sert.
 *
 * Selon `LAPSED_MESSAGES_KEPT`, une copie scellée est rangée au coffre AVANT, ou
 * rien ne reste. Un signalement encore ouvert sur ce message suspend tout, dans
 * les deux réglages : la preuve ne se détruit pas pendant qu'on la juge.
 *
 * L'ordre porte la garantie : la copie, puis ce que le message a écrit ailleurs
 * que dans sa ligne (son sondage, les adresses de ses liens suivis), puis ses
 * fichiers, puis la ligne. Un échec avant les fichiers ne vide pas la ligne ; un
 * fichier qui résiste laisse partir le texte et la ligne sans sa marque. Dans
 * les deux cas, la passe suivante reprend.
 *
 * La même passe tient la fin du coffre : les copies à leur date, et celles d'un
 * signalement au pas de son signalement.
 */

const SETTLEMENT_SELECT = {
  ...SNAPSHOT_SELECT,
  deletedAt: true,
  lifetimeAnnouncedAt: true,
  lifetimeSettledAt: true,
} as const satisfies Prisma.MessageSelect;

type LapsedRow = Prisma.MessageGetPayload<{ select: typeof SETTLEMENT_SELECT }>;

const ENDED_BY_ITS_OWNER = ['GRACE_PERIOD_EXPIRED', 'COMPLETED'] as const;

export const LAPSED_SETTLEMENT_INTERVAL_MS = 5 * 60 * 1000;

export type SettlementOptions = {
  readonly batchSize?: number;
  readonly now?: () => Date;
  /** Relu à chaque passe : le réglage se change sans toucher au code. */
  readonly policy?: () => EvidencePolicy;
  readonly keyring?: AtRestKeyring;
  readonly uploadRoot?: string;
  readonly maxFileBytes?: number;
  readonly attachmentRemover?: ViewOncePurgeAttachmentRemover;
};

export type Settlement = { readonly settled: number; readonly waiting: number; readonly destroyed: number };
const NOTHING: Settlement = { settled: 0, waiting: 0, destroyed: 0 };

type Outcome = 'settled' | 'waiting' | 'elsewhere';

export class LapsedMessageSettlementService {
  private interval: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private readonly batchSize: number;
  private readonly now: () => Date;
  private readonly policy: () => EvidencePolicy;
  private readonly keyring: AtRestKeyring;
  private readonly maxFileBytes: number | undefined;
  private readonly attachmentRemover: ViewOncePurgeAttachmentRemover;
  private readonly vault: Vault;

  constructor(private readonly prisma: PrismaClient, options: SettlementOptions = {}) {
    this.batchSize = options.batchSize ?? 200;
    this.now = options.now ?? (() => new Date());
    this.policy = options.policy ?? (() => evidencePolicy());
    this.keyring = options.keyring ?? gatewayKeyring(prisma);
    this.maxFileBytes = options.maxFileBytes;
    this.attachmentRemover = options.attachmentRemover ?? new AttachmentService(prisma);
    this.vault = { prisma, uploadRoot: options.uploadRoot ?? uploadRootFromEnv() };
  }

  start(intervalMs: number = LAPSED_SETTLEMENT_INTERVAL_MS): void {
    const run = (): void => {
      void this.settle().catch((err) => log.warn('settlement pass failed', { err }));
    };
    run();
    this.interval = guardedInterval({ name: 'lapsed-message-settlement', everyMs: intervalMs, logger: log, run });
    this.interval.unref?.();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  /** Une passe entière. Celle d'avant court encore : rien, elle finira. */
  async settle(): Promise<Settlement> {
    if (this.running) return NOTHING;
    this.running = true;
    try {
      const now = this.now();
      const { settled, waiting } = await this.settleAll(now);
      const followed = await followReports(this.vault, this.prisma, now);
      const due = await destroyDueCopies(this.vault, now);
      await tidyVault(this.vault, now);
      const pass = { settled, waiting, destroyed: followed + due.destroyed };
      if (pass.settled + pass.waiting + pass.destroyed > 0) log.info('lapsed messages settled', pass);
      return pass;
    } finally {
      this.running = false;
    }
  }

  private async settleAll(now: Date): Promise<Pick<Settlement, 'settled' | 'waiting'>> {
    const count = { settled: 0, waiting: 0, elsewhere: 0 };
    let after: string | null = null;
    for (;;) {
      const ids = await unsettledMessageIds(this.prisma, { after, take: this.batchSize });
      for (const id of ids) count[await this.settleOne(id, now)] += 1;
      if (ids.length < this.batchSize) return { settled: count.settled, waiting: count.waiting };
      after = ids[ids.length - 1];
    }
  }

  private async settleOne(id: string, now: Date): Promise<Outcome> {
    try {
      const row = await this.prisma.message.findUnique({ where: { id }, select: SETTLEMENT_SELECT });
      if (!row || !row.lifetimeAnnouncedAt || !row.deletedAt || row.lifetimeSettledAt) return 'elsewhere';
      if (await this.openlyReported(id)) return 'waiting';
      if (this.policy().keepsLapsed) {
        await this.keep(row, now);
        // Relu APRÈS la copie, qui peut durer : un signalement arrivé entre-temps retient le message.
        if (await this.openlyReported(id)) return 'waiting';
      }
      return await this.empty(row, now);
    } catch (error) {
      log.error('lapsed message not settled', error, { messageId: id });
      return 'waiting';
    }
  }

  private async openlyReported(messageId: string): Promise<boolean> {
    const open = { reportedType: 'message', reportedEntityId: messageId, status: { in: [...OPEN_REPORT_STATUSES] } };
    return (await this.prisma.report.count({ where: open })) > 0;
  }

  /** Lève quand le message mérite une copie et qu'elle ne peut pas être faite : il reste alors entier. */
  private async keep(row: LapsedRow, now: Date): Promise<void> {
    const destroyAfter = lapsedCopyDestroyAfter(row.lifetimeAnnouncedAt);
    const endedByItsLifetime = row.deletedAt.getTime() === row.lifetimeAnnouncedAt.getTime();
    if (!endedByItsLifetime || destroyAfter <= now) return;

    const sender = await this.prisma.participant.findUnique({ where: { id: row.senderId }, select: { userId: true, displayName: true } });
    const senderUserId = sender?.userId ?? null;
    if (await this.accountEnded(senderUserId)) return;
    const { keyring, maxFileBytes, prisma, vault } = this;
    const snapshot = await snapshotOf(row, { prisma, keyring, uploadRoot: vault.uploadRoot, maxFileBytes });
    if (snapshot === null) return;
    await sealCopy(vault, {
      messageId: row.id,
      conversationId: row.conversationId,
      senderParticipantId: row.senderId,
      senderUserId,
      sentAt: row.createdAt,
      origin: 'lifetime',
      reportId: null,
      proven: true,
      destroyAfter,
      body: { ...snapshot.body, senderName: sender?.displayName ?? null },
      files: snapshot.files,
    });
    // Relu APRÈS la copie : la purge du compte a pu passer pendant qu'elle se faisait.
    if (senderUserId !== null && (await this.accountEnded(senderUserId))) await destroyLapsedCopiesOf(vault, senderUserId, now);
  }

  /** La personne a mis fin à son compte. Une suppression de MODÉRATION se défait et garde les messages : elle n'emporte aucune preuve. */
  private async accountEnded(userId: string | null): Promise<boolean> {
    if (userId === null) return false;
    const ended = { userId, status: { in: [...ENDED_BY_ITS_OWNER] }, user: { isActive: false } };
    return (await this.prisma.accountDeletionRequest.count({ where: ended })) > 0;
  }

  private async empty(row: LapsedRow, now: Date): Promise<Outcome> {
    const { prisma } = this;
    if (row.messageType === 'poll') await prisma.poll.deleteMany({ where: { messageId: row.id } });
    await eraseOrphanedTrackingLinks(prisma, row);
    await Promise.allSettled(row.attachments.map(({ id }) => this.attachmentRemover.deleteAttachment(id, { requireBytesGone: true })));

    const filesGone = row.attachments.length === 0 || (await attachmentsGone(prisma, row.id));
    if (!filesGone) await forgetDerivedContent(prisma, row.id, (messageId, err) => log.warn('attachment still describes its content', { messageId, err }));
    // Avant la marque : elle seule fait revenir la passe sur ce message.
    await eraseSharedTranslations(prisma, { messageIds: [row.id] });
    await prisma.message.update({
      where: { id: row.id },
      data: { ...DESTROYED_CONTENT, validatedMentions: [], ...(filesGone ? { lifetimeSettledAt: now } : {}) },
    });
    purgeTranslationCacheFor([row.id]);
    return filesGone ? 'settled' : 'waiting';
  }
}
