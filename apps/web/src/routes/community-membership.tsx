import { useState } from 'react';
import { leavingCommunityKeepsItsConversations, type CommunitySalonState } from '@meeshy/shared/utils/community-salons';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { GlyphSvg } from '@/components/glyph';
import { ROW_MENU_GLYPHS } from '@/components/glyphs-row-menu';
import type { MembershipAction } from '@/lib/communities/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership, type CommunityMembershipCatalogKey } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { INFORM_FADE, layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

/**
 * **SOUS LA RANGÉE DE TUILES** (#6378, #21932) — miroir
 * `CommunityDetailScreen` : le geste d'adhésion d'un non-membre (Rejoindre,
 * Demander, et les états « Demande envoyée » / « Demande refusée ») est une
 * tuile de la rangée (`community-detail-parts.tsx`). Ici ne restent que
 * « Quitter la communauté », une bande au texte rouge sur un voile rouge
 * confirmée avant de partir, et la ligne d'avis : qui doit accepter la
 * demande, la date de la prochaine, ou le refus d'un geste, dans la langue.
 *
 * La ligne d'avis d'un refus entre et sort en fondu (`useLayerPresence`,
 * #18318 M1) : retirée, elle reste tenue le temps de sa sortie au lieu de faire
 * remonter d'un coup les onglets qui la suivent. « Quitter la communauté » fait
 * de même : rejoindre la fait entrer en fondu, partir la laisse en place,
 * inerte, le temps de sa sortie.
 *
 * `pending` nomme le geste en vol et ne grise que lui : l'adhésion optimiste
 * laisse « Quitter » actif, comme iOS, et un départ en vol garde la bande
 * occupée jusqu'à la réponse.
 */

export type MembershipGesture = 'join' | 'leave';

export type MembershipFailure = 'join' | 'refused' | 'cooldown' | 'linkPaused' | 'leave' | 'offline';

const FAILURE_KEY = {
  join: 'community.membership.error',
  refused: 'community.membership.error.refused',
  cooldown: 'community.membership.error.cooldown',
  linkPaused: 'community.membership.error.linkPaused',
  leave: 'community.membership.error',
  offline: 'community.membership.offline',
} as const satisfies Readonly<Record<MembershipFailure, CommunityMembershipCatalogKey>>;

const ERROR_INK = 'var(--color-error)';

const HINT_STYLE = { color: 'var(--color-ios-ink-2)' } as const;

const retryDateOf = (language: InterfaceLanguage, retryAt: string | null | undefined): string | null => {
  const at = typeof retryAt === 'string' ? Date.parse(retryAt) : Number.NaN;
  return Number.isFinite(at) ? new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(at) : null;
};

const LEAVE_STYLE = {
  color: ERROR_INK,
  backgroundColor: 'color-mix(in srgb, var(--color-error) 10%, transparent)',
  minHeight: 44,
} as const;

export function CommunityMembershipAction({
  language,
  action,
  pending,
  online,
  failure,
  retryAt,
  community,
  onLeave,
}: {
  readonly language: InterfaceLanguage;
  readonly action: MembershipAction;
  readonly pending: MembershipGesture | null;
  readonly online: boolean;
  readonly failure: MembershipFailure | null;
  readonly retryAt?: string | null;
  /** Ce que le départ fait de ses conversations dépend de la communauté (#18139, `communityGuardsItsSalons`). */
  readonly community: CommunitySalonState;
  readonly onLeave: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const failureNote = useLayerPresence(failure);
  const leaveBand = useLayerPresence(action === 'leave' ? true : null);
  const shownBand = leaveBand.value !== null;
  if (action === 'none' && !shownBand) return null;
  const leaving = pending === 'leave';
  const leaveInert = leaving || !online || leaveBand.leaving;
  const shownFailure = failureNote.value;

  const retryDate = action === 'declined' ? retryDateOf(language, retryAt) : null;
  if (!shownBand && action !== 'requested' && retryDate === null && shownFailure === null) return null;

  return (
    <div className="grid gap-2" data-community-membership={action}>
      {shownBand ? (
        <button
          type="button"
          data-community-leave
          disabled={leaveInert}
          aria-disabled={leaveInert}
          aria-busy={leaving}
          onClick={() => setConfirming(true)}
          className={`${PRESS_FEEDBACK} flex w-full items-center justify-center gap-2 rounded-chip text-body font-medium focus-visible:outline-2 focus-visible:outline-offset-2`}
          {...layerMotion(leaveBand.leaving, { ...INFORM_FADE, ...LEAVE_STYLE, opacity: leaving || !online ? 0.55 : 1 })}
        >
          <GlyphSvg glyph={ROW_MENU_GLYPHS.signOut} size={18} className="rtl:-scale-x-100" />
          {translateMembership(language, 'community.membership.leave')}
        </button>
      ) : null}
      {action === 'requested' ? (
        <p className="text-center text-caption" style={HINT_STYLE} data-community-join-hint>
          {translateMembership(language, 'community.membership.requested.hint')}
        </p>
      ) : null}
      {retryDate === null ? null : (
        <p className="text-center text-caption" style={HINT_STYLE} data-community-join-hint>
          {translateMembership(language, 'community.membership.declined.hint', { date: retryDate })}
        </p>
      )}
      {shownFailure === null ? null : (
        <p
          role={shownFailure === 'offline' ? 'status' : 'alert'}
          data-community-membership-failure={shownFailure}
          className="text-center text-caption"
          {...layerMotion(failureNote.leaving, { ...INFORM_FADE, color: shownFailure === 'offline' ? undefined : ERROR_INK })}
        >
          {translateMembership(language, FAILURE_KEY[shownFailure])}
        </p>
      )}
      {confirming ? (
        <ConfirmDialog
          name="community-leave"
          title={translateMembership(language, 'community.membership.leave.confirm.title')}
          body={translateMembership(language, leavingCommunityKeepsItsConversations(community) ? 'community.membership.leave.confirm.bodyKeeps' : 'community.membership.leave.confirm.body')}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translateMembership(language, 'community.membership.leave.confirm.action')}
          tone="destructive"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            onLeave();
          }}
        />
      ) : null}
    </div>
  );
}
