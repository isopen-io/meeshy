import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { nearbyPublicationsQueryOptions, type NearbyDeps } from '@/lib/api/nearby-publications';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { MAP_DENSITY } from '@/lib/map/unified-map-chrome-law';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance, zoneFrame, zonePublications, type MapZone, type PublicationKind } from '@/lib/map/publications';
import type { GeoPoint } from '@/lib/map/slippy';
import { resolveDistance, zonePeopleOrder, type UnifiedMapDistance } from '@/lib/map/unified-map-rules';
import {
  ZONE_PANEL_WIDTH,
  ZONE_TAB_CIRCLE,
  zoneHeadline,
  zonePlaceName,
  zonePublicationsFromMe,
  zoneSheetTitle,
  zoneTabs,
  type ZoneCircleTab,
  type ZoneHeadline,
  type ZonePlacement,
  type ZoneSheetTitle,
  type ZoneTab,
  type ZonePublicationRow,
} from '@/lib/map/unified-map-zone';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelLabel } from '@/lib/relations/level-labels';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
import { Glyph, GlyphSvg } from './glyph';
import { UNIFIED_MAP_GLYPHS } from './glyphs-unified-map';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyPersonRow } from './kit/meeshy-person-row';
import { MeeshySegmented } from './kit/meeshy-segmented';
import { PublicationRows } from './map-publications-list';
import { Sheet } from './sheet';

/**
 * **LA FEUILLE D'UNE ZONE** (#21598, #22653, iso `UnifiedMapZoneSheet` d'iOS, vues P3 et P3 bis) — son intitulé
 * (« surtout des réels » ou une zone mêlée, jamais un compte), puis un choix : ses publications (celles qui tombent
 * DANS sa cellule, pour les types allumés, chacune avec sa distance à MOI), ou mes amis, mes proches, mon sang, de la
 * plus proche de la zone à la plus éloignée. Les onglets d'un cercle sans personne autour n'existent pas (#21420).
 * Toucher une publication l'ouvre ; toucher une personne la choisit et repasse côté amis. La carte reste dessous.
 *
 * Son titre nomme le lieu (#22714, iso `UnifiedMapPublicationCopy.zoneTitle(place:)`) : la ville que la passerelle sert
 * pour les publications de la cellule (`originCity`) — le web n'a pas de géocodage inverse ; sans ville servie, le type
 * dominant devient le titre, sinon « Dans cette zone ». Sur grand écran (`zonePlacement`), la feuille devient un
 * panneau de 360 à droite de la carte, qui reste manipulable.
 */

export type ZoneSheetPerson = {
  readonly id: string;
  readonly name: string;
  readonly avatar: string | undefined;
  readonly circle: RelationLevel | undefined;
  readonly precision: SharedLocationPrecision;
  readonly point: GeoPoint;
  readonly ringRef: ServedProfileDecorItem | null;
  /** Servie ou absente : jamais déduite d'ici. */
  readonly presence: UserPresenceStatus | undefined;
};

const TAB_KEY = { publications: 'map.zone.tab.publications', friends: 'map.zone.tab.friends', close: 'map.zone.tab.close', blood: 'map.zone.tab.blood' } as const satisfies Readonly<Record<ZoneTab, string>>;
const HEADLINE_KEY = { POST: 'map.zone.headline.POST', REEL: 'map.zone.headline.REEL', STORY: 'map.zone.headline.STORY', STATUS: 'map.zone.headline.STATUS' } as const satisfies Readonly<Record<PublicationKind, string>>;
const CIRCLE_TABS: readonly ZoneCircleTab[] = ['friends', 'close', 'blood'];
const AVATAR = MAP_DENSITY.rowAvatar;

function headlineText(language: InterfaceLanguage, headline: ZoneHeadline): string {
  return translateCircles(language, headline.kind === 'mixed' ? 'map.zone.headline.mixed' : HEADLINE_KEY[headline.of]);
}

