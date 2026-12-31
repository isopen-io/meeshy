import { useCallback, useEffect, useState, type ReactNode } from 'react';

import type { ContentModerationGesture } from '@/components/content-removal-sheet';
import { apiDeps } from '@/lib/api/deps';
import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { deletePostAction } from '@/lib/api/query-stories';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { moderatesPlatformContent } from '@/lib/view/content-removal';
import { retryableChunk } from '@/lib/view/retryable-chunk';
import { useServedGlobalRole } from '@/lib/view/use-served-global-role';

/**
 * **« RETIRER » UNE STORY D'UN AUTRE** (#11150) — l'entrée du menu « … » du
 * lecteur, offerte à la modération de plateforme (MODERATOR/ADMIN/BIGBOSS)
 * sur la story d'un autre. Elle ouvre la feuille du motif ; la confirmation
 * attend la passerelle, la feuille occupée : l'issue s'annonce, et seul un
 * retrait fait referme le lecteur — un refus le laisse sur la story.
 *
 * Le rôle et le geste sont injectables pour les témoins.
 */
export type MakeStoryPrivate = (params: { readonly authorId: string; readonly postId: string; readonly reason: string }) => Promise<boolean>;

const makeStoryPrivate: MakeStoryPrivate = ({ authorId, postId, reason }) =>
  import('@/lib/api/admin-user-publications')
    .then(({ moderateAdminUserPublications }) =>
      moderateAdminUserPublications({ ...apiDeps, userId: authorId, gesture: 'make-private', postIds: [postId], reason }),
    )
    .then((result) => result.ok && result.data.updated + result.data.unchanged > 0)
    .catch(() => false);

/* La feuille du motif ne sert qu'à la modération : elle vient quand l'entrée est offerte, jamais avant le média (#25632). */
const removalSheet = retryableChunk(() => import('@/components/content-removal-sheet').then((module) => ({ default: module.ContentRemovalSheet })));

type Target = { readonly postId: string; readonly gesture: ContentModerationGesture };

export function useStoryRemoval(params: {
  readonly storyId: string | undefined;
  readonly authorId?: string | undefined;
  readonly isMine: boolean;
  readonly announce: (message: string) => void;
  /** Le retrait fait : le lecteur se ferme en emportant sa confirmation (#21855). */
  readonly onRemoved: (notice: string) => void;
  readonly platformRole?: string | null;
  readonly remove?: (postId: string, reason: string) => Promise<PostActionOutcome>;
  readonly makePrivate?: MakeStoryPrivate;
}): {
  readonly onRemove: (() => void) | undefined;
  readonly onMakePrivate: (() => void) | undefined;
  readonly open: boolean;
  readonly sheet: ReactNode;
} {
  const { storyId, authorId, isMine, announce, onRemoved } = params;
  const servedRole = useServedGlobalRole();
  const role = params.platformRole === undefined ? servedRole : params.platformRole;
  const remove = params.remove ?? deletePostAction;
  const makePrivate = params.makePrivate ?? makeStoryPrivate;
  const [target, setTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = useCallback(
    (reason: string) => {
      if (target === null || busy) return;
      setBusy(true);
      const language = currentInterfaceLanguage();
      if (target.gesture === 'make-private') {
        void makePrivate({ authorId: authorId ?? '', postId: target.postId, reason }).then((done) => {
          setBusy(false);
          setTarget(null);
          announce(translate(language, done ? 'moderation.makePrivate.done' : 'moderation.makePrivate.failed'));
        });
        return;
      }
      void remove(target.postId, reason).then((outcome) => {
        setBusy(false);
        setTarget(null);
        if (outcome === 'done') onRemoved(translate(language, 'moderation.remove.done'));
        else announce(translate(language, 'moderation.remove.failed'));
      });
    },
    [target, busy, remove, makePrivate, authorId, onRemoved, announce],
  );

  const offered = storyId !== undefined && !isMine && moderatesPlatformContent(role);
  useEffect(() => {
    if (offered) void removalSheet.load().catch(() => undefined);
  }, [offered]);
  /* Ouverte une fois LÀ : la story ne se fige pas derrière une feuille qui ne viendra pas. */
  const open = (next: Target): void =>
    void removalSheet.load().then(
      () => setTarget(next),
      () => announce(translate(currentInterfaceLanguage(), next.gesture === 'remove' ? 'moderation.remove.failed' : 'moderation.makePrivate.failed')),
    );
  return {
    onRemove: offered ? () => open({ postId: storyId, gesture: 'remove' }) : undefined,
    onMakePrivate: offered && authorId !== undefined ? () => open({ postId: storyId, gesture: 'make-private' }) : undefined,
    open: target !== null,
    sheet:
      target === null ? null : (
        <removalSheet.View gesture={target.gesture} busy={busy} onConfirm={confirm} onCancel={() => (busy ? undefined : setTarget(null))} />
      ),
  };
}
