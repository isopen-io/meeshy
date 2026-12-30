import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import { RELATION_LEVELS, type RelationLevel } from '@meeshy/shared/types/relation';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';

import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyCircleScale } from '@/components/kit/meeshy-circle-scale';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { PeerAvatar } from '@/components/peer-avatar';
import { ACT_LABEL, circleMissingText, ProfileNextCircles } from '@/components/profile-relation-face';
import { Sheet } from '@/components/sheet';
import { apiDeps } from '@/lib/api/deps';
import { performRespondToRequest, type FriendActionOutcome } from '@/lib/api/friend-actions';
import { flattenFriendRequests, friendRequestsQueryOptions, type FriendRequestAction, type FriendRequestRecord, type PersonSummary } from '@/lib/api/friend-requests';
import { attachmentSrc } from '@/lib/api/media-url';
import type { PublicProfile } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions, type RelationDeps, type RelationLink } from '@/lib/api/relations';
import type { Viewer } from '@/lib/api/viewer';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { circleSheetOf, type CircleSheetModel } from '@/lib/profile/circle-sheet';
import type { CircleLadder } from '@/lib/profile/relation-face';
import { relationLevelIcon, relationLevelInk, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { announcementToneOf } from '@/lib/view/announcement-tone';
import { initialsOf } from '@/lib/view/conversation';
import { raiseCaption } from '@/routes/discover-raise-caption';
import { FriendRequestRow } from '@/routes/friend-request-row';
import { ProfileCircleRow } from '@/routes/user-profile-circle';
import type { CircleVerdictState } from '@/routes/user-profile-circle-verdict';
import { INK, INK_2 } from '@/routes/user-profile-style';

/**
 * **« NOTRE CERCLE », EN FEUILLE** (#19339, planche `Autre-Cercle`) — les anneaux avec nos deux avatars, ce que chacun
 * accorde, ce que notre niveau ouvre, le cercle suivant et ce qui manque pour l'atteindre. Elle s'ouvre de la pilule
 * de la Vitrine et de la rangée de la face Actions.
 *
 * - **Aucun accès n'est décidé ici** : tout vient du verdict servi (`circleSheetOf`). Ancien serveur, cible bloquée :
 *   la feuille se réduit à la ligne du lien ; en attente, un squelette.
 * - **Aucun cadenas** (loi 4, #19674) : ce que le cercle suivant ouvre se dit par « Pour aller plus loin ».
 * - **Monter, descendre, annuler** sont ceux de la fiche (`ProfileCircleRow`) : même demande, même confirmation, même
 *   retour arrière. **Une proposition reçue** est la ligne de « Mes cercles » ; un Sang s'accepte par son rituel.
 */

const BloodRitualDialog = lazy(() => import('@/routes/blood-ritual-dialog').then((m) => ({ default: m.BloodRitualDialog })));

const AVATAR = 40;

type SheetPerson = PersonSummary & Pick<PublicProfile, 'decor'>;

const rankOf = (level: RelationLevel): number => RELATION_LEVELS.indexOf(level);

function Loading() {
  return (
    <div className="grid justify-items-center gap-4" aria-hidden="true">
      <MeeshySkeleton shape={{ kind: 'circle', diameter: 220 }} />
      <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.6 }} />
      <MeeshySkeleton shape={{ kind: 'line', widthRatio: 0.8 }} />
    </div>
  );
}

function Granted({ language, side, level, textKey, name }: { readonly language: InterfaceLanguage; readonly side: 'viewer' | 'target'; readonly level: RelationLevel; readonly textKey: 'userProfile.relation.circle.grantedByThem' | 'userProfile.relation.circle.grantedByYou'; readonly name: string }) {
  const sentence = translate(language, textKey, { name, level: relationLevelLabel(language, level) });
  return (
    <div data-relation-granted={side} className="grid gap-1.5">
      <p aria-hidden="true" className="text-caption font-semibold" style={{ color: INK }}>
        {sentence}
      </p>
      <MeeshyCircleScale
        levels={RELATION_LEVELS.map((rung) => ({ title: relationLevelLabel(language, rung), glyph: <span aria-hidden="true">{relationLevelIcon(rung)}</span> }))}
        current={rankOf(level)}
        size="compact"
        tint={relationLevelTint(level)}
        label={sentence}
      />
    </div>
  );
}