function titleText(language: InterfaceLanguage, title: ZoneSheetTitle['title']): string {
  if (title.kind === 'place') return title.name;
  if (title.kind === 'headline') return headlineText(language, title.headline);
  return translateCircles(language, 'map.zone.title');
}

/**
 * Le panneau du grand écran (#22714, iso `UnifiedMapZoneSheet` en `.panel` d'iOS) : NON MODAL, à droite d'une carte
 * qui reste manipulable ; il prend le focus en s'ouvrant pour que le lecteur d'écran l'annonce, et Échap le referme.
 */
function ZonePanel({ language, title, onClose, children }: { readonly language: InterfaceLanguage; readonly title: string; readonly onClose: () => void; readonly children: ReactNode }) {
  const titleId = useId();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus(), []);
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-map-zone-sheet=""
      data-map-zone-placement="panel"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
      className="flex h-full shrink-0 flex-col overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2"
      style={{ width: ZONE_PANEL_WIDTH, backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)', borderInlineStart: '1px solid var(--color-border)' }}
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <h2 id={titleId} data-sheet-title="" className="min-w-0 flex-1 truncate text-title font-bold">
          {title}
        </h2>
        <MeeshyGlassButton size={MAP_DENSITY.chromeButton} tone="theme" label={translateCircles(language, 'map.zone.close')} glyph={<Glyph name="x" size={MAP_DENSITY.chromeGlyph} />} onPress={onClose} />
      </div>
      {children}
    </aside>
  );
}

function distanceFrom(language: InterfaceLanguage, distance: UnifiedMapDistance, exact: 'map.zone.fromZone' | 'map.zone.fromMe', approximate: 'map.zone.fromZoneApprox' | 'map.zone.fromMeApprox'): string | null {
  if (distance.kind === 'unknown') return null;
  return translateCircles(language, distance.kind === 'exact' ? exact : approximate, { distance: formatDistance(language, distance.meters) });
}

function ZonePersonAvatar({ person }: { readonly person: ZoneSheetPerson }) {
  const ring = useRingDesign(person.ringRef);
  return (
    <Avatar
      ring={ring}
      initials={initialsOf(person.name)}
      color="var(--color-brand)"
      size={AVATAR}
      name={person.name}
      redundant
      {...(person.avatar === undefined ? {} : { src: person.avatar })}
      {...(person.presence === undefined ? {} : { presence: person.presence })}
    />
  );
}

