import { Suspense, lazy } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { ProfileRelation } from '@/lib/profile/relation';
import { sendContentOffered, type RelationActionId, type RelationActionItem } from '@/lib/profile/relation-face';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { announcementToneOf } from '@/lib/view/announcement-tone';

/* Chaque rangée garde son propre chunk, chargé à la demande (#13940, #13936, #16641, #17055, #18345, #14147, #18737, #18738, #18753, #18740, #18742, #18752). */
const ProfileCircleRow = lazy(() => import('@/routes/user-profile-circle').then((m) => ({ default: m.ProfileCircleRow })));
const ProfileBringRow = lazy(() => import('@/routes/user-profile-bring').then((m) => ({ default: m.ProfileBringRow })));
const ProfileTalkieRow = lazy(() => import('@/routes/user-profile-talkie').then((m) => ({ default: m.ProfileTalkieRow })));
const ProfileTogetherRow = lazy(() => import('@/routes/user-profile-together').then((m) => ({ default: m.ProfileTogetherRow })));
const ProfileSendContentRow = lazy(() => import('@/routes/user-profile-send-content').then((m) => ({ default: m.ProfileSendContentRow })));
const ProfileShareLocationRow = lazy(() => import('@/routes/user-profile-share-location').then((m) => ({ default: m.ProfileShareLocationRow })));
const ProfileBatteryRow = lazy(() => import('@/components/battery-panel').then((m) => ({ default: m.ProfileBatteryRow })));
const ProfilePhoneReachabilityRow = lazy(() => import('@/components/phone-reachability-panel').then((m) => ({ default: m.ProfilePhoneReachabilityRow })));
/* La chute détectée (#18748) se garde elle-même : rien hors Sang, sauf un épisode que le serveur m'a servi. */
const ProfileFallRow = lazy(() => import('@/components/fall-panel').then((m) => ({ default: m.ProfileFallRow })));
/* L'inactivité (#18738) se garde elle-même : rien sous Sang, sauf une alerte que le serveur m'a servie. */
const ProfileInactivityRow = lazy(() => import('@/components/inactivity-panel').then((m) => ({ default: m.ProfileInactivityRow })));
/* « En appel » (#18753) se garde lui-même : rien hors Sang et équipe, sauf un état que le serveur m'a servi. */
const ProfilePhoneCallRow = lazy(() => import('@/components/phone-call-panel').then((m) => ({ default: m.ProfilePhoneCallRow })));
/* L'heure locale (#18739) se garde elle-même : rien sans fuseau servi, rien quand l'heure est la même. */
const ProfileLocalTimeRow = lazy(() => import('@/components/local-time-panel').then((m) => ({ default: m.ProfileLocalTimeRow })));
/* Le sommeil (#18740) se garde lui-même : rien sous Proche hors équipe, sauf un état que le serveur m'a servi. */
const ProfileSleepRow = lazy(() => import('@/components/sleep-panel').then((m) => ({ default: m.ProfileSleepRow })));
/* Le mode de déplacement (#18742) se garde lui-même : rien hors Sang hors équipe, sauf un état que le serveur m'a servi. */
const ProfileMotionRow = lazy(() => import('@/components/motion-panel').then((m) => ({ default: m.ProfileMotionRow })));
/* La distance (#18752) n'existe que servie : rien sans un état que le serveur m'a servi, aucun réglage. */
const ProfileDistanceRow = lazy(() => import('@/components/blood-distance-panel').then((m) => ({ default: m.ProfileDistanceRow })));
/* « Je ne me sens pas bien » (#18749) se garde lui-même : l'interrupteur au seul Sang, l'état seulement servi. */
const ProfileUnwellRow = lazy(() => import('@/components/unwell-panel').then((m) => ({ default: m.ProfileUnwellRow })));
/* « Dispo pour un appel » (#18743) se garde lui-même : l'interrupteur dès Ami, l'état seulement servi. */
const ProfileCallAvailabilityRow = lazy(() => import('@/components/call-availability-panel').then((m) => ({ default: m.ProfileCallAvailabilityRow })));
/* Les pas du jour (#18750) se gardent eux-mêmes : l'interrupteur au seul Sang, l'état seulement servi. */
const ProfileStepsRow = lazy(() => import('@/components/steps-panel').then((m) => ({ default: m.ProfileStepsRow })));

