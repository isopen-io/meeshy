import { layDeclaredIndexes, plain, unique, type DeclaredIndex } from './declared-indexes';
import type { NamedMigration } from './types';

/**
 * #22266 — les index des huit collections que le schéma déclare depuis la
 * révision servie en production : My Kernel (#21480), le nom de contact et le
 * journal des suggestions d'amis. Jamais par `prisma db push` (#9035).
 *
 * Les uniques ne sont pas décoratifs : `KernelVaultService` crée le coffre et
 * son registre d'essais une seule fois par compte, et seul l'index empêche une
 * course d'en créer deux (ce qui contournerait l'échelle d'échecs 3/5/7/10).
 *
 * Ce que la pose vérifie avant d'écrire est dans `declared-indexes.ts`. Additive
 * et idempotente.
 *
 * `KernelItem [vaultId, depositKeyId]` (#25158, dépôts sans code) y est entré après
 * coup : une base déjà migrée la REJOUE avant d'ouvrir `KERNEL_DEPOSIT_ENABLED`.
 */

export const KERNEL_CONTACT_SUGGESTION_INDEXES: readonly DeclaredIndex[] = [
  unique('KernelVault', 'userId'),
  plain('KernelVault', 'state'),
  unique('KernelCategoryKey', 'vaultId', 'category'),
  unique('KernelItem', 'vaultId', 'clientItemId'),
  plain('KernelItem', 'vaultId', 'category', 'state', 'createdAt'),
  plain('KernelItem', 'state', 'createdAt'),
  plain('KernelItem', 'vaultId', 'depositKeyId'),
  unique('KernelAttemptLedger', 'vaultId'),
  unique('KernelDestroyToken', 'tokenHash'),
  plain('KernelDestroyToken', 'vaultId'),
  unique('KernelSession', 'tokenHash'),
  plain('KernelSession', 'vaultId'),
  plain('KernelSession', 'expiresAt'),
  unique('ContactAlias', 'ownerId', 'targetUserId'),
  plain('ContactAlias', 'targetUserId'),
  unique('FriendSuggestion', 'userId', 'suggestedUserId', 'day'),
  plain('FriendSuggestion', 'userId', 'day'),
  plain('FriendSuggestion', 'suggestedUserId'),
];

export const kernelContactAliasFriendSuggestionIndexes: NamedMigration = {
  name: '2026-12-06-kernel-contact-alias-friend-suggestion-indexes',
  issue: '#22266',
  summary:
    'index de KernelVault, KernelCategoryKey, KernelItem, KernelAttemptLedger, KernelDestroyToken, KernelSession, ContactAlias et FriendSuggestion (uniques compris), doublons refusés avant toute écriture',
  run: ({ db, dryRun, log }) => layDeclaredIndexes({ db, dryRun, log, issue: '#22266', specs: KERNEL_CONTACT_SUGGESTION_INDEXES }),
};
