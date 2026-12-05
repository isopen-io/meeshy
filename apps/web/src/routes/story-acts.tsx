import { useCallback, useState, type ReactNode } from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReportSheet } from '@/components/report-sheet';
import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { deletePostAction, reportPostAction } from '@/lib/api/query';
import type { ReportOutcome, ReportReason } from '@/lib/api/reports';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

const REPORT_NOTICE: Readonly<Record<ReportOutcome, 'report.done' | 'report.throttled' | 'common.offline' | 'report.failed'>> = {
  done: 'report.done',
  throttled: 'report.throttled',
  offline: 'common.offline',
  failed: 'report.failed',
};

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
  const { storyId, isMine, authorName, announce, onDeleted } = params;
  const report = params.report ?? reportPostAction;
  const remove = params.remove ?? deletePostAction;
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const language = currentInterfaceLanguage();

  const pickReason = useCallback(
    (reason: ReportReason) => {
      if (pending === null) return;
      setPending(null);
      void report(pending.storyId, reason).then((outcome) => announce(translate(currentInterfaceLanguage(), REPORT_NOTICE[outcome])));
    },
    [pending, report, announce],
  );

  const confirmDelete = useCallback(() => {
    if (pending === null) return;
    setBusy(true);
    void remove(pending.storyId).then((outcome) => {
      setBusy(false);
      setPending(null);
      const done = outcome === 'done';
      announce(translate(currentInterfaceLanguage(), done ? 'storiesMine.delete.success' : 'storiesMine.delete.failure'));
      if (done) onDeleted();
    });
  }, [pending, remove, announce, onDeleted]);

  const close = () => {
    if (!busy) setPending(null);
  };

  const sheet =
    pending === null ? null : pending.kind === 'report' ? (
      <ReportSheet name={authorName} title={translate(language, 'report.post.title')} busy={false} onPick={pickReason} onClose={close} />
    ) : (
      <ConfirmDialog
        name="my-story-delete"
        title={translate(language, 'storiesMine.delete.title')}
        body={translate(language, 'storiesMine.delete.body')}
        cancelLabel={translate(language, 'common.cancel')}
        confirmLabel={translate(language, 'storiesMine.action.delete')}
        tone="destructive"
        busy={busy}
        onConfirm={confirmDelete}
        onCancel={close}
      />
    );

  return {
    onReport: storyId !== undefined && !isMine ? () => setPending({ kind: 'report', storyId }) : undefined,
    onDelete: storyId !== undefined && isMine ? () => setPending({ kind: 'delete', storyId }) : undefined,
    open: pending !== null,
    sheet,
  };
}