export type RelationRowPerson = PersonSummary;

/**
 * **QUELLE RANGÉE EXISTANTE EST OFFERTE** (#18879) — avec le verdict servi (`items`), c'est lui qui
 * décide, FAIL-CLOSED : une action absente ou verrouillée n'est pas rendue (sa rangée verrouillée
 * dit pourquoi). Sans verdict (passerelle plus ancienne), l'ancien critère — l'amitié — reste seul juge :
 * un ancien serveur sert la fiche d'avant.
 */
export const rowOffered = (items: readonly RelationActionItem[] | null, id: RelationActionId, legacy: boolean): boolean =>
  items === null ? legacy : items.some((item) => item.id === id && item.state === 'open');

export function ProfileRelationRows({
  language,
  person,
  relation,
  viewerId,
  items,
  announce,
}: {
  readonly language: InterfaceLanguage;
  readonly person: RelationRowPerson;
  readonly relation: ProfileRelation;
  readonly viewerId: string | null;
  readonly items: readonly RelationActionItem[] | null;
  readonly announce: (message: string, tone: 'neutral' | 'error') => void;
}) {
  const friend = relation.kind === 'friend';
  const summary = { id: person.id, username: person.username, displayName: person.displayName, avatar: person.avatar };
  const named = { id: person.id, username: person.username, displayName: person.displayName };
  const offered = (id: RelationActionId): boolean => rowOffered(items, id, friend);
  const notice = (message: string, failed: boolean) => announce(message, failed ? 'error' : 'neutral');
  return (
    <Suspense fallback={null}>
      <ProfileCircleRow
        language={language}
        person={summary}
        raisable={friend}
        viewerId={viewerId}
        now={new Date()}
        onNotice={(message) => announce(message, 'error')}
        onOutcome={(outcome) =>
          announce(
            translate(language, outcome === 'done' ? 'discover.announce.sent' : outcome === 'offline' ? 'discover.announce.offline' : 'discover.announce.sendFailed'),
            announcementToneOf(outcome),
          )
        }
      />
      {offered('talkie') ? <ProfileTalkieRow language={language} person={summary} onNotice={notice} /> : null}
      {offered('together') ? <ProfileTogetherRow language={language} person={summary} onNotice={notice} /> : null}
      {sendContentOffered(items) ? (
        <ProfileSendContentRow language={language} person={{ id: person.id, name: person.displayName ?? person.username }} viewerId={viewerId} onNotice={notice} />
      ) : null}
      <ProfileFallRow language={language} person={named} />
      <ProfileUnwellRow language={language} person={named} />
      <ProfileInactivityRow language={language} person={named} />
      <ProfileCallAvailabilityRow language={language} person={named} />
      <ProfilePhoneCallRow language={language} person={named} />
      <ProfileLocalTimeRow language={language} person={named} />
      <ProfileSleepRow language={language} person={named} />
      <ProfileMotionRow language={language} person={named} />
      <ProfileStepsRow language={language} person={named} />
      <ProfileDistanceRow language={language} person={named} />
      {offered('unreachable') ? <ProfilePhoneReachabilityRow language={language} viewerId={viewerId} person={named} /> : null}
      {offered('battery') ? <ProfileBatteryRow language={language} viewerId={viewerId} person={named} /> : null}
      <ProfileShareLocationRow language={language} person={summary} offered={offered('location')} onNotice={(message) => announce(message, 'error')} />
      {items !== null && !offered('bring') ? null : (
        <ProfileBringRow language={language} person={summary} friend={offered('bring')} onNotice={(message) => announce(message, 'error')} />
      )}
    </Suspense>
  );
}
