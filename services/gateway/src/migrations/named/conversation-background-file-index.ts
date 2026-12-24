import { MARKED_AS_BACKGROUND } from '../../services/appearance/backgroundFileLife';
import { layPartialIndex } from './declared-indexes';
import type { NamedMigration } from './types';

/**
 * #26356 — l'index qui trouve les fichiers de fond d'une conversation, à poser AVANT de
 * livrer la passerelle qui les efface avec elle : sans lui, chaque conversation détruite
 * relit toutes les pièces sans message de la plateforme. Jamais par `prisma db push`
 * (#9035), qui ne sait pas dire un index PARTIEL.
 *
 * Partiel : seules y entrent les pièces choisies comme fond, une poignée à côté de toutes
 * celles des messages. Son expression EST celle que la requête répète
 * (`services/appearance/backgroundFileLife.ts`). Additive et idempotente.
 */

export const BACKGROUND_FILE_INDEX = {
  name: 'MessageAttachment_wallpaperConversationId_partial_idx',
  key: { wallpaperConversationId: 1 },
  partialFilterExpression: MARKED_AS_BACKGROUND,
} as const;

export const conversationBackgroundFileIndex: NamedMigration = {
  name: '2026-12-24-conversation-background-file-index',
  issue: '#26356',
  summary: 'index partiel de MessageAttachment sur la conversation dont une pièce est le fond',
  run: ({ db, dryRun, log }) => layPartialIndex({ db, dryRun, log, collection: 'MessageAttachment', index: BACKGROUND_FILE_INDEX }),
};
