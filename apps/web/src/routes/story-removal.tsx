import { useCallback, useState, type ReactNode } from 'react';

import { ContentRemovalSheet } from '@/components/content-removal-sheet';
import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { deletePostAction } from '@/lib/api/query';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { moderatesPlatformContent } from '@/lib/view/content-removal';
import { useServedGlobalRole } from '@/lib/view/use-admin-access';

/**
 * **« RETIRER » UNE STORY D'UN AUTRE** (#11150) — l'entrée du menu « … » du
 * lecteur, offerte à la modération de plateforme (MODERATOR/ADMIN/BIGBOSS)
 * sur la story d'un autre. Elle ouvre la feuille du motif ; la confirmation
 * attend la passerelle, la feuille occupée : l'issue s'annonce, et seul un
 * retrait fait referme le lecteur — un refus le laisse sur la story.
 *
 * Le rôle et le geste sont injectables pour les témoins.
 */
export function useStoryRemoval(params: {
  readonly storyId: string | undefined;
  readonly isMine: boolean;
  readonly announce: (message: string) => void;
  readonly onRemoved: () => void;
  readonly platformRole?: string | null;
  readonly remove?: (postId: string, reason: string) => Promise<PostActionOutcome>;
}): { readonly onRemove: (() => void) | undefined; readonly open: boolean; readonly sheet: ReactNode } {
  const { storyId, isMine, announce, onRemoved } = params;
  const servedRole = useServedGlobalRole();
  const role = params.platformRole === undefined ? servedRole : params.platformRole;
  const remove = params.remove ?? deletePostAction;
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = useCallback(
    (reason: string) => {
      if (target === null || busy) return;
      setBusy(true);
      void remove(target, reason).then((outcome) => {
        setBusy(false);
        setTarget(null);
        const done = outcome === 'done';
        announce(translate(currentInterfaceLanguage(), done ? 'moderation.remove.done' : 'moderation.remove.failed'));
        if (done) onRemoved();
      });
    },
    [target, busy, remove, onRemoved, announce],
  );

  const offered = storyId !== undefined && !isMine && moderatesPlatformContent(role);
  return {
    onRemove: offered ? () => setTarget(storyId) : undefined,
    open: target !== null,
    sheet: target === null ? null : <ContentRemovalSheet busy={busy} onConfirm={confirm} onCancel={() => (busy ? undefined : setTarget(null))} />,
  };
}
