import '@/styles/map-share-sheet.css';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';
import { createStore } from 'zustand/vanilla';

import { SECTION_RAIL_ALL, type SectionRailItem } from '@/lib/discover/section-rail';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { relationLevelIcon, relationLevelLabel } from '@/lib/relations/level-labels';
import type { ShareCandidate } from '@/lib/shared-locations/share-candidates';
import { shareWithMany, type ShareChoice } from '@/lib/shared-locations/share-many';
import { sharePickerOf, type ShareSection } from '@/lib/shared-locations/share-picker';
import { liveShareRecents, type ShareRecentsMemory } from '@/lib/shared-locations/share-recents';
import type { SharedLocationPointReplacement } from '@/lib/shared-locations/shared-location-point-replacement';
import { EMPTY_ROSTER, type SharedLocationRosterEntry } from '@/lib/shared-locations/shared-location-roster';
import type { SharedLocationSharingCenter, SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { authorInkStyle } from '@/lib/view/author-ink';
import { initialsOf } from '@/lib/view/conversation';
import { ProfileShareLocationRowView, ReplaceChosenPointSheet, replacePointMessage, SHARE_LOCATION_PROBLEM_KEY, ShareLocationChoiceSheet } from '@/routes/user-profile-share-location';

import { Avatar } from './avatar';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyButton } from './kit/meeshy-button';
import { MeeshyChipRow } from './kit/meeshy-chip-row';
import { MeeshyPersonRow } from './kit/meeshy-person-row';
import type { ViewerFace } from './map-self-card';
import { Sheet } from './sheet';

/**
 * **LA FEUILLE DE PARTAGE DE MA POSITION, PAR-DESSUS LA CARTE** (#21567, #22735) — une recherche (nom, identifiant),
 * un rail de puces à choix unique (Tout · Récents · Sang · Proches · Amis · Connaissances, `sharePickerOf`), puis
 * une liste à sélection multiple : chaque ligne porte l'avatar, le nom, l'identifiant et le cercle de la personne,
 * à sa couleur d'accent. « Partager ma position » ouvre le choix de la fiche (durée, précision), et l'envoi reste
 * celui du centre, une personne après l'autre ; la passerelle rejuge la loi à chaque envoi. Qui voit déjà ma
 * position garde sa ligne « … voit votre position · Arrêter ». Sans destinataire, l'hôte donne mes cercles d'Ami
 * au Sang (`shareCandidates`) : la feuille n'élargit jamais ce que la loi sert.
 *
 * LES RÉGLAGES DE MA POSITION (#21569, iso `UnifiedMapLocationSettingsSheet`) — ce qui part avec elle, les mêmes
 * sections que « Ce que je partage avec mes proches » de mon profil (`MeDeviceSections`), jamais redessinées,
 * chargées à la demande, sans quitter la carte.
 */

const CANDIDATE_AVATAR = 40;
const NAMES_SHOWN = 3;
const NO_SHARING = createStore<SharedLocationSharingState>(() => ({ roster: EMPTY_ROSTER, busy: false }));

const CHIP_TITLE_KEY = {
  blood: 'story.studio.audience.blood',
  close: 'story.studio.audience.close',
  friends: 'story.studio.audience.friends',
  acquaintances: 'story.studio.audience.acquaintances',
} as const satisfies Readonly<Record<Exclude<ShareSection, 'recents'>, string>>;

const chipTitle = (language: InterfaceLanguage, chip: SectionRailItem<ShareSection>): string => {
  if (chip === SECTION_RAIL_ALL) return translateCircles(language, 'map.share.rail.all');
  if (chip === 'recents') return translateCircles(language, 'map.share.rail.recents');
  return translate(language, CHIP_TITLE_KEY[chip]);
};

/** « Ada, Bob, Cyd et 2 autres personnes » : trois noms au plus, comme la question du point choisi. */
function namesPhrase(language: InterfaceLanguage, names: readonly string[]): string {
  const others = names.length - NAMES_SHOWN;
  const counted =
    others <= 0
      ? []
      : [translateCircles(language, new Intl.PluralRules(language).select(others) === 'one' ? 'shareLocation.replacePoint.others.one' : 'shareLocation.replacePoint.others.other', { count: String(others) })];
  return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format([...names.slice(0, NAMES_SHOWN), ...counted]);
}

