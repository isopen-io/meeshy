import '@/styles/friend-row.css';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import type { ConversationEngagementSnapshot } from '@meeshy/shared/types/engagement-scale';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { memo, useRef } from 'react';
import { useStore } from 'zustand/react';

import type { AvatarCircle } from '@/components/avatar-circle-badge';
import { DistanceGlyph } from '@/components/distance-glyph';
import { Glyph } from '@/components/glyph';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { RingedAvatar } from '@/components/peer-avatar';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { presenceStore } from '@/lib/api/presence-store';
import type { BatteryBadge } from '@/lib/battery/battery-view';
import { useBatteryBadge } from '@/lib/battery/use-battery';
import { useBloodDistanceHeadline } from '@/lib/blood-distance/use-blood-distance';
import { friendDetailOf, friendFlameDays, friendPresenceWordOf, friendRowLayoutOf, friendSpeechOf, hasFriendDetail, type FriendDetail } from '@/lib/discover/friend-row';
import { personNameOf } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ListeningBand } from '@/lib/now-playing/listening-band';
import { useListeningBand } from '@/lib/now-playing/listening-band';
import { lastSeenLabel } from '@/lib/profile/presence-line';
import { relationLevelIcon, relationLevelLabel } from '@/lib/relations/level-labels';
import { initialsOf } from '@/lib/view/conversation';
import { useLongPress, type LongPressAnchor } from '@/lib/view/long-press';
import { orbitReach, showsListeningOrbit } from '@/lib/view/listening-orbit';
import { DiscoverGlyph } from '@/routes/discover-parts';

/**
 * **LA LIGNE D'UN AMI** (#22495, A1–A9, maquette « Vue Amis v2 ») — l'avatar du kit (44) et ce qu'il porte : contour
 * équipé, humeur en haut à droite, présence en bas à droite (rien hors ligne), cercle en bas à gauche, batterie en
 * haut à gauche pendant un épisode servi, écoute en orbite. Puis le nom et sa flamme, « @pseudo », et le détail
 * (cercle · distance d'un Sang · « Vu il y a … » hors ligne). « En ligne » ne s'écrit pas : le point le montre, la
 * phrase lue le dit. « Écrire » au bout. Toucher ouvre le profil ; l'appui long et le clic droit ouvrent l'aperçu.
 *
 * Les règles sont pures (`lib/discover/friend-row.ts`) ; `FriendRowView` est le dessin, sans hook de données, que
 * les témoins rendent tel quel ; `FriendRow` lit ce que le client a déjà reçu — aucune requête par ligne.
 */

export const FRIEND_ROW_AVATAR = 44;

export type FriendRowModel = {
  readonly person: PersonSummary;
  readonly name: string;
  readonly presence: UserPresenceStatus;
  readonly circle: AvatarCircle | undefined;
  readonly flameDays: number | null;
  readonly detail: FriendDetail;
  readonly battery: BatteryBadge | undefined;
  readonly listening: ListeningBand | undefined;
  readonly mood: string | undefined;
  readonly speech: string;
};

/** La flamme dite : « Flamme de N jours ». */
export const flameSpoken = (language: InterfaceLanguage, days: number): string =>
  translateMyFriends(language, days === 1 ? 'myFriends.row.flame.one' : 'myFriends.row.flame.other', { count: String(days) });