export function MapZoneSheet({
  language,
  zone,
  deps,
  preferredLanguages,
  enabled,
  me,
  people,
  onOpen,
  onPickPerson,
  onClose,
  placement = 'sheet',
}: {
  readonly language: InterfaceLanguage;
  readonly zone: MapZone;
  /** Une feuille par-dessus la carte, ou un panneau à côté d'elle sur grand écran (`zonePlacement`, #22714). */
  readonly placement?: ZonePlacement;
  readonly deps: NearbyDeps;
  readonly preferredLanguages: readonly string[];
  /** Les types allumés par les puces : la zone ne liste que les leurs. */
  readonly enabled: ReadonlySet<PublicationKind>;
  /** Ma position : les distances se disent depuis moi ; sans elle, aucune. */
  readonly me: GeoPoint | null;
  /** Les personnes localisées, telles que servies. */
  readonly people: readonly ZoneSheetPerson[];
  readonly onOpen: (row: ZonePublicationRow) => void;
  readonly onPickPerson: (userId: string) => void;
  readonly onClose: () => void;
}) {
  const [tab, setTab] = useState<ZoneTab>('publications');
  const page = useQuery(nearbyPublicationsQueryOptions(deps, zoneFrame(zone)), appQueryClient);
  const rows = zonePublicationsFromMe({ publications: page.data ?? [], zone, me, enabled });
  const center = { latitude: zone.cell.cellLat, longitude: zone.cell.cellLng };
  const located = people.map((person) => ({ id: person.id, circle: person.circle, point: person.point }));
  const byTab = Object.fromEntries(CIRCLE_TABS.map((circleTab) => [circleTab, zonePeopleOrder({ people: located, zone: center, circle: ZONE_TAB_CIRCLE[circleTab] })])) as Readonly<Record<ZoneCircleTab, readonly string[]>>;
  const tabs = zoneTabs(byTab);
  const shown: ZoneTab = tabs.includes(tab) ? tab : 'publications';
  const heading = zoneSheetTitle({ place: zonePlaceName(zonePublications(page.data ?? [], zone)), headline: zoneHeadline(zone.cell, enabled) });
  const title = titleText(language, heading.title);
  const personOf = (id: string): ZoneSheetPerson | undefined => people.find((person) => person.id === id);
  const body = (
    <div className="grid gap-3 overflow-y-auto px-4 pb-4">
      {heading.subtitle === null ? null : (
        <p data-map-zone-headline={heading.subtitle.kind === 'mixed' ? 'mixed' : heading.subtitle.of} className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
          {headlineText(language, heading.subtitle)}
        </p>
      )}
      {tabs.length > 1 ? (
        <MeeshySegmented
          label={translateCircles(language, 'map.zone.title')}
          value={shown}
          onChange={setTab}
          role="tabs"
          tone="theme"
          options={tabs.map((option) => ({ id: option, title: translateCircles(language, TAB_KEY[option]), marker: { name: 'data-map-zone-tab', value: option } }))}
        />
      ) : null}
      {shown === 'publications' ? (
        rows.length > 0 ? (
          <PublicationRows language={language} rows={rows} preferredLanguages={preferredLanguages} onOpen={onOpen} />
        ) : page.isError ? (
          <p role="alert" className="text-body" style={{ color: 'var(--color-ink)' }}>
            {translateCircles(language, 'map.publications.failed')}
          </p>
        ) : null
      ) : (
        <div role="list" className="grid">
          {byTab[shown].map((id, index, ids) => {
            const person = personOf(id);
            if (person === undefined) return null;
            const fromZone = distanceFrom(language, resolveDistance({ from: center, to: person.point, precision: person.precision }), 'map.zone.fromZone', 'map.zone.fromZoneApprox');
            const mine = resolveDistance({ from: me, to: person.point, precision: person.precision });
            const fromMe = distanceFrom(language, mine, 'map.zone.fromMe', 'map.zone.fromMeApprox');
            const level = person.circle === undefined ? undefined : relationLevelLabel(language, person.circle);
            const spoken = [person.name, level, fromZone, fromMe].filter((part): part is string => part !== null && part !== undefined).join(', ');
            return (
              <div role="listitem" key={id} data-map-zone-person={id}>
                <MeeshyPersonRow
                  title={person.name}
                  {...(fromZone === null ? {} : { subtitle: fromZone })}
                  label={spoken}
                  size="compact"
                  divider={index < ids.length - 1}
                  {...(mine.kind === 'unknown'
                    ? {}
                    : {
                        trailing: (
                          <span data-map-zone-person-distance="" aria-hidden="true" className="pointer-events-none inline-flex items-center gap-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
                            <GlyphSvg glyph={UNIFIED_MAP_GLYPHS.navigationArrow} size={14} />
                            {mine.kind === 'approximate' ? '≈ ' : ''}
                            {formatDistance(language, mine.meters)}
                          </span>
                        ),
                      })}
                  onPress={() => onPickPerson(id)}
                  avatar={<ZonePersonAvatar person={person} />}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
  if (placement === 'panel') {
    return (
      <ZonePanel language={language} title={title} onClose={onClose}>
        {body}
      </ZonePanel>
    );
  }
  return (
    <Sheet title={title} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-zone-sheet': '', 'data-map-zone-placement': 'sheet' }}>
      {body}
    </Sheet>
  );
}