function CandidateRow({
  language,
  candidate,
  face,
  entry,
  busy,
  selected,
  divider,
  onToggle,
  onStop,
}: {
  readonly language: InterfaceLanguage;
  readonly candidate: ShareCandidate;
  readonly face: ViewerFace;
  readonly entry: SharedLocationRosterEntry | null;
  readonly busy: boolean;
  /** `null` : la ligne ne se coche pas (aucun compte, ou la personne voit déjà ma position). */
  readonly selected: boolean | null;
  readonly divider: boolean;
  readonly onToggle: () => void;
  readonly onStop: () => void;
}) {
  const ring = useRingDesign(face.ring);
  const src = face.avatar ?? candidate.avatar;
  const circle = candidate.circle === undefined ? undefined : relationLevelLabel(language, candidate.circle);
  return (
    <li
      data-map-share-candidate={candidate.userId}
      className="map-share-person"
      style={authorInkStyle({ authorId: candidate.userId, name: candidate.name })}
    >
      <MeeshyPersonRow
        title={candidate.name}
        subtitle={candidate.handle === undefined ? undefined : `@${candidate.handle}`}
        levelLabel={circle}
        size="regular"
        divider={divider}
        {...(selected === null ? {} : { selection: { multiple: selected }, onPress: onToggle })}
        avatar={
          <Avatar
            initials={initialsOf(candidate.name)}
            color={authorAccentColor(candidate.userId, candidate.name)}
            size={CANDIDATE_AVATAR}
            name={candidate.name}
            ring={ring}
            redundant
            {...(src === undefined ? {} : { src })}
            {...(face.presence === undefined ? {} : { presence: face.presence })}
            {...(face.mood === undefined ? {} : { mood: face.mood, moodStill: true })}
          />
        }
        secondaryTrailing={
          candidate.circle === undefined || circle === undefined ? undefined : (
            <span data-map-share-circle={candidate.circle}>
              <MeeshyBadge content={{ label: circle }} leading={{ glyph: <span aria-hidden="true">{relationLevelIcon(candidate.circle)}</span> }} surface="outline" tint="var(--map-share-ink)" />
            </span>
          )
        }
        note={entry === null ? undefined : <ProfileShareLocationRowView language={language} name={candidate.name} entry={entry} busy={busy} onShare={onToggle} onStop={onStop} />}
      />
    </li>
  );
}

