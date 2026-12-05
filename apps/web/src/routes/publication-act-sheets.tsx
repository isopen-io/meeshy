import { ConfirmDialog } from '@/components/confirm-dialog';
import { PostRepostConfirm } from '@/components/post-repost-confirm';
import { ReportSheet } from '@/components/report-sheet';
import type { ReportReason } from '@/lib/api/reports';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

export type PublicationActSheetProps =
  | { readonly kind: 'report'; readonly authorName: string; readonly onPick: (reason: ReportReason) => void; readonly onClose: () => void }
  | { readonly kind: 'delete'; readonly busy: boolean; readonly onConfirm: () => void; readonly onClose: () => void }
  | { readonly kind: 'repost'; readonly postId: string; readonly onConfirm: () => void; readonly onClose: () => void };

export default function PublicationActSheet(props: PublicationActSheetProps) {
  const language = currentInterfaceLanguage();
  if (props.kind === 'report') {
    return <ReportSheet name={props.authorName} title={translate(language, 'report.post.title')} busy={false} onPick={props.onPick} onClose={props.onClose} />;
  }
  if (props.kind === 'repost') {
    return <PostRepostConfirm pendingRepostId={props.postId} onConfirm={props.onConfirm} onCancel={props.onClose} />;
  }
  return (
    <ConfirmDialog
      name="my-story-delete"
      title={translate(language, 'storiesMine.delete.title')}
      body={translate(language, 'storiesMine.delete.body')}
      cancelLabel={translate(language, 'common.cancel')}
      confirmLabel={translate(language, 'storiesMine.action.delete')}
      tone="destructive"
      busy={props.busy}
      onConfirm={props.onConfirm}
      onCancel={props.onClose}
    />
  );
}