function OurCircle({ language, ladder, name, accent, person, viewer }: { readonly language: InterfaceLanguage; readonly ladder: CircleLadder; readonly name: string; readonly accent: string; readonly person: SheetPerson; readonly viewer: Viewer }) {
  const label = relationLevelLabel(language, ladder.level);
  return (
    <section className="grid gap-4">
      <MeeshyCircleScale
        levels={RELATION_LEVELS.map((rung) => ({ title: relationLevelLabel(language, rung) }))}
        current={rankOf(ladder.level)}
        form="rings"
        tint={relationLevelTint(ladder.level)}
        label={label}
        center={
          <PeerAvatar presenceKey={undefined} ringRef={null} initials={initialsOf(viewer.displayName)} color={colorForName(viewer.displayName)} size={AVATAR} {...(viewer.avatar === undefined ? {} : { src: viewer.avatar })} />
        }
        marker={
          <PeerAvatar presenceKey={person.id} ringRef={person.decor?.avatarRing ?? null} initials={initialsOf(name)} color={accent} size={AVATAR} {...(person.avatar === null ? {} : { src: attachmentSrc(person.avatar) })} />
        }
      />
      <p data-circle-sheet-level={ladder.level} className="text-center text-title font-bold" style={{ color: relationLevelInk(ladder.level) }}>
        {translate(language, 'userProfile.relation.circle.common', { level: label })}
      </p>
      <div className="grid gap-3 rounded-card p-4" style={{ backgroundColor: 'var(--color-ios-card)' }}>
        <Granted language={language} side="target" level={ladder.grantedByTarget} textKey="userProfile.relation.circle.grantedByThem" name={name} />
        <Granted language={language} side="viewer" level={ladder.grantedByViewer} textKey="userProfile.relation.circle.grantedByYou" name={name} />
        <p data-relation-missing={ladder.missing?.level ?? 'none'} className="text-caption" style={{ color: INK_2 }}>
          {circleMissingText(language, ladder, name)}
        </p>
      </div>
    </section>
  );
}

function Opened({ language, model }: { readonly language: InterfaceLanguage; readonly model: Extract<CircleSheetModel, { readonly kind: 'served' }> }) {
  if (model.opened.length === 0) return null;
  const tint = relationLevelInk(model.ladder.level);
  return (
    <ul data-circle-sheet-opened="" aria-label={relationLevelLabel(language, model.ladder.level)} className="flex flex-wrap justify-center gap-2">
      {model.opened.map((id) => (
        <li key={id} data-circle-sheet-act={id}>
          <MeeshyBadge content={{ label: translate(language, ACT_LABEL[id]) }} surface="outline" tint={tint} size={28} label={translate(language, ACT_LABEL[id])} />
        </li>
      ))}
    </ul>
  );
}

const outcomeKey = (action: FriendRequestAction, outcome: FriendActionOutcome): InterfaceCatalogKey =>
  outcome === 'offline'
    ? 'discover.announce.offline'
    : outcome === 'failed'
      ? action === 'accept'
        ? 'discover.announce.acceptFailed'
        : 'discover.announce.rejectFailed'
      : action === 'accept'
        ? 'discover.announce.accepted'
        : 'discover.announce.rejected';

