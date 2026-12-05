import { useState, type ReactNode } from 'react';

import type { PostActionOutcome } from '@/lib/api/publication-actions';
import type { ReportOutcome, ReportReason } from '@/lib/api/reports';

import { PublicationActSheetLazy } from './publication-act-sheet-lazy';

type Pending = { readonly kind: 'report' | 'delete'; readonly storyId: string } | null;

export function useStoryActs(params: {
  readonly storyId: string | undefined;
  readonly isMine: boolean;
  readonly authorName: string;
  readonly announce: (message: string) => void;
  readonly onDeleted: () => void;
  readonly report?: (postId: string, reason: ReportReason) => Promise<ReportOutcome>;
  readonly remove?: (postId: string) => Promise<PostActionOutcome>;
}): {
  readonly onReport: (() => void) | undefined;
  readonly onDelete: (() => void) | undefined;
  readonly open: boolean;
  readonly sheet: ReactNode;
} {
  const { storyId, isMine, authorName, announce, onDeleted, report, remove } = params;
  const [pending, setPending] = useState<Pending>(null);
  const close = () => setPending(null);

  const sheet =
    pending === null ? null : pending.kind === 'report' ? (
      <PublicationActSheetLazy kind="report" postId={pending.storyId} authorName={authorName} announce={announce} report={report} onClose={close} />
    ) : (
      <PublicationActSheetLazy kind="delete" postId={pending.storyId} announce={announce} onDeleted={onDeleted} remove={remove} onClose={close} />
    );

  return {
    onReport: storyId !== undefined && !isMine ? () => setPending({ kind: 'report', storyId }) : undefined,
    onDelete: storyId !== undefined && isMine ? () => setPending({ kind: 'delete', storyId }) : undefined,
    open: pending !== null,
    sheet,
  };
}
