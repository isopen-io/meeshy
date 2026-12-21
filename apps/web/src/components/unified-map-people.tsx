import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { askBatteryCharge, readOwnBattery } from '@/lib/api/battery-ask';
import { askRelationCheck, type RelationCheckAskOutcome } from '@/lib/api/relation-check';
import { createDirectConversation } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import type { BringDeps } from '@/lib/bring/bring-api';
import { requestSharedLocation, type SharedLocation, type SharedLocationDeps, type SharedLocationRequestOutcome } from '@/lib/api/shared-locations';
import { useBatteryBadge } from '@/lib/battery/use-battery';
import { useCallAvailabilityState } from '@/lib/call-availability/use-call-availability';
import { callActions } from '@/lib/calls/call-actions';
import { startCallWithPerson } from '@/lib/calls/call-starter';
import { primeTones } from '@/lib/calls/call-tones';
import { useCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { useStepsCatalog } from '@/lib/i18n-steps-catalog';
import { useUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { GeoPoint } from '@/lib/map/slippy';
import { bringOffered, cardOverflow, cardSignalsOpen, type CardOverflow } from '@/lib/map/unified-map-people';
import { circleOpens, offeredPersonActions, resolveDistance, type RailDirection } from '@/lib/map/unified-map-rules';
import type { ServedVitals } from '@/lib/map/unified-map-vitals';
import { useListeningBand } from '@/lib/now-playing/listening-band';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';
import { useStepsState } from '@/lib/steps/use-steps';
import { useUnwellState } from '@/lib/unwell/use-unwell';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { directionsHref } from '@/lib/shared-locations/position-card';
import { bringStore } from '@/lib/bring/bring-live';
import { href, navigate } from '@/routes/route-table';
import { bringAvailabilityQueryOptions, BringSendConfirm, usePersonBring } from '@/routes/user-profile-bring';

import type { SharedLocationsMapTalkie } from './shared-locations-map-view';
import { UnifiedMapPersonCard, type PersonCardHandlers, type PersonCardModel } from './unified-map-person-card';

/**
 * **LES PERSONNES DE LA CARTE, LEURS GESTES** (#22652) — ce que l'hôte de la carte unifiée confie à ce module : le
 * modèle de chaque fiche (distance calculée sur l'appareil, actions et ⋯ ouverts par le cercle servi, signaux lus
 * dans leurs caches tels que servis) et l'effet de chaque geste, avec les briques du profil (appel, direct, talkie,
 * Bring, « Tu as la charge ? ») — jamais une seconde implémentation.
 */

const REQUEST_NOTICE = {
  sent: 'map.request.sent',
  'too-soon': 'map.request.tooSoon',
  forbidden: 'map.request.forbidden',
  offline: 'map.request.failed',
  failed: 'map.request.failed',
} as const satisfies Readonly<Record<SharedLocationRequestOutcome, string>>;

const CHECK_NOTICE = {
  sent: 'map.request.sent',
  'too-soon': 'map.check.tooSoon',
  forbidden: 'map.check.forbidden',
  unavailable: 'locationAsk.unavailable',
  offline: 'locationAsk.offline',
  failed: 'locationAsk.failed',
} as const satisfies Readonly<Record<RelationCheckAskOutcome, string>>;

/** L'issue de « Tu vas bien ? » / « Dispo pour un appel ? » (#25271) : « déjà demandé » n'est pas un échec. */
export function checkNotice(language: InterfaceLanguage, outcome: RelationCheckAskOutcome, name: string): string {
  const key = CHECK_NOTICE[outcome];
  return key === 'map.request.sent' ? translateCircles(language, key, { name }) : translateCircles(language, key);
}

/**
 * Sa vie servie, lue dans SES caches (`enabled: false` : aucune requête de plus, #25271) ; un signal ne se remet à la
 * fiche que son catalogue chargé, et seulement sous le cercle qui l'ouvre — un catalogue n'est jamais téléchargé pour
 * un signal fermé.
 */
function useServedVitals({ language, userId, circle, presence, lastActiveAt }: { readonly language: InterfaceLanguage; readonly userId: string; readonly circle: RelationLevel | undefined; readonly presence: UserPresenceStatus | undefined; readonly lastActiveAt: string | undefined }): ServedVitals {
  const now = Math.max(useMinuteClock(), Date.now());
  const unwell = useUnwellState(userId, now);
  const call = useCallAvailabilityState(userId, now);
  const activity = useStepsState(userId, now);
  const unwellShown = circleOpens(circle, 'health.unwell') && unwell !== null;
  const callShown = circleOpens(circle, 'presence.callAvailability') && call !== null;
  const stepsShown = circleOpens(circle, 'health.activity') && activity !== null;
  const unwellReady = useUnwellCatalog(language, unwellShown);
  const callReady = useCallAvailabilityCatalog(language, callShown);
  const stepsReady = useStepsCatalog(language, stepsShown);
  return {
    unwell: unwellShown && unwellReady ? unwell : null,
    callAvailability: callShown && callReady ? call : null,
    activity: stepsShown && stepsReady ? activity : null,
    presence,
    lastActiveAt: lastActiveAt ?? null,
  };
}

export function requestNotice(language: InterfaceLanguage, outcome: SharedLocationRequestOutcome, name: string): string {
  const key = REQUEST_NOTICE[outcome];
  return key === 'map.request.sent' || key === 'map.request.tooSoon' ? translateCircles(language, key, { name }) : translateCircles(language, key);
}

/** La fiche d'une personne, avec ses signaux servis (batterie, écoute) — seulement ceux que son cercle ouvre. */
export function usePersonCardModel({
  language,
  location,
  name,
  avatar,
  circle,
  me,
  offline,
  shareOffered,
  ringRef = null,
  presence,
  lastActiveAt,
  mood,
  storyRing,
  handle,
  bringDeps = apiDeps,
}: {
  readonly language: InterfaceLanguage;
  readonly location: SharedLocation;
  readonly name: string;
  readonly avatar: string | undefined;
  readonly circle: RelationLevel | undefined;
  readonly me: GeoPoint | null;
  readonly offline: boolean;
  /** Le verdict servi de la paire ouvre le partage de MA position vers elle ; sans lui, rien n'est offert. */
  readonly shareOffered: boolean;
  /** Le contour servi de son avatar (#10946). */
  readonly ringRef?: ServedProfileDecorItem | null;
  /** Sa présence, servie ou absente : jamais déduite d'ici. */
  readonly presence?: UserPresenceStatus | undefined;
  /** La date de sa dernière activité, telle que servie : « vu il y a … » ne se dit que d'elle (#25271). */
  readonly lastActiveAt?: string | undefined;
  /** Son humeur publiée, telle que servie. */
  readonly mood?: string | undefined;
  /** Sa story : l'anneau de l'avatar, qui l'ouvre. */
  readonly storyRing?: AuthorStoryRing | undefined;
  /** Son pseudo, quand l'annuaire le connaît. */
  readonly handle?: string | undefined;
  /** Le port de `GET /bring/:userId` : la disponibilité que la passerelle décide (#22711) ; celui de l'app par défaut. */
  readonly bringDeps?: BringDeps;
}): PersonCardModel {
  const opens = cardSignalsOpen(circle);
  const battery = useBatteryBadge(location.userId, language);
  const listening = useListeningBand(location.userId, language);
  const asksBring = !offline && circleOpens(circle, 'bring');
  const availability = useQuery({ ...bringAvailabilityQueryOptions(bringDeps, location.userId), enabled: asksBring }, appQueryClient);
  const ringing = useStore(bringStore, (state) => state.outgoing[location.userId] !== undefined);
  const vitals = useServedVitals({ language, userId: location.userId, circle, presence, lastActiveAt });
  return {
    id: location.userId,
    name,
    avatar,
    presence,
    circle,
    precision: location.precision,
    updatedAt: location.updatedAt,
    expiresAt: location.expiresAt,
    motion: location.motion,
    ...(location.arrival === undefined ? {} : { arrival: location.arrival }),
    distance: resolveDistance({ from: me, to: location, precision: location.precision }),
    directions: directionsHref(location),
    actions: offeredPersonActions({ circle, offline, bringAvailable: asksBring && bringOffered({ availability: availability.data ?? null, ringing }) }),
    overflow: cardOverflow({ circle, offline, sharesMineByDefault: !shareOffered, canAskExtend: true }),
    battery: opens.battery ? battery : undefined,
    listening: opens.listening ? listening : undefined,
    ringRef,
    bringAvailability: availability.data ?? null,
    vitals,
    ...(mood === undefined || mood === '' ? {} : { mood }),
    ...(storyRing === undefined ? {} : { storyRing }),
    ...(handle === undefined ? {} : { handle }),
  };
}

/** Le Bring d'une personne : la confirmation d'abord, puis l'envoi ; son issue se dit, le hook du profil la tient. */
export function UnifiedMapBringFlow({
  language,
  personId,
  name,
  onNotice,
  onDone,
  deps = apiDeps,
}: {
  readonly language: InterfaceLanguage;
  readonly personId: string;
  readonly name: string;
  readonly onNotice: (text: string) => void;
  readonly onDone: () => void;
  /** Le même port que la fiche : l'envoi met à jour la disponibilité qu'elle lit. */
  readonly deps?: BringDeps;
}) {
  const bring = usePersonBring({ language, personId, name, offered: true, onNotice, store: bringStore, deps });
  return (
    <BringSendConfirm
      language={language}
      name={name}
      onConfirm={() => {
        void bring.send().then(onDone);
      }}
      onCancel={onDone}
    />
  );
}

/** Les gestes d'une fiche : chacun emprunte la brique du profil qui le fait déjà. */
export function cardHandlers({
  language,
  location,
  name,
  avatar,
  deps,
  talkie,
  announce,
  onBring,
  onShareMine,
  onAuthorizeLocation,
  onStep,
  onDismiss,
}: {
  readonly language: InterfaceLanguage;
  readonly location: SharedLocation;
  readonly name: string;
  readonly avatar: string | undefined;
  readonly deps: SharedLocationDeps;
  readonly talkie: SharedLocationsMapTalkie | undefined;
  readonly announce: (text: string) => void;
  readonly onBring: () => void;
  readonly onShareMine: () => void;
  readonly onAuthorizeLocation: () => void;
  readonly onStep: (direction: RailDirection) => void;
  readonly onDismiss: () => void;
}): PersonCardHandlers {
  const userId = location.userId;
  const overflow = (item: CardOverflow): void => {
    if (item === 'shareMine') return onShareMine();
    if (item === 'askExtend') {
      void requestSharedLocation({ deps, userId, kind: 'extend' }).then((outcome) => announce(requestNotice(language, outcome, name)));
      return;
    }
    if (item === 'askWellbeing' || item === 'askCall') {
      void askRelationCheck({ deps, userId, kind: item === 'askWellbeing' ? 'wellbeing' : 'call' }).then((outcome) => announce(checkNotice(language, outcome, name)));
      return;
    }
    void readOwnBattery()
      .then((own) => askBatteryCharge({ deps: apiDeps, socket: null, userId, own }))
      .then((outcome) => announce(outcome === 'sent' ? translateCircles(language, 'map.battery.sent', { name }) : translateCircles(language, 'map.battery.failed')));
  };
  const offered = talkie !== undefined && (talkie.offers?.(userId) ?? true);
  return {
    onCall: () => {
      void startCallWithPerson({
        person: { id: userId, name, avatar: avatar ?? null },
        media: 'audio',
        prime: primeTones,
        openDirect: async (participantId) => {
          const opened = await createDirectConversation(apiDeps, participantId);
          return opened.ok ? { ok: true, data: { id: opened.data.id } } : opened;
        },
        start: callActions.start,
      }).then((outcome) => {
        if (!outcome.ok) announce(translate(language, 'keypad.call.failed'));
      });
    },
    onWrite: () => {
      void createDirectConversation(apiDeps, userId).then((result) => {
        if (result.ok) navigate(href('thread', { conversation: result.data.id }));
        else announce(translate(language, 'discover.announce.messageFailed'));
      });
    },
    talkie: offered ? { press: () => talkie.press(userId, 'talkie'), release: () => talkie.release() } : undefined,
    onBring,
    onOverflow: overflow,
    onAuthorizeLocation,
    onStep,
    onDismiss,
  };
}

/** Une fiche montée dans la rangée : son modèle lit les signaux servis de SA personne. */
export function UnifiedMapHostedCard({ now, handlers, talking = false, ...input }: Parameters<typeof usePersonCardModel>[0] & { readonly now: number; readonly handlers: PersonCardHandlers; readonly talking?: boolean }) {
  const model = usePersonCardModel(input);
  return <UnifiedMapPersonCard language={input.language} model={model} now={now} handlers={handlers} talking={talking} />;
}
