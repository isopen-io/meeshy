import { useEffect, useState } from 'react';
import { getUserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import type { PublicProfileView } from '@/lib/api/public-profile';
import type { SharedLocation } from '@/lib/api/shared-locations';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { GeoBbox, MapSize, MapView } from '@/lib/map/slippy';
import { initialsOf } from '@/lib/view/conversation';

import type { SharedLocationPerson } from './shared-locations-map-view';

/**
 * **CE QUE L'HÔTE DE LA CARTE EMPRUNTE** (#16984, #22651) — les petites mécaniques de `shared-locations-map.tsx`,
 * sorties pour que l'hôte ne tienne que l'assemblage : la taille MESURÉE de la scène plein écran, le calme d'une valeur
 * qui bouge, le visage d'une fiche publique, le cadrage sur une personne.
 */

export const DEFAULT_SIZE: MapSize = { width: 360, height: 480 };

export const personOfProfile = (view: PublicProfileView, now: number): SharedLocationPerson => {
  const name = view.profile.displayName ?? view.profile.username;
  const presence =
    view.presence === null
      ? undefined
      : getUserPresenceStatus({ isOnline: view.presence.isOnline, ...(view.presence.lastActiveAt === null ? {} : { lastActiveAt: view.presence.lastActiveAt }) }, now);
  const lastActiveAt = view.presence?.lastActiveAt ?? null;
  return { name, initials: initialsOf(name), avatar: view.profile.avatar ?? undefined, handle: view.profile.username, presence, ...(lastActiveAt === null ? {} : { lastActiveAt }) };
};

export const bboxOfQuery = (query: string): GeoBbox => {
  const [minLongitude = -180, minLatitude = -90, maxLongitude = 180, maxLatitude = 90] = query.split(',').map(Number);
  return { minLongitude, minLatitude, maxLongitude, maxLatitude };
};

/**
 * La taille de la scène, mesurée sur le nœud lui-même (réf. de rappel : le nœud change quand le catalogue arrive, et
 * un observateur posé sur l'ancien ne verrait jamais la scène plein écran). `null` tant qu'aucune taille lisible.
 */
export function useMeasuredSize(): { readonly ref: (node: HTMLElement | null) => void; readonly size: MapSize | null } {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<MapSize | null>(null);
  useEffect(() => {
    if (node === null) return undefined;
    const read = (): void => {
      const width = Math.round(node.clientWidth);
      const height = Math.round(node.clientHeight);
      setSize((current) => (width <= 0 || height <= 0 ? null : current !== null && current.width === width && current.height === height ? current : { width, height }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, size };
}

/** Une valeur PRIMITIVE : un objet neuf à chaque rendu relancerait le minuteur sans fin. */
export function useCalm<T extends string | number>(value: T, ms: number): T {
  const [calm, setCalm] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setCalm(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return calm;
}

/** Le zoom suit la précision accordée : l'endroit exact se voit de près, une ville de plus haut. */
const FOCUS_ZOOM = { exact: 15, neighborhood: 13, city: 10 } as const satisfies Readonly<Record<SharedLocation['precision'], number>>;

export const focusOn = (location: SharedLocation): Pick<MapView, 'center' | 'zoom'> => ({ center: { latitude: location.latitude, longitude: location.longitude }, zoom: FOCUS_ZOOM[location.precision] });

export const timeFormatter = (language: InterfaceLanguage) => {
  const format = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
  return (iso: string): string => format.format(new Date(iso));
};
