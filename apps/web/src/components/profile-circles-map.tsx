import { useStore } from 'zustand/react';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';

import { Avatar } from '@/components/avatar';
import { PROFILE_WHERE_HERO_HEIGHT, ProfileWhereHero } from '@/components/profile-where-hero';
import { appQueryClient } from '@/lib/api/query-client';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { spreadPins } from '@/lib/map/fan';
import { fitView, screenPoint, type MapView } from '@/lib/map/slippy';
import { knownPersonByIdInConversations, servedPresenceSnapshotByIdInConversations } from '@/lib/profile/known-people-cache';
import { positionCardOf } from '@/lib/shared-locations/position-card';
import type { SharedLocationsStoreApi } from '@/lib/shared-locations/shared-locations-live';
import { initialsOf } from '@/lib/view/conversation';
import { href, navigate } from '@/routes/route-table';

/**
 * **LA CARTE DES CERCLES, SUR LA FICHE D'UN SANG SANS POSITION** (#20533) — le bloc garde sa place et montre les
 * positions que mes AUTRES liens me partagent, telles que servies ; un toucher ouvre la carte. Personne ne partage ⇒ rien :
 * jamais une carte vide, et rien ne dit que la personne ne partage pas.
 */

const PIN_SIZE = 36;
const PIN_GAP = PIN_SIZE + 4;
/** Ce qu'une fiche de téléphone montre à coup sûr, voile du titre et demi-épingle déduits. */
const SAFE = { width: 280, height: PROFILE_WHERE_HERO_HEIGHT - 80 } as const;

export function ProfileCirclesMap({ language, store, now }: { readonly language: InterfaceLanguage; readonly store: SharedLocationsStoreApi; readonly now: () => number }) {
  const byUser = useStore(store, (state) => state.byUser);
  const at = now();
  const locations = Object.values(byUser).filter((location) => positionCardOf({ location, now: at }) !== null);
  const view: MapView = { ...fitView(locations, SAFE), ...SAFE };
  const spots = spreadPins(locations.map((location) => ({ id: location.userId, ...screenPoint(location, view) })), PIN_GAP);
  if (locations.length === 0) return null;
  return (
    <div data-circles-map="">
      <ProfileWhereHero
        point={view.center}
        precision="city"
        radiusMeters={0}
        zoom={view.zoom}
        title={translateCircles(language, 'positions.title')}
        caption=""
        label={translateCircles(language, 'positions.map.a11y')}
        attribution={translateCircles(language, 'positions.attribution')}
        pin={
          <span className="relative block size-0">
            {locations.map(({ userId }) => {
              const spot = spots.get(userId);
              if (spot === undefined) return null;
              const person = knownPersonByIdInConversations(appQueryClient, userId);
              const name = person === null ? translateCircles(language, 'positions.someone') : (person.displayName ?? person.username);
              const presence = servedPresenceSnapshotByIdInConversations(appQueryClient, userId)?.status;
              return (
                <span key={userId} data-circles-map-pin="" className="absolute" style={{ left: spot.x - SAFE.width / 2 - PIN_SIZE / 2, top: spot.y - SAFE.height / 2 - PIN_SIZE / 2 }}>
                  <Avatar initials={initialsOf(name)} color={colorForName(name)} size={PIN_SIZE} name={name} redundant {...(presence === undefined ? {} : { presence })} {...(person?.avatar == null ? {} : { src: person.avatar })} />
                </span>
              );
            })}
          </span>
        }
        onOpen={() => navigate(href('sharedLocations'))}
      />
    </div>
  );
}
