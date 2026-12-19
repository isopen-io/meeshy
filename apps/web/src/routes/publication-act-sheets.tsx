import { useState } from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { PostRepostConfirm } from '@/components/post-repost-confirm';
import { ReportSheet } from '@/components/report-sheet';
import type { PostActionOutcome } from '@/lib/api/publication-actions';
import type { RepostResult } from '@/lib/api/publication-repost';
import { deletePostAction, reportPostAction, repostAction } from '@/lib/api/query';
import type { ReportOutcome, ReportReason } from '@/lib/api/reports';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

const REPORT_NOTICE: Readonly<Record<ReportOutcome, 'report.done' | 'report.throttled' | 'common.offline' | 'report.failed'>> = {
  done: 'report.done',
  throttled: 'report.throttled',
  offline: 'common.offline',
  failed: 'report.failed',
};

type Common = { readonly postId: string; readonly announce: (message: string) => void; readonly onClose: () => void };

export type PublicationActSheetProps =
  | (Common & { readonly kind: 'report'; readonly authorName: string; readonly report?: ((postId: string, reason: ReportReason) => Promise<ReportOutcome>) | undefined })
  | (Common & { readonly kind: 'delete'; readonly onDeleted: () => void; readonly remove?: ((postId: string) => Promise<PostActionOutcome>) | undefined })
  | (Common & { readonly kind: 'repost'; readonly repost?: ((postId: string) => Promise<RepostResult>) | undefined });

type ActNotice =
  | (typeof REPORT_NOTICE)[ReportOutcome]
  | 'storiesMine.delete.success'
  | 'storiesMine.delete.failure'
  | NonNullable<Extract<RepostResult, { ok: true }>['notice']>
  | Extract<RepostResult, { ok: false }>['message'];

const say = (announce: (message: string) => void, key: ActNotice): void => announce(translate(currentInterfaceLanguage(), key));

function DeleteSheet({ postId, announce, onClose, onDeleted, remove = deletePostAction }: Extract<PublicationActSheetProps, { kind: 'delete' }>) {
  const [busy, setBusy] = useState(false);
  const language = currentInterfaceLanguage();
  const confirm = () => {
    if (busy) return;
    setBusy(true);
    void remove(postId).then((outcome) => {
      const done = outcome === 'done';
      onClose();
      say(announce, done ? 'storiesMine.delete.success' : 'storiesMine.delete.failure');
      if (done) onDeleted();
    });
  };
  return (
    <ConfirmDialog
      name="my-story-delete"
      title={translate(language, 'storiesMine.delete.title')}
      body={translate(language, 'storiesMine.delete.body')}
      cancelLabel={translate(language, 'common.cancel')}
      confirmLabel={translate(language, 'storiesMine.action.delete')}
      tone="destructive"
      busy={busy}
      onConfirm={confirm}
      onCancel={() => (busy ? undefined : onClose())}
    />
  );
}

export default function PublicationActSheet(props: PublicationActSheetProps) {
  if (props.kind === 'delete') return <DeleteSheet {...props} />;
  const { postId, announce, onClose } = props;
  if (props.kind === 'report') {
    const report = props.report ?? reportPostAction;
    return (
      <ReportSheet
        name={props.authorName}
        title={translate(currentInterfaceLanguage(), 'report.post.title')}
        busy={false}
        onPick={(reason) => {
          onClose();
          void report(postId, reason).then((outcome) => say(announce, REPORT_NOTICE[outcome]));
        }}
        onClose={onClose}
      />
    );
  }
  const repost = props.repost ?? repostAction;
  return (
    <PostRepostConfirm
      pendingRepostId={postId}
      onConfirm={() => {
        onClose();
        void repost(postId).then((result) => say(announce, result.ok ? (result.notice ?? 'feed.post.repost.success') : result.message));
      }}
      onCancel={onClose}
    />
  );
}
