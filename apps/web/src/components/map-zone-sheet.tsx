import { useQuery } from '@tanstack/react-query';

import { nearbyPublicationsQueryOptions, type NearbyDeps } from '@/lib/api/nearby-publications';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { zoneFrame, zonePublications, type MapZone, type PublicationRow } from '@/lib/map/publications';

import { PublicationRows } from './map-publications-list';
import { Sheet } from './sheet';

/**
 * **LA FEUILLE D'UNE ZONE** (#21598, #21599, iso `UnifiedMapZoneSheet` d'iOS) — toucher une zone de densité ou une
 * épingle de zone ouvre la liste de ses publications (posts, réels, stories), même pour une cellule servie sans
 * compte. Elle demande un cadre qui couvre la cellule, et ne liste que ce qui tombe DEDANS, du plus proche de son
 * centre au plus lointain ; la carte reste dessous.
 */
export function MapZoneSheet({
  language,
  zone,
  deps,
  preferredLanguages,
  onOpen,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly zone: MapZone;
  readonly deps: NearbyDeps;
  readonly preferredLanguages: readonly string[];
  readonly onOpen: (row: PublicationRow) => void;
  readonly onClose: () => void;
}) {
  const page = useQuery(nearbyPublicationsQueryOptions(deps, zoneFrame(zone)), appQueryClient);
  const rows = zonePublications(page.data ?? [], zone);
  return (
    <Sheet title={translateCircles(language, 'map.zone.title')} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-zone-sheet': '' }}>
      <div className="grid gap-2 overflow-y-auto px-4 pb-4">
        {rows.length > 0 ? (
          <PublicationRows language={language} rows={rows} preferredLanguages={preferredLanguages} onOpen={onOpen} />
        ) : page.isError ? (
          <p role="alert" className="text-body" style={{ color: 'var(--color-ink)' }}>
            {translateCircles(language, 'map.publications.failed')}
          </p>
        ) : page.isSuccess ? (
          <p className="text-body" style={{ color: 'var(--color-ink-muted)' }}>
            {translateCircles(language, 'map.zone.empty')}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
