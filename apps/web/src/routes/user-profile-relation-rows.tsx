import { Suspense, type ComponentType } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { ProfileRelation } from '@/lib/profile/relation';
import { sendContentOffered, type RelationActionId, type RelationActionItem } from '@/lib/profile/relation-face';
import { personSettingsDeps } from '@/lib/relations/person-settings-reads';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { translate } from '@/lib/i18n-catalog';
import { announcementToneOf } from '@/lib/view/announcement-tone';
import { preloadable } from '@/lib/view/preloadable';
import type { IdleScheduler } from '@/lib/view/screen-preload';

const row = <P extends object>(load: () => Promise<ComponentType<P>>) => preloadable<P>(() => load().then((component) => ({ default: component })));

/* Chaque rangée garde son propre chunk, chargé à la demande (#13940, #13936, #16641, #17055, #18345, #14147, #18737, #18738, #18753, #18740, #18742, #18752). */
const ProfileCircleRow = row(() => import('@/routes/user-profile-circle').then((m) => m.ProfileCircleRow));
const ProfileBringRow = row(() => import('@/routes/user-profile-bring').then((m) => m.ProfileBringRow));
const ProfileTalkieRow = row(() => import('@/routes/user-profile-talkie').then((m) => m.ProfileTalkieRow));
const ProfileTogetherRow = row(() => import('@/routes/user-profile-together').then((m) => m.ProfileTogetherRow));
const ProfileSendContentRow = row(() => import('@/routes/user-profile-send-content').then((m) => m.ProfileSendContentRow));
const ProfileShareLocationRow = row(() => import('@/routes/user-profile-share-location').then((m) => m.ProfileShareLocationRow));
const ProfileBatteryRow = row(() => import('@/components/battery-panel').then((m) => m.ProfileBatteryRow));
const ProfilePhoneReachabilityRow = row(() => import('@/components/phone-reachability-panel').then((m) => m.ProfilePhoneReachabilityRow));
/* La chute détectée (#18748) se garde elle-même : rien hors Sang, sauf un épisode que le serveur m'a servi. */
const ProfileFallRow = row(() => import('@/components/fall-panel').then((m) => m.ProfileFallRow));
/* L'inactivité (#18738) se garde elle-même : rien sous Sang, sauf une alerte que le serveur m'a servie. */
const ProfileInactivityRow = row(() => import('@/components/inactivity-panel').then((m) => m.ProfileInactivityRow));
/* « En appel » (#18753) se garde lui-même : rien hors Sang et équipe, sauf un état que le serveur m'a servi. */
const ProfilePhoneCallRow = row(() => import('@/components/phone-call-panel').then((m) => m.ProfilePhoneCallRow));
/* L'heure locale (#18739) se garde elle-même : rien sans fuseau servi, rien quand l'heure est la même. */
const ProfileLocalTimeRow = row(() => import('@/components/local-time-panel').then((m) => m.ProfileLocalTimeRow));
/* Le sommeil (#18740) se garde lui-même : rien sous Proche hors équipe, sauf un état que le serveur m'a servi. */
const ProfileSleepRow = row(() => import('@/components/sleep-panel').then((m) => m.ProfileSleepRow));
/* Le mode de déplacement (#18742) se garde lui-même : rien hors Sang hors équipe, sauf un état que le serveur m'a servi. */
const ProfileMotionRow = row(() => import('@/components/motion-panel').then((m) => m.ProfileMotionRow));
/* La distance (#18752) n'existe que servie : rien sans un état que le serveur m'a servi, aucun réglage. */
const ProfileDistanceRow = row(() => import('@/components/blood-distance-panel').then((m) => m.ProfileDistanceRow));
/* « Je ne me sens pas bien » (#18749) se garde lui-même : l'interrupteur au seul Sang, l'état seulement servi. */
const ProfileUnwellRow = row(() => import('@/components/unwell-panel').then((m) => m.ProfileUnwellRow));
/* « Dispo pour un appel » (#18743) se garde lui-même : l'interrupteur dès Ami, l'état seulement servi. */
const ProfileCallAvailabilityRow = row(() => import('@/components/call-availability-panel').then((m) => m.ProfileCallAvailabilityRow));
/* Les pas du jour (#18750) se gardent eux-mêmes : l'interrupteur au seul Sang, l'état seulement servi. */
const ProfileStepsRow = row(() => import('@/components/steps-panel').then((m) => m.ProfileStepsRow));

