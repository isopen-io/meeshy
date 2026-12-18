import type { PendingAttachment } from './attachments';
import type { ComposeProtection } from './compose-protection';
import type { DeviceRecords } from './device-records';

const MEBIBYTE = 1024 * 1024;

export const DRAFT_PIECES_MAX_BYTES = 100 * MEBIBYTE;
export const DRAFT_PIECES_ACCOUNT_MAX_BYTES = 250 * MEBIBYTE;

export const draftPiecesRecordKey = (scope: string, conversationId: string): string => `composer-draft-pieces:${scope}:${conversationId}`;
export const draftPiecesIndexKey = (scope: string): string => `composer-draft-pieces-index:${scope}`;

export type DraftPiecesOutcome = 'kept' | 'withheld' | 'too-heavy' | 'unavailable';

export type DraftPiecesGuard = {
  readonly protection: ComposeProtection;
  readonly servedMode?: string | null;
};

export type DraftPiecesStore = {
  readonly load: (scope: string, conversationId: string) => Promise<readonly PendingAttachment[]>;
  readonly save: (scope: string, conversationId: string, pieces: readonly PendingAttachment[], guard: DraftPiecesGuard) => Promise<DraftPiecesOutcome>;
  readonly forgetScope: (scope: string) => Promise<void>;
};

export function createDraftPiecesStore(_params: {
  readonly records: DeviceRecords;
  readonly mayPersist?: (conversationId: string) => boolean;
  readonly mayWrite?: (scope: string) => boolean;
  readonly limits?: { readonly draftBytes: number; readonly accountBytes: number };
}): DraftPiecesStore {
  return {
    load: async () => [],
    save: async () => 'kept',
    forgetScope: async () => undefined,
  };
}
