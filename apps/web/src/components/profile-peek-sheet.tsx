import { useCallback, useMemo } from 'react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { ReportSheet } from '@/components/report-sheet';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { profileFailureOf } from '@/lib/profile/failure';
import { relationActionsOf } from '@/lib/profile/relation-face';
import { peekSignInHref } from '@/lib/view/visitor-sign-in';
import { Link, navigate } from '@/routes/route-table';
import { ProfileBlockedSharedRow, useBlockedSharedConversations } from '@/routes/user-profile-blocked-shared';
import { useRelationCircleVerdict } from '@/routes/user-profile-circle-verdict';
import { useProfileController } from '@/routes/user-profile-controller';
import { ProfileHero } from '@/routes/user-profile-header';
import { isTuckedAction, ProfileBlockedCard, ProfileRelationSection, ProfileSafetySection, ProfileSelfSection, ProfileStatsSection } from '@/routes/user-profile-sections';
import { openWriteOf, ProfileSignInButton, ProfileTalkButton } from '@/routes/user-profile-talk';
import { ProfileBodySkeleton, ProfileFailureNotice, ProfileOfflineBanner, ProfileSkeleton } from '@/routes/user-profile-states';

import { GameBannerOwnSlot, GameBannerVisitorSlot } from './game-profile-slots';

import { GlyphSvg } from './glyph';
import { FEED_GLYPHS } from './glyphs-feed';
import { Sheet } from './sheet';

/**
 * **LE PROFIL, PAR-DESSUS L'ÉCRAN OÙ L'ON EST** — miroir de
 * `UserProfileSheet` (`packages/MeeshySDK/Sources/MeeshyUI/Profile/`), que
 * iOS présente dès qu'on touche l'avatar ou le nom d'un auteur : dans un fil,
 * une story, un commentaire, une publication. On y lit QUI est la personne et
 * on y agit (Écrire, Ajouter, Accepter, Bloquer, Signaler) sans quitter ce
 * qu'on lisait ; « Ouvrir le profil complet » mène à `/u/$username`, où
 * vivent ses publications et les conversations en commun.
 *
 * L'identité et les gestes sont ceux de la page, par le MÊME contrôleur
 * (`useProfileController`) — jamais une seconde mécanique.
 */
export function ProfilePeekSheet({ username, onClose }: { readonly username: string; readonly onClose: () => void }) {
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const profile = useProfileController(username, language);
  const { view, person, seed, subjectId, name, accent, presence, mood, relation, actions, viewerId, signedIn, busy, pending, onAction } = profile;
  const isSelf = view.data?.isSelf === true;
  const verdict = useRelationCircleVerdict({
    handle: username,
    viewerId,
    personId: person?.id ?? subjectId,
    relationKind: relation.kind,
    enabled: !isSelf && relation.kind !== 'blocked',
    settled: !busy,
  });
  const served = verdict.kind === 'served' ? verdict.view : null;
  const items = useMemo(() => relationActionsOf(served), [served]);
  const onSignIn = useCallback(() => navigate(peekSignInHref(person?.username ?? username)), [person?.username, username]);
  const restingKinds = useMemo(() => actions.filter((kind) => kind !== 'write' && !isTuckedAction(kind)), [actions]);
  const safetyKinds = useMemo(() => actions.filter(isTuckedAction), [actions]);
  const write = signedIn && !isSelf && relation.kind !== 'blocked' ? openWriteOf(items, actions) : null;
  const blockedShared = useBlockedSharedConversations({ subjectId: person?.id ?? subjectId, enabled: signedIn && !isSelf && relation.kind === 'blocked' });

  return (
    <Sheet title={person === undefined && seed === null ? translate(language, 'userProfile.title') : name} bodyAs="div" onClose={onClose}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div data-profile-peek={person?.username ?? ''} className="min-h-0 flex-1 overflow-y-auto px-4">
          {person !== undefined ? (
            <div className="mx-auto grid w-full max-w-xl gap-6 pb-12 pt-2">
              {online ? null : <ProfileOfflineBanner language={language} updatedAt={view.dataUpdatedAt} />}
              <ProfileHero
                profile={person}
                name={name}
                accent={accent}
                presence={presence}
                mood={mood}
                game={
                  relation.kind === 'blocked' ? null : isSelf ? (
                    <GameBannerOwnSlot enabled={signedIn} />
                  ) : signedIn ? (
                    <GameBannerVisitorSlot userId={person.id} enabled />
                  ) : null
                }
              />
              {relation.kind === 'blocked' ? (
                <ProfileBlockedCard language={language} username={person.username} online={online} busy={busy} pending={pending} onAction={onAction} onCopied={profile.announce}>
                  <ProfileBlockedSharedRow language={language} conversations={blockedShared.conversations} viewerId={blockedShared.viewerId} />
                </ProfileBlockedCard>
              ) : isSelf ? (
                <ProfileSelfSection language={language} />
              ) : (
                <ProfileRelationSection
                  language={language}
                  relation={relation}
                  actions={restingKinds}
                  name={name}
                  signedIn={signedIn}
                  online={online}
                  busy={busy}
                  pending={pending}
                  onAction={onAction}
                />
              )}
              {relation.kind === 'blocked' ? null : (
                <ProfileStatsSection language={language} stats={profile.stats} loading={profile.statsLoading} />
              )}
              <div data-profile-peek-door="" className="flex items-center gap-3">
                <Link
                  to="userProfile"
                  params={{ username: person.username }}
                  data-profile-peek-open-page
                  onClick={onClose}
                  className="btn-press-fade flex min-w-0 flex-1 items-center justify-center gap-2 rounded-card px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{
                    minHeight: 48,
                    backgroundColor: 'var(--color-ios-card)',
                    color: 'var(--color-ios-brand)',
                    outlineColor: 'var(--color-ios-brand)',
                  }}
                >
                  {translate(language, 'userProfile.peek.openPage')}
                  <GlyphSvg glyph={FEED_GLYPHS.caretRight} size={16} className="rtl:-scale-x-100" />
                </Link>
                {signedIn || isSelf ? (
                  <ProfileTalkButton language={language} write={write} disabled={busy || !online} pending={pending === 'write'} onWrite={() => onAction('write')} />
                ) : (
                  <ProfileSignInButton language={language} onSignIn={onSignIn} />
                )}
              </div>
              {signedIn && !isSelf && relation.kind !== 'blocked' ? (
                <ProfileSafetySection language={language} kinds={safetyKinds} name={name} disabled={busy || !online} pending={pending} onAction={onAction} />
              ) : null}
            </div>
          ) : seed !== null ? (
            <div className="mx-auto grid w-full max-w-xl gap-6 pb-12 pt-2">
              <ProfileHero profile={seed} name={name} accent={accent} presence={null} />
              <ProfileBodySkeleton language={language} />
            </div>
          ) : view.isError ? (
            <ProfileFailureNotice language={language} failure={profileFailureOf(view.error, online)} retrying={view.isFetching} onRetry={() => void view.refetch()} />
          ) : (
            <div className="mx-auto w-full max-w-xl pt-2">
              <ProfileSkeleton language={language} />
            </div>
          )}
        </div>
        <LiveAnnouncement text={profile.announcement} tone={profile.announcementTone} marker="profilePeek" />
      </div>
      {profile.reporting && person !== undefined ? <ReportSheet name={name} busy={busy} onPick={profile.onPickReason} onClose={profile.closeReport} /> : null}
    </Sheet>
  );
}
