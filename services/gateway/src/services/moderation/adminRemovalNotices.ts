/**
 * Un retrait fait depuis la CONSOLE d'administration prévient l'auteur (#11158),
 * par la même notification `content_removed` que le retrait depuis l'app
 * (`contentRemoval.ts`, le site unique de sa composition) : à l'auteur seul,
 * avec le motif quand il y en a un — le rang souverain peut ne pas en donner.
 *
 * Détaché : la réponse du modérateur n'attend pas l'envoi du push.
 */

import { GlobalUserRole } from '@meeshy/shared/types/role-types';
import type { RemovedContentType } from '@meeshy/shared/types/notification';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { notifyContentRemoved, removedPostContentType, type ContentRemovalNotifyDeps } from './contentRemoval';

const log = enhancedLogger.child({ module: 'adminRemovalNotices' });

export type AdminRemoval = {
  readonly actorUserId: string;
  readonly authorUserId: string | null | undefined;
  readonly contentType: RemovedContentType;
  readonly contentId: string;
  readonly postId?: string;
  readonly reason: string | null | undefined;
  readonly madePrivate?: boolean;
  readonly audienceChanged?: boolean;
};

export function noticeAdminRemoval(deps: ContentRemovalNotifyDeps, removal: AdminRemoval): void {
  if (!removal.authorUserId || removal.authorUserId === removal.actorUserId) return;
  const reason = removal.reason?.trim();
  notifyContentRemoved(deps, {
    authorUserId: removal.authorUserId,
    contentType: removal.contentType,
    contentId: removal.contentId,
    ...(removal.postId ? { postId: removal.postId } : {}),
    ...(reason ? { reason } : {}),
    ...(removal.madePrivate ? { madePrivate: true } : {}),
    ...(removal.audienceChanged ? { audienceChanged: true } : {}),
  }).catch((error: unknown) => log.warn('admin removal: author notification failed', { contentId: removal.contentId, error }));
}

/** La forme d'un geste de publication appliqué que ce site lit (`ModerationPlan` des routes admin). */
export type AppliedPostModeration = {
  readonly row: { readonly id: string; readonly authorId: string; readonly type: string | null };
  readonly before: { readonly visibility: string; readonly moderationHiddenAt: Date | null };
  readonly after: { readonly visibility: string; readonly moderationHiddenAt: Date | null; readonly moderationPriorVisibility: string | null } | null;
  readonly copyOf?: string;
};

type Withdrawal = 'taken-offline' | 'made-private' | 'audience-changed' | null;

/**
 * Ce que le geste a changé pour l'audience de l'auteur : la publication mise HORS
 * LIGNE, passée en PRIVÉ (décision porteur, #11158) ou servie à une autre audience
 * (#26974). Une visibilité CHOISIE s'annonce même quand elle rend à l'auteur la
 * sienne. Ni la copie d'une republication (son auteur n'a rien publié de retiré),
 * ni une remise en ligne.
 */
function withdrawalOf(plan: AppliedPostModeration, visibilityChosen: boolean): Withdrawal {
  const { before, after } = plan;
  if (plan.copyOf !== undefined || after === null) return null;
  const wasOffline = before.moderationHiddenAt !== null;
  if (after.moderationHiddenAt !== null) return wasOffline ? null : 'taken-offline';
  const restricted = after.moderationPriorVisibility !== null;
  const changed = after.visibility !== before.visibility;
  if (after.visibility === 'PRIVATE') return changed || (wasOffline && restricted) ? 'made-private' : null;
  return changed && (restricted || (visibilityChosen && !wasOffline)) ? 'audience-changed' : null;
}

/**
 * Sans raison, le rang souverain change une VISIBILITÉ sans prévenir l'auteur ; une
 * raison écrite lui est adressée, donc le prévient (décision porteur
 * 2027-01-01, #26974). ADMIN peut aussi se passer de raison, jamais d'avis. Mettre hors
 * ligne prévient toujours, quel que soit le rang, comme le traitement d'un
 * signalement : un contenu jugé fautif ne se restreint pas à l'insu de son auteur.
 */
const isSilent = (withdrawal: Withdrawal, context: NoticeContext): boolean =>
  withdrawal !== 'taken-offline' && context.actorRole === GlobalUserRole.BIGBOSS && context.fromReport !== true && !context.reason?.trim();

export type NoticeContext = {
  readonly actorUserId: string;
  readonly actorRole: string;
  readonly reason: string | null | undefined;
  readonly fromReport?: boolean;
  /** Le geste pose une visibilité (`set-visibility`), au lieu de remettre en ligne. */
  readonly visibilityChosen?: boolean;
};

/**
 * Un signalement traité sur une publication que la modération restreignait DÉJÀ ne
 * change rien, donc n'a aucun retrait à annoncer. Or la restriction a pu se faire en
 * silence : l'auteur apprend ici la décision prise sur le signalement (#26974).
 */
export function noticeReportedRestrictions(
  deps: ContentRemovalNotifyDeps,
  unchanged: readonly {
    readonly row: AppliedPostModeration['row'];
    readonly before: { readonly visibility: string; readonly moderationHiddenAt: Date | null; readonly moderationPriorVisibility: string | null };
  }[],
  context: { readonly actorUserId: string; readonly reason: string | null | undefined },
): void {
  unchanged
    .filter(({ before }) => before.moderationHiddenAt !== null || before.moderationPriorVisibility !== null)
    .forEach(({ row, before }) =>
      noticeAdminRemoval(deps, {
        actorUserId: context.actorUserId,
        authorUserId: row.authorId,
        contentType: removedPostContentType(row.type),
        contentId: row.id,
        postId: row.id,
        reason: context.reason,
        madePrivate: before.moderationHiddenAt === null && before.visibility === 'PRIVATE',
        audienceChanged: before.moderationHiddenAt === null && before.visibility !== 'PRIVATE',
      }),
    );
}

export function noticeWithdrawals(
  deps: ContentRemovalNotifyDeps,
  applied: readonly AppliedPostModeration[],
  context: NoticeContext,
): void {
  applied.forEach((plan) => {
    const withdrawal = withdrawalOf(plan, context.visibilityChosen === true);
    if (withdrawal === null || isSilent(withdrawal, context)) return;
    noticeAdminRemoval(deps, {
      actorUserId: context.actorUserId,
      authorUserId: plan.row.authorId,
      contentType: removedPostContentType(plan.row.type),
      contentId: plan.row.id,
      postId: plan.row.id,
      reason: context.reason,
      madePrivate: withdrawal === 'made-private',
      audienceChanged: withdrawal === 'audience-changed',
    });
  });
}