export function UserProfileCircleSheet({
  language,
  person,
  name,
  accent,
  verdict,
  viewer,
  viewerId,
  raisable,
  announce,
  onClose,
  now = new Date(),
  deps = apiDeps,
}: {
  readonly language: InterfaceLanguage;
  readonly person: SheetPerson;
  readonly name: string;
  readonly accent: string;
  readonly verdict: CircleVerdictState;
  readonly viewer: Viewer;
  readonly viewerId: string | null;
  /** « Ajouter » de la fiche est déjà le geste de montée hors amitié. */
  readonly raisable: boolean;
  readonly announce: (message: string, tone: 'neutral' | 'error') => void;
  readonly onClose: () => void;
  readonly now?: Date;
  readonly deps?: RelationDeps;
}) {
  const ready = useCirclesCatalog(language);
  const links = useQuery({ ...relationLinksQueryOptions(deps), enabled: false }, appQueryClient);
  const received = useInfiniteQuery(friendRequestsQueryOptions(deps, 'received'), appQueryClient);
  const [ritual, setRitual] = useState(false);
  const current = links.data?.find((link) => link.userId === person.id);
  const judged = useJudgedLink(verdict, current);
  const model = useMemo(() => circleSheetOf(verdict, { judged, current }), [verdict, judged, current]);
  const incoming = flattenFriendRequests(received.data).find((request) => request.status === 'pending' && request.senderId === person.id) ?? null;
  const say = (key: InterfaceCatalogKey, outcome: FriendActionOutcome) => announce(translate(language, key), announcementToneOf(outcome));
  const respond = (request: FriendRequestRecord, action: FriendRequestAction): void => {
    void performRespondToRequest({ request, action, deps: { ...deps, queryClient: appQueryClient, isOnline: () => navigator.onLine, viewerId: () => viewerId } }).then((outcome) =>
      say(outcomeKey(action, outcome), outcome),
    );
  };
  return (
    <>
      <Sheet title={translate(language, 'userProfile.relation.circle.title')} bodyAs="div" presentation="bottom" onClose={onClose}>
        <div data-circle-sheet={model.kind} className="grid gap-5 px-4 pb-8">
          {incoming === null || !ready ? null : (
            <ul data-circle-sheet-incoming="" className="grid rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
              <FriendRequestRow
                language={language}
                request={incoming}
                person={person}
                bucket="received"
                now={now}
                caption={raiseCaption(language, incoming, 'incoming')}
                handlers={{
                  onAccept: (request) => respond(request, 'accept'),
                  onReject: (request) => respond(request, 'reject'),
                  onCancel: () => undefined,
                  onRitual: () => setRitual(true),
                }}
              />
            </ul>
          )}
          {model.kind === 'pending' ? <Loading /> : null}
          {model.kind === 'served' ? (
            <>
              <OurCircle language={language} ladder={model.ladder} name={name} accent={accent} person={person} viewer={viewer} />
              <Opened language={language} model={model} />
              {model.next === null ? null : <ProfileNextCircles language={language} steps={[model.next]} name={name} />}
            </>
          ) : null}
          {model.kind === 'pending' ? null : (
            <ProfileCircleRow
              language={language}
              person={person}
              raisable={raisable && incoming === null}
              viewerId={viewerId}
              now={now}
              deps={deps}
              onNotice={(message) => announce(message, 'error')}
              onOutcome={(outcome) => say(outcome === 'done' ? 'discover.announce.sent' : outcome === 'offline' ? 'discover.announce.offline' : 'discover.announce.sendFailed', outcome)}
            />
          )}
        </div>
      </Sheet>
      {ritual ? (
        <Suspense fallback={null}>
          <BloodRitualDialog language={language} userId={person.id} name={name} onFinished={() => setRitual(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

/** Le lien tel qu'il était quand CE verdict est arrivé : c'est à lui qu'une rétrogradation se compare. */
function useJudgedLink(verdict: CircleVerdictState, current: RelationLink | undefined): RelationLink | undefined {
  const view = verdict.kind === 'served' ? verdict.view : null;
  const held = useRef({ view, link: current });
  if (held.current.view !== view || held.current.link === undefined) held.current = { view, link: current };
  return held.current.link;
}
