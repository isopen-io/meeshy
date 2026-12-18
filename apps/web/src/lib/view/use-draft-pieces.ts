import type { PendingAttachment } from '@/lib/send/attachments';
import type { ComposeProtection } from '@/lib/send/compose-protection';
import type { DraftPiecesOutcome } from '@/lib/send/draft-pieces';

export type DraftPiecesPort = {
  readonly binding: string;
  readonly load: () => Promise<readonly PendingAttachment[]>;
  readonly save: (pieces: readonly PendingAttachment[], protection: ComposeProtection) => Promise<DraftPiecesOutcome>;
};

export function useDraftPieces(_params: {
  readonly port: DraftPiecesPort | undefined;
  readonly pending: readonly PendingAttachment[];
  readonly setPending: (update: (current: readonly PendingAttachment[]) => readonly PendingAttachment[]) => void;
  readonly protection: ComposeProtection;
  readonly onNotKept: () => void;
}): void {
  return undefined;
}