/** Le modèle d'une ligne, à partir de ce qui est servi ; le catalogue « Mes amis » doit être chargé. */
export function friendRowModelOf(params: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly level: RelationLevel | null;
  readonly presence: UserPresenceStatus;
  readonly lastActiveAt: string | null;
  readonly now: Date;
  readonly engagement: ConversationEngagementSnapshot | undefined;
  readonly today: string;
  readonly distance: { readonly text: string; readonly spoken: string } | undefined;
  readonly battery: BatteryBadge | undefined;
  readonly listening: ListeningBand | undefined;
  readonly mood: string | undefined;
}): FriendRowModel {
  const { language, person, level, presence } = params;
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  /* « Vu il y a … » dès la première minute : avant, `lastSeenLabel` dirait « En ligne », que la ligne n'écrit pas (A7). */
  const seenAt = params.lastActiveAt === null ? Number.NaN : Date.parse(params.lastActiveAt);
  const seen = Number.isNaN(seenAt) || params.now.getTime() - seenAt < 60_000 ? null : lastSeenLabel(new Date(seenAt), params.now, language);
  const detail = friendDetailOf({
    level,
    distance: params.distance?.text,
    presence,
    seen,
  });
  const circle =
    detail.circle === null
      ? undefined
      : {
          level: detail.circle,
          icon: relationLevelIcon(detail.circle),
          spoken: relationLevelLabel(language, detail.circle),
        };
  const flameDays = friendFlameDays(params.engagement, params.today);
  const word = friendPresenceWordOf(presence);
  const speech = friendSpeechOf({
    name,
    circle:
      circle === undefined
        ? undefined
        : translateMyFriends(language, 'myFriends.row.circle', {
            level: circle.spoken,
          }),
    presence: word === null ? undefined : translateMyFriends(language, word === 'online' ? 'myFriends.presence.online' : 'myFriends.presence.away'),
    seen: detail.seen ?? undefined,
    flame: flameDays === null ? undefined : flameSpoken(language, flameDays),
    distance: detail.distance === null ? undefined : params.distance?.spoken,
    battery: params.battery?.spoken,
    listening: params.listening?.spoken,
  });
  return {
    person,
    name,
    presence,
    circle,
    flameDays,
    detail,
    battery: params.battery,
    listening: params.listening,
    mood: params.mood,
    speech,
  };
}

export type FriendRowProps = {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly level: RelationLevel | null;
  readonly presence: UserPresenceStatus;
  readonly now: Date;
  readonly today: string;
  readonly engagement: ConversationEngagementSnapshot | undefined;
  readonly mood: string | undefined;
  readonly writing: boolean;
  readonly onOpen: (person: PersonSummary) => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly onPreview: (person: PersonSummary, anchor: HTMLElement) => void;
};

/** La ligne branchée : présence vivante, dernier passage, distance, batterie et écoute servies. */
export const FriendRow = memo(function FriendRow(props: FriendRowProps) {
  const { language, person, level } = props;
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const lastActiveAt = useStore(presenceStore, (state) => state.byUser[person.id]?.lastActiveAt ?? null);
  const listening = useListeningBand(person.id, language);
  const battery = useBatteryBadge(person.id, language);
  const distance = useBloodDistanceHeadline(level === 'BLOOD' ? person.id : undefined, name, language);
  const model = friendRowModelOf({
    ...props,
    lastActiveAt,
    distance,
    battery,
    listening,
  });
  return <FriendRowView language={language} model={model} writing={props.writing} onOpen={props.onOpen} onWrite={props.onWrite} onPreview={props.onPreview} />;
});

