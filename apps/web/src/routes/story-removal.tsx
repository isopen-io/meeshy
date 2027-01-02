import { useCallback, useEffect, useState, type ReactNode } from 'react';

import type { AdminSettableVisibility } from '@meeshy/shared/types/admin-publication-states';

import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { deletePostAction } from '@/lib/api/query-stories';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { moderatesPlatformContent, reasonRuleOf, sendVisibilityChange, useVisibilityModeration, type ChangeVisibility } from '@/lib/view/content-removal';
import { retryableChunk } from '@/lib/view/retryable-chunk';
import { useServedGlobalRole } from '@/lib/view/use-served-global-role';

/**
 * **LA MODÉRATION SUR LA STORY D'UN AUTRE** — les entrées du menu « … » du
 * lecteur offertes à MODERATOR, ADMIN et BIGBOSS : « Vues » (#26973),
 * « Visibilité… » (#26974) et « Retirer » (#11150). Les deux dernières ouvrent
 * leur feuille ; la confirmation attend la passerelle, la feuille occupée :
 * l'issue s'annonce, et seule une story retirée ou devenue privée referme le
 * lecteur — un refus le laisse sur la story.
 *
 * Le rôle et les gestes sont injectables pour les témoins.
 */

/* Les feuilles ne servent qu'à la modération : elles viennent quand l'entrée est offerte, jamais avant le média (#25632). */
const removalSheet = retryableChunk(() => import('@/components/content-removal-sheet').then((module) => ({ default: module.ContentRemovalSheet })));
const visibilitySheet = retryableChunk(() => import('@/components/moderation-visibility-sheet').then((module) => ({ default: module.ModerationVisibilitySheet })));

type Target = { readonly postId: string; readonly audiences: readonly AdminSettableVisibility[] | null };

export function useStoryRemoval(params: {
  readonly storyId: string | undefined;
  /** L'audience servie de la story : elle décide des niveaux offerts. */
  readonly visibility?: string | null | undefined;
  readonly isMine: boolean;
  /** La feuille « Vues » du lecteur ; absente ⇒ aucune entrée. */
  readonly openViewers?: (postId: string) => void;
  readonly announce: (message: string) => void;
  /** La story quitte l'écran : le lecteur se ferme en emportant sa confirmation (#21855). */
  readonly onRemoved: (notice: string) => void;
  readonly platformRole?: string | null;
  readonly remove?: (postId: string, reason: string) => Promise<PostActionOutcome>;
  readonly changeVisibility?: ChangeVisibility;
}): {
  readonly onRemove: (() => void) | undefined;
  readonly onViews: (() => void) | undefined;
  readonly visibility: { readonly label: string; readonly onSelect: () => void } | undefined;
  readonly open: boolean;
  readonly sheet: ReactNode;
} {
  const { storyId, isMine, openViewers, announce, onRemoved } = params;
  const servedRole = useServedGlobalRole();
  const role = params.platformRole === undefined ? servedRole : params.platformRole;
  const remove = params.remove ?? deletePostAction;
  const changeVisibility = params.changeVisibility ?? sendVisibilityChange;
  const [target, setTarget] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);

  const offered = storyId !== undefined && !isMine && moderatesPlatformContent(role);
  const moderation = useVisibilityModeration(offered);
  const audiences = moderation?.audiencesFor(params.visibility) ?? [];

  const settle = useCallback(
    (gone: boolean, notice: string) => {
      setBusy(false);
      setTarget(null);
      (gone ? onRemoved : announce)(notice);
    },
    [announce, onRemoved],
  );

  const confirmRemoval = (reason: string): void => {
    if (target === null || busy) return;
    setBusy(true);
    void remove(target.postId, reason).then((outcome) => settle(outcome === 'done', translate(currentInterfaceLanguage(), outcome === 'done' ? 'moderation.remove.done' : 'moderation.remove.failed')));
  };

  const confirmVisibility = (visibility: AdminSettableVisibility, reason: string | null): void => {
    if (target === null || busy || moderation === null) return;
    setBusy(true);
    void changeVisibility({ postId: target.postId, visibility, reason }).then((changed) => settle(changed && visibility === 'PRIVATE', moderation.noticeOf({ changed, rule: reasonRuleOf(role), reason })));
  };

  useEffect(() => {
    if (!offered) return;
    void removalSheet.load().catch(() => undefined);
    void visibilitySheet.load().catch(() => undefined);
  }, [offered]);
  /* Ouverte une fois LÀ : la story ne se fige pas derrière une feuille qui ne viendra pas. */
  const open = (next: Target, failed: string): void =>
    void (next.audiences === null ? removalSheet : visibilitySheet).load().then(
      () => setTarget(next),
      () => announce(failed),
    );
  const cancel = (): void => (busy ? undefined : setTarget(null));
  return {
    onRemove: offered ? () => open({ postId: storyId, audiences: null }, translate(currentInterfaceLanguage(), 'moderation.remove.failed')) : undefined,
    onViews: offered && openViewers !== undefined ? () => openViewers(storyId) : undefined,
    visibility:
      offered && moderation !== null && audiences.length > 0
        ? { label: moderation.actionLabel, onSelect: () => open({ postId: storyId, audiences }, moderation.noticeOf({ changed: false, rule: 'required', reason: null })) }
        : undefined,
    open: target !== null,
    sheet:
      target === null ? null : target.audiences === null ? (
        <removalSheet.View busy={busy} onConfirm={confirmRemoval} onCancel={cancel} />
      ) : (
        <visibilitySheet.View audiences={target.audiences} reasonRule={reasonRuleOf(role)} busy={busy} onConfirm={confirmVisibility} onCancel={cancel} />
      ),
  };
}
