import type { ConversationEngagementSnapshot } from '@meeshy/shared/types/engagement-scale';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import { Fragment, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { BatteryGlyph } from '@/components/battery-glyph';
import { DistanceGlyph } from '@/components/distance-glyph';
import { FriendFlame, friendRowModelOf } from '@/components/friend-row';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { ROW_MENU_GLYPHS } from '@/components/glyphs-row-menu';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { RingedAvatar } from '@/components/peer-avatar';
import { Sheet } from '@/components/sheet';
import { askBatteryCharge, readOwnBattery, type BatteryAskOutcome } from '@/lib/api/battery-ask';
import { createDirectConversation } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { presenceStore } from '@/lib/api/presence-store';
import { useBatteryBadge } from '@/lib/battery/use-battery';
import { useBloodDistanceHeadline } from '@/lib/blood-distance/use-blood-distance';
import { callActions } from '@/lib/calls/call-actions';
import { startCallWithPerson } from '@/lib/calls/call-starter';
import { primeTones } from '@/lib/calls/call-tones';
import { friendMenuOf, isDestructiveFriendMenuItem, type FriendMenuItem } from '@/lib/discover/friend-menu';
import { friendPreviewPillsOf, previewFreshnessOf } from '@/lib/discover/friend-preview';
import { personNameOf } from '@/lib/discover/view';
import { translateBattery, useBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { translate } from '@/lib/i18n-catalog';
import { isCirclesCatalogLoaded, translateCircles } from '@/lib/i18n-circles-catalog';
import { translateMyFriends } from '@/lib/i18n-my-friends-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useListeningBand } from '@/lib/now-playing/listening-band';
import { usePhoneUnreachableLasting } from '@/lib/phone-reachability/use-phone-reachability';
import { PROFILE_FACE_PARAM } from '@/lib/profile/relation-face';
import { relationLevelLabel } from '@/lib/relations/level-labels';
import { directionsHref } from '@/lib/shared-locations/position-card';
import { sharedLocationsStore } from '@/lib/shared-locations/shared-locations-live';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { initialsOf } from '@/lib/view/conversation';
import { orbitReach } from '@/lib/view/listening-orbit';
import { peekProfile } from '@/lib/view/profile-peek';
import { DiscoverGlyph } from '@/routes/discover-parts';
import { href, navigate } from '@/routes/route-table';

/**
 * **L'APERÇU D'UN AMI** (#22495, B1–B2) — ouvert par l'appui long ou le clic droit sur sa ligne. Le grand avatar (56,
 * l'écoute en orbite), le nom et sa flamme, « @pseudo », l'âge seul de sa position partagée (#24044 : le cercle vit sur
 * l'avatar, la précision reste au lecteur d'écran) ; puis
 * des pastilles : distance (un Sang qui la partage), batterie (pendant un épisode servi), écoute. Chacune seulement si
 * sa donnée est servie.
 *
 * Le menu suit (`friendMenuOf`) : Voir le profil · Écrire · Appeler · Voir notre cercle | Itinéraire (sa position
 * est partagée) · « Tu as la charge ? » (un Sang) · Renommer | Bloquer. Chaque geste n'y est que s'il existe sur ce
 * client. Chargé à la demande : la vue Amis ne paie ni les appels ni la batterie avant le premier appui long.
 */

export const FRIEND_PREVIEW_AVATAR = 56;

const ASK_NOTICE = {
  sent: 'battery.ask.sent',
  'too-soon': 'battery.ask.tooSoon',
  forbidden: 'battery.ask.forbidden',
  'rate-limited': 'battery.ask.rateLimited',
  offline: 'battery.ask.offline',
  failed: 'battery.ask.failed',
} as const satisfies Readonly<Record<BatteryAskOutcome, string>>;

export type FriendPreviewProps = {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly level: RelationLevel | null;
  readonly presence: UserPresenceStatus;
  readonly now: Date;
  readonly today: string;
  readonly engagement: ConversationEngagementSnapshot | undefined;
  readonly mood: string | undefined;
  readonly restoreFocusTo: HTMLElement | null;
  readonly onClose: () => void;
  readonly onWrite: (person: PersonSummary) => void;
  readonly onRename: (person: PersonSummary) => void;
  readonly onBlock: (person: PersonSummary) => void;
  readonly announce: (text: string, tone: 'neutral' | 'error') => void;
};

export function FriendPreview(props: FriendPreviewProps) {
  const { language, person, level, onClose } = props;
  /* Le nom sous lequel je le vois (renommé ou non), le même que sa ligne : l'appel, la distance dite, l'accusé. */
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const lastActiveAt = useStore(presenceStore, (state) => state.byUser[person.id]?.lastActiveAt ?? null);
  const listening = useListeningBand(person.id, language);
  const battery = useBatteryBadge(person.id, language);
  const distance = useBloodDistanceHeadline(level === 'BLOOD' ? person.id : undefined, name, language);
  const model = friendRowModelOf({ ...props, lastActiveAt, distance, battery, listening });
  const location = useStore(sharedLocationsStore, (state) => state.byUser[person.id]);
  const shared = location !== undefined && Date.parse(location.expiresAt) > props.now.getTime() ? location : undefined;
  const circlesReady = useCirclesCatalog(language);
  const isBlood = level === 'BLOOD';
  const unreachable = usePhoneUnreachableLasting(isBlood ? person.id : undefined);
  const batteryReady = useBatteryCatalog(language, isBlood);
  const [busy, setBusy] = useState<FriendMenuItem | null>(null);

  const groups = friendMenuOf({
    profile: person.username !== '',
    write: true,
    call: true,
    circle: person.username !== '' && model.circle !== undefined,
    directions: shared !== undefined && circlesReady,
    battery: isBlood && !unreachable && batteryReady,
    rename: circlesReady && isCirclesCatalogLoaded(language),
    block: true,
  });

  const labelOf = (item: FriendMenuItem): string => {
    switch (item) {
      case 'profile':
        return translate(language, 'avatar.menu.view_profile');
      case 'write':
        return translateMyFriends(language, 'myFriends.menu.write');
      case 'call':
        return translateMyFriends(language, 'myFriends.menu.call');
      case 'circle':
        return translateMyFriends(language, 'myFriends.menu.circle');
      case 'directions':
        return translateCircles(language, 'positions.card.directions');
      case 'battery':
        return translateBattery(language, 'battery.ask.action');
      case 'rename':
        return translateCircles(language, 'circles.rename.action');
      case 'block':
        return translateMyFriends(language, 'myFriends.menu.block');
    }
  };

  const openProfile = (face: 'actions' | null): void => {
    onClose();
    if (face === null && peekProfile(person.username)) return;
    navigate(href('userProfile', { username: person.username }, face === null ? undefined : { [PROFILE_FACE_PARAM]: face }));
  };

  const run = (item: FriendMenuItem): void => {
    switch (item) {
      case 'profile':
        return openProfile(null);
      case 'circle':
        return openProfile('actions');
      case 'write':
        onClose();
        return props.onWrite(person);
      case 'rename':
        onClose();
        return props.onRename(person);
      case 'block':
        onClose();
        return props.onBlock(person);
      case 'directions':
        if (shared !== undefined) window.open(directionsHref(shared), '_blank', 'noopener');
        return onClose();
      case 'call':
        setBusy('call');
        void startCallWithPerson({
          person: { id: person.id, name, avatar: person.avatar },
          media: 'audio',
          prime: primeTones,
          openDirect: async (participantId) => {
            const opened = await createDirectConversation(apiDeps, participantId);
            return opened.ok ? { ok: true, data: { id: opened.data.id } } : opened;
          },
          start: callActions.start,
        }).then((outcome) => {
          setBusy(null);
          if (outcome.ok) onClose();
          else props.announce(translate(language, 'keypad.call.failed'), 'error');
        });
        return;
      case 'battery':
        setBusy('battery');
        void readOwnBattery()
          .then((own) => askBatteryCharge({ deps: apiDeps, socket: null, userId: person.id, own }))
          .then((outcome) => {
            setBusy(null);
            props.announce(outcome === 'sent' ? translateBattery(language, 'battery.ask.sent', { name }) : translateBattery(language, ASK_NOTICE[outcome]), outcome === 'sent' ? 'neutral' : 'error');
            if (outcome === 'sent') onClose();
          });
        return;
    }
  };

  /* Les pastilles d'iOS (`FriendPreview.chips`) : le badge contour du kit, 28, une par donnée servie. */
  const pills = friendPreviewPillsOf({ language, distance: model.detail.distance, distanceFigure: distance?.figure, batteryLevel: battery?.level, listening });
  const glyphOf = (key: (typeof pills)[number]['key']): ReactNode => {
    if (key === 'distance') return <DistanceGlyph size={14} />;
    if (key === 'battery' && battery !== undefined) return <BatteryGlyph level={battery.level} tone={battery.tone} charging={battery.charging} width={18} />;
    return null;
  };
  const freshness = shared === undefined ? null : previewFreshnessOf(language, Date.parse(shared.updatedAt), props.now.getTime());
  const place = shared === undefined || !circlesReady ? null : translateCircles(language, `positions.card.${shared.precision}`);
  const said = [model.speech, place, freshness].filter((part): part is string => part !== null && part !== '').join(', ');

  return (
    <Sheet
      title={translateMyFriends(language, 'myFriends.preview.label', { name: model.name })}
      presentation="centered"
      bodyAs="div"
      dialogData={{ 'data-friend-preview': person.id }}
      {...(props.restoreFocusTo === null ? {} : { restoreFocusTo: props.restoreFocusTo })}
      onClose={onClose}
    >
      <div className="grid gap-4 px-4 pb-4">
        <div className="flex items-center gap-4" aria-label={said} role="group">
          <span className="relative grid shrink-0 place-items-center" style={{ margin: listening === undefined ? 0 : Math.ceil(orbitReach(FRIEND_PREVIEW_AVATAR)) + 1 }} aria-hidden="true">
            <RingedAvatar
              initials={initialsOf(model.name)}
              color={colorForName(model.name)}
              size={FRIEND_PREVIEW_AVATAR}
              presence={model.presence}
              ringRef={person.ring ?? null}
              {...(person.avatar === null ? {} : { src: person.avatar })}
              {...(model.circle === undefined ? {} : { circle: model.circle })}
              {...(battery === undefined ? {} : { battery })}
              {...(listening === undefined ? {} : { listening })}
              {...(model.mood === undefined ? {} : { mood: model.mood, moodStill: true })}
            />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5" aria-hidden="true">
            <span className="flex min-w-0 items-center gap-1.5 text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
              <span className="truncate">{model.name}</span>
              {model.flameDays === null ? null : <FriendFlame days={model.flameDays} />}
            </span>
            {person.username === '' ? null : (
              <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                @{person.username}
              </span>
            )}
            {freshness === null ? null : (
              <span data-friend-preview-line="" className="text-caption font-medium" style={{ color: 'var(--color-ios-ink-2)' }}>
                {freshness}
              </span>
            )}
          </span>
        </div>
        {pills.length === 0 ? null : (
          <ul className="flex flex-wrap gap-1.5" aria-hidden="true">
            {pills.map((pill) => {
              const glyph = glyphOf(pill.key);
              return (
                <li key={pill.key} data-friend-preview-pill={pill.key} className="inline-flex">
                  <MeeshyBadge content={{ label: pill.text }} {...(glyph === null ? {} : { leading: { glyph } })} surface="outline" tint="var(--color-ios-brand)" size={28} />
                </li>
              );
            })}
          </ul>
        )}
        <div data-friend-menu="" className="overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)', border: '1px solid var(--color-edge)' }}>
          {groups.map((group, groupIndex) => (
            <Fragment key={group.join('-')}>
              {groupIndex === 0 ? null : <div aria-hidden="true" style={{ height: 6, backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 12%, transparent)' }} />}
              {group.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-friend-menu-item={item}
                  disabled={busy !== null}
                  aria-busy={busy === item}
                  onClick={() => run(item)}
                  className="btn-press flex w-full items-center gap-3 px-4 text-start text-body focus-visible:outline-2 focus-visible:-outline-offset-2"
                  style={{ minHeight: 44, color: isDestructiveFriendMenuItem(item) ? 'var(--color-error)' : 'var(--color-ios-ink)' }}
                >
                  <span aria-hidden="true" className="grid w-5 shrink-0 place-items-center" style={{ color: isDestructiveFriendMenuItem(item) ? 'var(--color-error)' : 'var(--color-ios-ink-2)' }}>
                    <FriendMenuGlyph item={item} />
                  </span>
                  <span className="min-w-0 flex-1">{labelOf(item)}</span>
                  {item === 'circle' && model.circle !== undefined ? (
                    <span className="text-caption font-semibold" style={{ color: 'var(--color-ios-brand)' }}>
                      {relationLevelLabel(language, model.circle.level)}
                    </span>
                  ) : null}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

/**
 * Le glyphe de chaque geste, devant son nom comme dans le menu d'un avatar (`avatar-menu.tsx`) : ceux d'iOS
 * (`FriendPreviewCopy.symbol`) dans le jeu de glyphes du web. Décoratif : le nom dit le geste.
 */
function FriendMenuGlyph({ item }: { readonly item: FriendMenuItem }) {
  switch (item) {
    case 'profile':
      return <Glyph name="user" size={16} />;
    case 'write':
      return <DiscoverGlyph name="chatCircle" size={16} />;
    case 'call':
      return <Glyph name="phone" size={16} />;
    case 'circle':
      return <DiscoverGlyph name="circlesThree" size={16} />;
    case 'directions':
      return <GlyphSvg glyph={THREAD_MENU_GLYPHS.mapPin} size={16} />;
    case 'battery':
      return <BatteryGlyph level={50} tone="ok" charging={false} width={18} ink="currentColor" />;
    case 'rename':
      return <GlyphSvg glyph={ROW_MENU_GLYPHS.pencilSimple} size={16} />;
    case 'block':
      return <DiscoverGlyph name="handPalm" size={16} />;
  }
}

export default FriendPreview;
