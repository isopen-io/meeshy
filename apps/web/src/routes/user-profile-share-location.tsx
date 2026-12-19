import {
  preselectedSharedLocationPrecision,
  SHARED_LOCATION_DURATIONS_MINUTES,
  type SharedLocationDurationMinutes,
  type SharedLocationPrecision,
  type SharedLocationShareOrigin,
} from '@meeshy/shared/types/shared-location-constants';
import { memo, useState } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyButton } from '@/components/kit/meeshy-button';
import { Sheet } from '@/components/sheet';
import { apiDeps } from '@/lib/api/deps';
import { askWhereAreYou, type LocationAskOutcome } from '@/lib/api/location-ask';
import { appQueryClient } from '@/lib/api/query-client';
import { flattenFriendRequests, friendRequestsQueryKey, type FriendRequestsData, type PersonSummary } from '@/lib/api/friend-requests';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles, type CirclesCatalogKey } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { shareOriginOfAddress } from '@/lib/shared-locations/share-origin';
import { liveShareRecents, type ShareRecentsMemory } from '@/lib/shared-locations/share-recents';
import type { SharedLocationRosterEntry } from '@/lib/shared-locations/shared-location-roster';
import { pointReplacementOps, type SharedLocationPointReplacement } from '@/lib/shared-locations/shared-location-point-replacement';
import type { SharedLocationShareProblem, SharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { layerMotion } from '@/lib/view/dialog-exit';

import { BRAND, BRAND_SOFT, FOCUS, INK, INK_2 } from './user-profile-style';

/**
 * **PARTAGER MA POSITION DEPUIS LA FICHE D'UN AMI** (#18345, iso
 * `ProfileShareLocationRow.swift`) : la durée (1 h, 8 h) et ce que la personne voit
 * (la ville par défaut, le quartier, l'endroit exact) se choisissent dans une feuille,
 * puis la ligne dit « X voit votre position (…) jusqu'à HH:MM » et « Arrêter » d'un
 * geste, tant que ça dure.
 *
 * - **Offerte dès Ami** : l'hôte le sait par la relation ; la passerelle rejuge la loi à
 *   chaque envoi. La ligne RESTE tant qu'un partage court, même si le cercle est descendu
 *   sous Ami : « Arrêter » ne disparaît jamais avant le partage.
 * - La position ne se suit que tant que Meeshy est ouvert ; un onglet fermé laisse le
 *   terme serveur couper le partage.
 * - **« Tu es où ? »** (#23316) se pose à côté, dès Ami seulement : hors du cercle il est
 *   absent, même quand la ligne reste pour « Arrêter ».
 */

const PRECISIONS_SHOWN: readonly SharedLocationPrecision[] = ['city', 'neighborhood', 'exact'];
const SURFACE = BRAND_SOFT;
const DANGER = 'var(--color-error)';

const PRECISION_KEY = {
  exact: 'shareLocation.precision.exact',
  neighborhood: 'shareLocation.precision.neighborhood',
  city: 'shareLocation.precision.city',
} as const satisfies Readonly<Record<SharedLocationPrecision, CirclesCatalogKey>>;

const DURATION_KEY = { 60: 'shareLocation.oneHour', 480: 'shareLocation.eightHours' } as const satisfies Readonly<Record<SharedLocationDurationMinutes, CirclesCatalogKey>>;

export const SHARE_LOCATION_PROBLEM_KEY = {
  'location-denied': 'shareLocation.denied',
  'location-unavailable': 'shareLocation.unavailable',
  'withdrawal-pending': 'shareLocation.stopPending',
  offline: 'shareLocation.offline',
  unconfirmed: 'shareLocation.offline',
  'rate-limited': 'shareLocation.rateLimited',
  invalid: 'shareLocation.failed',
  'not-sharing': 'shareLocation.failed',
  unavailable: 'shareLocation.failed',
  'fixed-point': 'shareLocation.failed',
  'started-elsewhere': 'shareLocation.failed',
  failed: 'shareLocation.failed',
} as const satisfies Readonly<Record<SharedLocationShareProblem, CirclesCatalogKey>>;

const timeOf = (language: InterfaceLanguage, at: number): string => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(at);

export const ProfileShareLocationRowView = memo(function ProfileShareLocationRowView({
  language,
  name,
  entry,
  busy,
  onShare,
  onStop,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly entry: SharedLocationRosterEntry | null;
  readonly busy: boolean;
  readonly onShare: () => void;
  readonly onStop: () => void;
}) {
  if (entry === null) {
    return (
      <button
        type="button"
        data-share-location=""
        disabled={busy}
        aria-busy={busy}
        aria-label={translateCircles(language, 'shareLocation.action.a11y', { name })}
        onClick={onShare}
        className={`btn-press flex w-full items-center justify-center gap-2 rounded-card px-3.5 text-body font-semibold ${FOCUS}`}
        style={{ minHeight: 48, color: BRAND, backgroundColor: SURFACE, outlineColor: BRAND, opacity: busy ? 0.6 : 1 }}
      >
        <span aria-hidden="true">📍</span>
        {translateCircles(language, 'shareLocation.action')}
      </button>
    );
  }
  const precision = translateCircles(language, PRECISION_KEY[entry.precision]).toLocaleLowerCase(language);
  return (
    <div data-share-location-active="" className="flex items-center gap-3 rounded-card px-3.5 py-3" {...layerMotion(false, { backgroundColor: SURFACE })}>
      <span role="status" className="min-w-0 flex-1 text-body font-semibold" style={{ color: INK }}>
        <span aria-hidden="true">📍 </span>
        {translateCircles(language, 'shareLocation.active', { name, precision, time: timeOf(language, entry.until) })}
      </span>
      <button
        type="button"
        data-share-location-stop=""
        disabled={busy}
        aria-busy={busy}
        aria-label={translateCircles(language, 'shareLocation.stop.a11y', { name })}
        onClick={onStop}
        className={`btn-press grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold ${FOCUS}`}
        style={{ minHeight: 44, color: DANGER, border: `1.5px solid color-mix(in srgb, ${DANGER} 45%, transparent)`, outlineColor: DANGER }}
      >
        {translateCircles(language, 'shareLocation.stop')}
      </button>
    </div>
  );
});

function Choice<T extends string | number>({
  name,
  value,
  selected,
  label,
  onSelect,
}: {
  readonly name: string;
  readonly value: T;
  readonly selected: boolean;
  readonly label: string;
  readonly onSelect: (value: T) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-card px-3" style={{ minHeight: 44, color: INK }}>
      <input type="radio" name={name} value={String(value)} checked={selected} onChange={() => onSelect(value)} style={{ accentColor: BRAND }} />
      <span className="text-body">{label}</span>
    </label>
  );
}

/**
 * La feuille du choix : durée et précision. La ville est présélectionnée pour un partage spontané, la position
 * exacte en réponse à une demande (#24087) ; la personne voit le choix et valide elle-même.
 */
export function ShareLocationChoiceSheet({
  language,
  name,
  origin = 'spontaneous',
  onShare,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly origin?: SharedLocationShareOrigin;
  readonly onShare: (choice: { readonly precision: SharedLocationPrecision; readonly durationMinutes: SharedLocationDurationMinutes }) => void;
  readonly onClose: () => void;
}) {
  const [precision, setPrecision] = useState<SharedLocationPrecision>(preselectedSharedLocationPrecision(origin));
  const [durationMinutes, setDuration] = useState<SharedLocationDurationMinutes>(SHARED_LOCATION_DURATIONS_MINUTES[0]);
  return (
    <Sheet title={translateCircles(language, 'shareLocation.sheetTitle', { name })} presentation="bottom" bodyAs="div" closeLabel={translate(language, 'common.cancel')} onClose={onClose} dialogData={{ 'data-share-location-sheet': '' }}>
      <div className="grid gap-4 px-4 pb-4">
        <fieldset className="grid gap-1">
          <legend className="pb-1 text-caption font-semibold" style={{ color: INK_2 }}>
            {translateCircles(language, 'shareLocation.duration')}
          </legend>
          {SHARED_LOCATION_DURATIONS_MINUTES.map((minutes) => (
            <Choice key={minutes} name="share-location-duration" value={minutes} selected={durationMinutes === minutes} label={translateCircles(language, DURATION_KEY[minutes])} onSelect={setDuration} />
          ))}
        </fieldset>
        <fieldset className="grid gap-1">
          <legend className="pb-1 text-caption font-semibold" style={{ color: INK_2 }}>
            {translateCircles(language, 'shareLocation.precisionTitle')}
          </legend>
          {PRECISIONS_SHOWN.map((option) => (
            <Choice key={option} name="share-location-precision" value={option} selected={precision === option} label={translateCircles(language, PRECISION_KEY[option])} onSelect={setPrecision} />
          ))}
        </fieldset>
        <p className="text-caption" style={{ color: INK_2 }}>
          {translateCircles(language, 'shareLocation.explain', { name })} {translateCircles(language, 'shareLocation.refresh')}
        </p>
        <button
          type="button"
          data-share-location-confirm=""
          onClick={() => onShare({ precision, durationMinutes })}
          className={`btn-press grid place-items-center rounded-chip px-4 text-body font-bold ${FOCUS}`}
          style={{ minHeight: 48, color: 'var(--color-on-state)', backgroundColor: 'var(--ios-indigo-600)', outlineColor: BRAND }}
        >
          {translateCircles(language, 'shareLocation.confirm')}
        </button>
      </div>
    </Sheet>
  );
}

/**
 * « Montrer votre position réelle ? » (#20126, iso la confirmation de `ShareMyLocationSheet.swift`) : un autre appareil
 * montre un point choisi sur la carte, et partager d'ici le remplacerait chez tous ceux qui le voient — que le message
 * nomme (#20248). Rien n'est parti ; garder le point est le geste par défaut, en premier.
 */
export function ReplaceChosenPointSheet({
  language,
  message,
  onConfirm,
  onKeep,
}: {
  readonly language: InterfaceLanguage;
  readonly message: string;
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
}) {
  return (
    <Sheet title={translateCircles(language, 'shareLocation.replacePoint.title')} presentation="bottom" bodyAs="div" closeLabel={translate(language, 'common.cancel')} onClose={onKeep} dialogData={{ 'data-share-location-replace-point': '' }}>
      <div className="grid gap-3 px-4 pb-4">
        <p className="text-body" style={{ color: INK }}>
          {message}
        </p>
        <MeeshyButton
          title={translateCircles(language, 'shareLocation.replacePoint.keep')}
          kind="primary"
          width="fill"
          onPress={onKeep}
          data={{ 'data-share-location-keep-point': '' }}
        />
        <MeeshyButton
          title={translateCircles(language, 'shareLocation.replacePoint.confirm')}
          kind="tinted"
          width="fill"
          onPress={onConfirm}
          data={{ 'data-share-location-show-real': '' }}
        />
      </div>
    </Sheet>
  );
}

const ASK_NOTICE_KEY = {
  sent: 'locationAsk.sent',
  'too-soon': 'locationAsk.tooSoon',
  forbidden: 'locationAsk.forbidden',
  unavailable: 'locationAsk.unavailable',
  offline: 'locationAsk.offline',
  failed: 'locationAsk.failed',
} as const satisfies Readonly<Record<LocationAskOutcome, CirclesCatalogKey>>;

type AskWhereAreYou = (userId: string) => Promise<LocationAskOutcome>;

const liveAsk: AskWhereAreYou = (userId) => askWhereAreYou({ deps: apiDeps, userId });

/**
 * **« TU ES OÙ ? » À CÔTÉ DE « PARTAGER MA POSITION »** (#23316, iso #23315 et `LocationAskGestures.ask`) : la demande
 * se dit partie AU GESTE, à côté du bouton ; un refus de la passerelle (30 minutes par paire, sous Ami, indisponible)
 * remplace l'annonce et se dit par son nom. La ligne ne le rend que dès Ami : hors du cercle, il est absent.
 */
function LocationAskButton({ language, name, userId, ask }: { readonly language: InterfaceLanguage; readonly name: string; readonly userId: string; readonly ask: AskWhereAreYou }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<LocationAskOutcome | null>(null);
  const onAsk = (): void => {
    setBusy(true);
    setOutcome('sent');
    void ask(userId)
      .catch((): LocationAskOutcome => 'failed')
      .then((answer) => {
        setOutcome(answer);
        setBusy(false);
      });
  };
  const refused = outcome !== null && outcome !== 'sent';
  return (
    <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
      <button
        type="button"
        data-location-ask=""
        disabled={busy}
        aria-busy={busy}
        aria-label={translateCircles(language, 'locationAsk.action.a11y', { name })}
        onClick={onAsk}
        className={`btn-press flex w-full items-center justify-center gap-2 rounded-card px-3.5 text-body font-semibold ${FOCUS}`}
        style={{ minHeight: 48, color: BRAND, backgroundColor: SURFACE, outlineColor: BRAND }}
      >
        <span aria-hidden="true">🔎</span>
        {translateCircles(language, 'locationAsk.action')}
      </button>
      <span data-location-ask-notice={outcome ?? ''} role="status" className="px-1 text-caption" style={{ color: refused ? DANGER : INK_2 }}>
        {outcome === null ? '' : outcome === 'sent' ? translateCircles(language, ASK_NOTICE_KEY.sent, { name }) : translateCircles(language, ASK_NOTICE_KEY[outcome])}
      </span>
    </div>
  );
}

type ShareChoice = { readonly precision: SharedLocationPrecision; readonly durationMinutes: SharedLocationDurationMinutes };

type KnownPerson = { readonly userId: string; readonly name: string };

/** Les amis acceptés que cet appareil a déjà lus : de quoi nommer ceux qui voient le point choisi, sans aucune requête. */
const acceptedFriendsKnown = (): readonly KnownPerson[] =>
  flattenFriendRequests(appQueryClient.getQueryData<FriendRequestsData>(friendRequestsQueryKey('accepted'))).flatMap((request) =>
    [request.sender, request.receiver].flatMap((person) => (person === null ? [] : [{ userId: person.id, name: person.displayName ?? person.username }])),
  );

/** « chez Ada, Bob, Cyd et 2 autres personnes » : trois noms au plus (#20248, iso `ShareMyLocationCopy.replacePointMessage`). */
export function replacePointMessage(language: InterfaceLanguage, asked: SharedLocationPointReplacement, known: readonly KnownPerson[]): string {
  const { named, others } = pointReplacementOps.audience(asked, known);
  const counted = others === 0 ? [] : [translateCircles(language, new Intl.PluralRules(language).select(others) === 'one' ? 'shareLocation.replacePoint.others.one' : 'shareLocation.replacePoint.others.other', { count: String(others) })];
  const people = [...named, ...counted];
  if (people.length === 0) return translateCircles(language, 'shareLocation.replacePoint.message');
  return translateCircles(language, 'shareLocation.replacePoint.messageNamed', { names: new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(people) });
}

type RowProps = {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  /** Dès Ami : l'hôte le lit dans la relation. */
  readonly offered: boolean;
  readonly onNotice: (message: string) => void;
  /** Qui l'appareil sait nommer ; par défaut, les amis acceptés déjà lus. */
  readonly knownPeople?: () => readonly KnownPerson[];
  /** La mémoire de ceux à qui j'ai partagé (#22735) ; par défaut, celle de l'appareil pour le compte connecté. */
  readonly recents?: ShareRecentsMemory;
  /** « Tu es où ? » (#23316) ; par défaut, la demande à la passerelle. */
  readonly ask?: AskWhereAreYou;
  /** D'où l'on vient (#24087) ; par défaut, ce que l'adresse dit (`?share=request` : la notification d'une demande). */
  readonly origin?: SharedLocationShareOrigin;
};

/** `center` absent : aucun compte connecté, aucune ligne. */
export function ProfileShareLocationRow({ center = sharedLocationSharingCenter(), ...props }: RowProps & { readonly center?: SharedLocationSharingCenter | null }) {
  return center === null ? null : <LiveShareLocationRow {...props} center={center} />;
}

function LiveShareLocationRow({ language, person, offered, onNotice, center, knownPeople = acceptedFriendsKnown, recents = liveShareRecents(), ask = liveAsk, origin = shareOriginOfAddress() }: RowProps & { readonly center: SharedLocationSharingCenter }) {
  const ready = useCirclesCatalog(language);
  const [choosing, setChoosing] = useState(origin === 'request' && offered && center.entry(person.id) === null);
  const [replacing, setReplacing] = useState<{ readonly choice: ShareChoice; readonly asked: SharedLocationPointReplacement } | null>(null);
  useStore(center.store, (state) => state.roster);
  const busy = useStore(center.store, (state) => state.busy);
  if (!ready || !center.showsRow(person.id, offered)) return null;
  const name = person.displayName ?? person.username;
  const tell = (problem: SharedLocationShareProblem | null): void => {
    if (problem !== null) onNotice(translateCircles(language, SHARE_LOCATION_PROBLEM_KEY[problem]));
  };
  const share = (choice: ShareChoice, replacing?: SharedLocationPointReplacement): void =>
    void center.share({ userId: person.id, ...choice, ...(replacing === undefined ? {} : { replacing }) }).then((answer) => {
      if (answer === null) recents.note([person.id]);
      if (answer !== null && typeof answer === 'object') setReplacing({ choice, asked: answer.asked });
      else tell(answer);
    });
  return (
    <>
      <div data-profile-location-row="" className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-[2_1_14rem]">
          <ProfileShareLocationRowView
            language={language}
            name={name}
            entry={center.entry(person.id)}
            busy={busy}
            onShare={() => setChoosing(true)}
            onStop={() => void center.stopSharing(person.id).then(tell)}
          />
        </div>
        {offered ? <LocationAskButton language={language} name={name} userId={person.id} ask={ask} /> : null}
      </div>
      {choosing ? (
        <ShareLocationChoiceSheet
          language={language}
          name={name}
          origin={origin}
          onClose={() => setChoosing(false)}
          onShare={(choice) => {
            setChoosing(false);
            share(choice);
          }}
        />
      ) : null}
      {replacing !== null ? (
        <ReplaceChosenPointSheet
          language={language}
          message={replacePointMessage(language, replacing.asked, [{ userId: person.id, name }, ...knownPeople()])}
          onKeep={() => setReplacing(null)}
          onConfirm={() => {
            setReplacing(null);
            share(replacing.choice, replacing.asked);
          }}
        />
      ) : null}
    </>
  );
}
