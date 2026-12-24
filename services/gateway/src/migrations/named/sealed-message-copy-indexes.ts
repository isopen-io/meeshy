import { LIFETIME_TO_SETTLE } from '../../services/evidence/unsettledMessages';
import { layDeclaredIndexes, layPartialIndex, plain, unique, type DeclaredIndex } from './declared-indexes';
import type { NamedMigration } from './types';

/**
 * #26336 — les index de la copie scellée des messages échus et des demandes de
 * lecture, plus celui qui trouve les messages échus dont le contenu est encore
 * en place. À poser AVANT de livrer la passerelle qui règle les échéances.
 *
 * L'unique n'est pas décoratif : deux passes qui se croisent scelleraient deux
 * fois le même message, et la copie en trop survivrait à la destruction de la
 * première.
 */
export const SEALED_MESSAGE_COPY_INDEXES: readonly DeclaredIndex[] = [
  unique('SealedMessageCopy', 'messageId', 'origin', 'reportId'),
  plain('SealedMessageCopy', 'conversationId', 'sentAt'),
  plain('SealedMessageCopy', 'senderUserId'),
  plain('SealedMessageCopy', 'reportId'),
  plain('SealedMessageCopy', 'destroyAfter'),
  plain('ReportEvidenceAccess', 'reportId', 'createdAt'),
];

export const LIFETIME_SETTLEMENT_INDEX = {
  name: 'Message_lifetimeAnnouncedAt_partial_idx',
  key: { lifetimeAnnouncedAt: 1 },
  partialFilterExpression: LIFETIME_TO_SETTLE,
} as const;

export const sealedMessageCopyIndexes: NamedMigration = {
  name: '2026-12-24-sealed-message-copy-indexes',
  issue: '#26336',
  summary: 'index de SealedMessageCopy et ReportEvidenceAccess, et index partiel de Message sur les échéances à régler',
  async run({ db, dryRun, log }) {
    await layDeclaredIndexes({ db, dryRun, log, issue: '#26336', specs: SEALED_MESSAGE_COPY_INDEXES });
    await layPartialIndex({ db, dryRun, log, collection: 'Message', index: LIFETIME_SETTLEMENT_INDEX });
  },
};