export function MapShareSheet({
  language,
  candidates,
  faceOf,
  sharing,
  recents,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly candidates: readonly ShareCandidate[];
  /** Le visage décoré de chacun (contour, présence, humeur), le même que dans « Qui me voit ». */
  readonly faceOf: (userId: string) => ViewerFace;
  readonly sharing?: SharedLocationSharingCenter | null;
  /** La mémoire de ceux à qui j'ai partagé ; par défaut, celle de l'appareil pour le compte connecté. */
  readonly recents?: ShareRecentsMemory;
  readonly onClose: () => void;
}) {
  const center = sharing === undefined ? sharedLocationSharingCenter() : sharing;
  const memory = useMemo(() => recents ?? liveShareRecents(), [recents]);
  const [recentIds, setRecentIds] = useState(() => memory.read());
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [requested, setRequested] = useState<SectionRailItem<ShareSection>>(SECTION_RAIL_ALL);
  const [chosen, setChosen] = useState<readonly string[]>(() => (candidates.length === 1 ? candidates.map((candidate) => candidate.userId) : []));
  const [choosing, setChoosing] = useState(false);
  const [replacing, setReplacing] = useState<{ readonly choice: ShareChoice; readonly asked: SharedLocationPointReplacement; readonly pending: readonly string[] } | null>(null);
  useStore(center?.store ?? NO_SHARING, (state) => state.roster);
  const busy = useStore(center?.store ?? NO_SHARING, (state) => state.busy);

  const picker = sharePickerOf({ candidates, recents: recentIds, requested, query });
  const entryOf = (userId: string): SharedLocationRosterEntry | null => center?.entry(userId) ?? null;
  const sendable = chosen.filter((userId) => entryOf(userId) === null && candidates.some((candidate) => candidate.userId === userId));
  const nameOf = (userId: string): string => candidates.find((candidate) => candidate.userId === userId)?.name ?? '';
  const searchable = candidates.length > 1;
  const action = translateCircles(language, 'shareLocation.action');

  const toggle = (userId: string): void => setChosen((current) => (current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]));
  const send = (userIds: readonly string[], choice: ShareChoice, answered?: SharedLocationPointReplacement): void => {
    if (center === null) return;
    void shareWithMany({ center, userIds, choice, ...(answered === undefined ? {} : { replacing: answered }) }).then((result) => {
      if (result.sent.length > 0) {
        memory.note(result.sent);
        setRecentIds(memory.read());
        setChosen((current) => current.filter((userId) => !result.sent.includes(userId)));
      }
      setNotice(result.problem === null ? '' : translateCircles(language, SHARE_LOCATION_PROBLEM_KEY[result.problem]));
      if (result.asked !== null) setReplacing({ choice, asked: result.asked, pending: result.pending });
    });
  };
  const stop = (userId: string): void =>
    void center?.stopSharing(userId).then((problem) => setNotice(problem === null ? '' : translateCircles(language, SHARE_LOCATION_PROBLEM_KEY[problem])));

  return (
    <Sheet
      title={translateCircles(language, 'map.share.title')}
      presentation="bottom"
      bodyAs="div"
      onClose={onClose}
      dialogData={{ 'data-map-share-sheet': '' }}
      {...(searchable
        ? { search: query, onSearchChange: setQuery, searchLabel: translateCircles(language, 'map.share.search'), searchPlaceholder: translateCircles(language, 'map.share.search') }
        : {})}
    >
      {picker.rail.items.length === 0 ? null : (
        <div className="shrink-0 px-4 pb-2">
          <MeeshyChipRow
            chips={picker.rail.items.map((chip) => ({ id: chip, title: chipTitle(language, chip), probe: { 'data-map-share-chip': chip } }))}
            selection={[picker.rail.selection]}
            label={translateCircles(language, 'map.share.rail.label')}
            surface="theme"
            data={{ 'data-map-share-rail': picker.rail.selection }}
            onChange={(next, tapped) => setRequested((next[0] ?? tapped) as SectionRailItem<ShareSection>)}
          />
        </div>
      )}
      {candidates.length === 0 ? (
        <p className="px-4 pb-4 text-body" style={{ color: 'var(--color-ink-muted)' }}>
          {translateCircles(language, 'map.share.empty')}
        </p>
      ) : picker.rows.length === 0 ? (
        <p role="status" data-map-share-no-match="" className="px-4 py-6 text-center text-caption" style={{ color: 'var(--color-ink-muted)' }}>
          {translateCircles(language, 'map.share.noMatch', { query: query.trim() })}
        </p>
      ) : (
        <ul data-map-share-list="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {picker.rows.map((candidate, index) => {
            const entry = entryOf(candidate.userId);
            return (
              <CandidateRow
                key={candidate.userId}
                language={language}
                candidate={candidate}
                face={faceOf(candidate.userId)}
                entry={entry}
                busy={busy}
                selected={center === null || entry !== null ? null : chosen.includes(candidate.userId)}
                divider={index < picker.rows.length - 1}
                onToggle={() => toggle(candidate.userId)}
                onStop={() => stop(candidate.userId)}
              />
            );
          })}
        </ul>
      )}
      {center === null || candidates.every((candidate) => entryOf(candidate.userId) !== null) ? null : (
        <div className="shrink-0 px-4 pt-3">
          <MeeshyButton
            title={sendable.length === 0 ? action : `${action} · ${sendable.length}`}
            kind="primary"
            width="fill"
            disabled={sendable.length === 0 || busy}
            onPress={() => setChoosing(true)}
            data={{ 'data-map-share-send': '' }}
          />
        </div>
      )}
      <p role="status" className="shrink-0 px-4 pt-2 text-caption empty:hidden" style={{ color: 'var(--color-ink-muted)' }}>
        {notice}
      </p>
      {choosing ? (
        <ShareLocationChoiceSheet
          language={language}
          name={namesPhrase(language, sendable.map(nameOf))}
          onClose={() => setChoosing(false)}
          onShare={(choice) => {
            setChoosing(false);
            send(sendable, choice);
          }}
        />
      ) : null}
      {replacing === null ? null : (
        <ReplaceChosenPointSheet
          language={language}
          message={replacePointMessage(language, replacing.asked, candidates.map((candidate) => ({ userId: candidate.userId, name: candidate.name })))}
          onKeep={() => setReplacing(null)}
          onConfirm={() => {
            setReplacing(null);
            send(replacing.pending, replacing.choice, replacing.asked);
          }}
        />
      )}
    </Sheet>
  );
}

const MeDeviceSections = lazy(() => import('./me-device-sections').then((m) => ({ default: m.MeDeviceSections })));

export function MapSelfSettingsSheet({ language, onClose }: { readonly language: InterfaceLanguage; readonly onClose: () => void }) {
  return (
    <Sheet title={translateCircles(language, 'map.self.settingsTitle')} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-self-settings-sheet': '' }}>
      <div className="grid gap-4 overflow-y-auto px-4 pb-4">
        <Suspense fallback={null}>
          <MeDeviceSections language={language} />
        </Suspense>
      </div>
    </Sheet>
  );
}
