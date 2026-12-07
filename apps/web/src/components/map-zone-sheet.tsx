import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';
import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { nearbyPublicationsQueryOptions, type NearbyDeps } from '@/lib/api/nearby-publications';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { formatDistance, zoneFrame, type MapZone, type PublicationKind } from '@/lib/map/publications';
import type { GeoPoint } from '@/lib/map/slippy';
import { resolveDistance, zonePeopleOrder, type UnifiedMapDistance } from '@/lib/map/unified-map-rules';
import { ZONE_TAB_CIRCLE, zoneHeadline, zonePublicationsFromMe, zoneTabs, type ZoneCircleTab, type ZoneTab, type ZonePublicationRow } from '@/lib/map/unified-map-zone';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { relationLevelLabel } from '@/lib/relations/level-labels';
import { initialsOf } from '@/lib/view/conversation';

import { Avatar } from './avatar';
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
const HEADLINE_KEY = { POST: 'map.zone.headline.POST', REEL: 'map.zone.headline.REEL', STORY: 'map.zone.headline.STORY' } as const satisfies Readonly<Record<PublicationKind, string>>;
const CIRCLE_TABS: readonly ZoneCircleTab[] = ['friends', 'close', 'blood'];
const AVATAR = 44;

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
}: {
  readonly language: InterfaceLanguage;
  readonly zone: MapZone;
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
  const headline = zoneHeadline(zone.cell, enabled);
  const personOf = (id: string): ZoneSheetPerson | undefined => people.find((person) => person.id === id);
  return (
    <Sheet title={translateCircles(language, 'map.zone.title')} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-zone-sheet': '' }}>
      <div className="grid gap-3 overflow-y-auto px-4 pb-4">
        <p data-map-zone-headline={headline.kind === 'mixed' ? 'mixed' : headline.of} className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateCircles(language, headline.kind === 'mixed' ? 'map.zone.headline.mixed' : HEADLINE_KEY[headline.of])}
        </p>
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
              const subtitle = [
                distanceFrom(language, resolveDistance({ from: center, to: person.point, precision: person.precision }), 'map.zone.fromZone', 'map.zone.fromZoneApprox'),
                distanceFrom(language, resolveDistance({ from: me, to: person.point, precision: person.precision }), 'map.zone.fromMe', 'map.zone.fromMeApprox'),
              ]
                .filter((part): part is string => part !== null)
                .join(' · ');
              return (
                <div role="listitem" key={id} data-map-zone-person={id}>
                  <MeeshyPersonRow
                    title={person.name}
                    subtitle={subtitle}
                    size="regular"
                    divider={index < ids.length - 1}
                    {...(person.circle === undefined ? {} : { levelLabel: relationLevelLabel(language, person.circle) })}
                    onPress={() => onPickPerson(id)}
                    avatar={<ZonePersonAvatar person={person} />}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