export function FriendRowView({
  language,
  model,
  writing,
  onOpen,
  onWrite,
  onPreview,
}: {
  readonly language: InterfaceLanguage;
  readonly model: FriendRowModel;
  readonly writing: boolean;
  readonly onOpen: (person: PersonSummary) => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly onPreview: (person: PersonSummary, anchor: HTMLElement) => void;
}) {
  const { person, name, detail } = model;
  const swallowClick = useRef(false);
  const longPress = useLongPress({
    onOpen: ({ element }: LongPressAnchor) => {
      swallowClick.current = true;
      onPreview(person, element);
    },
  });
  const orbit = model.listening !== undefined && showsListeningOrbit(FRIEND_ROW_AVATAR);
  const layout = friendRowLayoutOf({ reach: orbitReach(FRIEND_ROW_AVATAR), listening: orbit });
  return (
    <div
      className="friend-row"
      data-friend-row={person.id}
      data-friend-presence={model.presence}
      {...(orbit ? { 'data-friend-orbit': '' } : {})}
      style={{
        WebkitTouchCallout: 'none',
        ['--friend-row-leading' as string]: `${layout.leading}px`,
        ['--friend-row-gap' as string]: `${layout.gap}px`,
        ['--friend-row-block' as string]: `${layout.block}px`,
      }}
      {...longPress}
      onPointerDown={(event) => {
        swallowClick.current = false;
        longPress.onPointerDown(event);
      }}
      onClickCapture={(event) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button type="button" className="friend-row__hit btn-press" data-friend-row-hit="" aria-label={model.speech} onClick={() => onOpen(person)} />
      <span className="friend-row__avatar" aria-hidden="true">
        <RingedAvatar
          initials={initialsOf(name)}
          color={colorForName(name)}
          size={FRIEND_ROW_AVATAR}
          presence={model.presence}
          ringRef={person.ring ?? null}
          {...(person.avatar === null ? {} : { src: person.avatar })}
          {...(model.circle === undefined ? {} : { circle: model.circle })}
          {...(model.battery === undefined ? {} : { battery: model.battery })}
          {...(model.listening === undefined ? {} : { listening: model.listening })}
          {...(model.mood === undefined ? {} : { mood: model.mood, moodStill: true })}
        />
      </span>
      <span className="friend-row__text" aria-hidden="true">
        <span className="friend-row__name">
          <span className="friend-row__title">{name}</span>
          {model.flameDays === null ? null : <FriendFlame days={model.flameDays} />}
        </span>
        {person.username === '' ? null : <span className="friend-row__handle">@{person.username}</span>}
        {hasFriendDetail(detail) ? <FriendDetailLine language={language} detail={detail} /> : null}
      </span>
      <span className="friend-row__trailing">
        <MeeshyGlassButton
          label={translate(language, 'friends.suggestions.messageLabel', {
            name,
          })}
          glyph={<DiscoverGlyph name="chatCircle" size={18} />}
          size={44}
          glyphTint="var(--color-ios-brand)"
          data={{ 'data-friend-write': person.id }}
          busy={writing}
          onPress={() => onWrite(person)}
        />
      </span>
    </div>
  );
}

/** Au-delà, la pastille dit « 999+ » ; la phrase lue dit le vrai nombre (iOS `FriendRowFlame.cap`). */
export const FRIEND_FLAME_CAP = 999;

/**
 * La flamme d'amitié : la pastille du kit (K41, `MeeshyBadge` tonale « warn », 18), le glyphe flamme et les jours de
 * la série — la même que `FriendFlamePill` d'iOS. Décorative : la phrase de la ligne la dit.
 */
export function FriendFlame({ days }: { readonly days: number }) {
  return (
    <span className="friend-flame" data-friend-flame={days} aria-hidden="true">
      <MeeshyBadge content={{ count: days, cap: FRIEND_FLAME_CAP }} leading={{ glyph: <Glyph name="flameFill" size={11} /> }} surface="tonal" kind="warn" size={18} />
    </span>
  );
}

/** Le détail : cercle · distance · vu il y a — chacun seulement s'il est servi. */
export function FriendDetailLine({ language, detail }: { readonly language: InterfaceLanguage; readonly detail: FriendDetail }) {
  const parts = [
    detail.circle === null ? null : (
      <span key="circle" className="friend-row__circle" data-friend-detail="circle">
        <span aria-hidden="true">{relationLevelIcon(detail.circle)}</span>
        {relationLevelLabel(language, detail.circle)}
      </span>
    ),
    detail.distance === null ? null : (
      <span key="distance" className="friend-row__distance" data-friend-detail="distance">
        <DistanceGlyph size={11} />
        {detail.distance}
      </span>
    ),
    detail.seen === null ? null : (
      <span key="seen" data-friend-detail="seen">
        {detail.seen}
      </span>
    ),
  ].filter((part) => part !== null);
  return (
    <span className="friend-row__detail">
      {parts.flatMap((part, index) =>
        index === 0
          ? [part]
          : [
              <span key={`sep-${index}`} className="friend-row__sep">
                ·
              </span>,
              part,
            ],
      )}
    </span>
  );
}