const ROWS = [
  ProfileCircleRow,
  ProfileBringRow,
  ProfileTalkieRow,
  ProfileTogetherRow,
  ProfileSendContentRow,
  ProfileShareLocationRow,
  ProfileBatteryRow,
  ProfilePhoneReachabilityRow,
  ProfileFallRow,
  ProfileInactivityRow,
  ProfilePhoneCallRow,
  ProfileLocalTimeRow,
  ProfileSleepRow,
  ProfileMotionRow,
  ProfileDistanceRow,
  ProfileUnwellRow,
  ProfileCallAvailabilityRow,
  ProfileStepsRow,
];

/**
 * **UNE RANGÉE PAR MOMENT LIBRE** (#25254) — les dix-huit `import()` partaient ensemble dans l'effet qui suit
 * l'ouverture de la page : 61 ms d'un seul tenant (processeur ÷4, `scripts/measure-profile-main-thread.mjs`), chaque
 * appel relisant les `<link>` du document pour y poser ses préchargements. Chaque moment d'inactivité en lance UN et
 * appelle le suivant sans attendre la réponse : les fichiers se chargent ensemble, le fil principal les lance un à un.
 */
export const preloadRelationRowsWhenIdle = (idle: IdleScheduler): void => {
  const next = (index: number): void => {
    const row = ROWS[index];
    if (row === undefined) return;
    idle(() => {
      void row.preload().catch(() => undefined);
      next(index + 1);
    });
  };
  next(0);
};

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
  deps = personSettingsDeps,
}: {
  readonly language: InterfaceLanguage;
  readonly person: RelationRowPerson;
  readonly relation: ProfileRelation;
  readonly viewerId: string | null;
  readonly items: readonly RelationActionItem[] | null;
  readonly announce: (message: string, tone: 'neutral' | 'error') => void;
  /** Ce que je règle pour elle, lu une fois pour toutes les rangées (#26646). */
  readonly deps?: typeof personSettingsDeps;
}) {
  const friend = relation.kind === 'friend';
  const summary = { id: person.id, username: person.username, displayName: person.displayName, avatar: person.avatar };
  const named = { id: person.id, username: person.username, displayName: person.displayName };
  const offered = (id: RelationActionId): boolean => rowOffered(items, id, friend);
  const notice = (message: string, failed: boolean) => announce(message, failed ? 'error' : 'neutral');
  return (
    <Suspense fallback={null}>
      <ProfileCircleRow.Component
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
      {offered('talkie') ? <ProfileTalkieRow.Component language={language} person={summary} onNotice={notice} /> : null}
      {offered('together') ? <ProfileTogetherRow.Component language={language} person={summary} onNotice={notice} /> : null}
      {sendContentOffered(items) ? (
        <ProfileSendContentRow.Component language={language} person={{ id: person.id, name: person.displayName ?? person.username }} viewerId={viewerId} onNotice={notice} />
      ) : null}
      <ProfileFallRow.Component language={language} person={named} deps={deps} />
      <ProfileUnwellRow.Component language={language} person={named} deps={deps} />
      <ProfileInactivityRow.Component language={language} person={named} deps={deps} />
      <ProfileCallAvailabilityRow.Component language={language} person={named} deps={deps} />
      <ProfilePhoneCallRow.Component language={language} person={named} deps={deps} />
      <ProfileLocalTimeRow.Component language={language} person={named} />
      <ProfileSleepRow.Component language={language} person={named} deps={deps} />
      <ProfileMotionRow.Component language={language} person={named} deps={deps} />
      <ProfileStepsRow.Component language={language} person={named} deps={deps} />
      <ProfileDistanceRow.Component language={language} person={named} />
      {offered('unreachable') ? <ProfilePhoneReachabilityRow.Component language={language} viewerId={viewerId} person={named} deps={deps} /> : null}
      {offered('battery') ? <ProfileBatteryRow.Component language={language} viewerId={viewerId} person={named} deps={deps} /> : null}
      <ProfileShareLocationRow.Component language={language} person={summary} offered={offered('location')} onNotice={(message) => announce(message, 'error')} />
      {items !== null && !offered('bring') ? null : (
        <ProfileBringRow.Component language={language} person={summary} friend={offered('bring')} onNotice={(message) => announce(message, 'error')} />
      )}
    </Suspense>
  );
}
