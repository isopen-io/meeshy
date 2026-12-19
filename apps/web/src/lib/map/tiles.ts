import type { MapStyle } from './unified-map-rules';

/**
 * **LES FONDS DE LA CARTE** (#22651, miroir de `SlippyMap.tileUrl` d'Android) — le plan, tuiles OpenStreetMap ;
 * le satellite, l'imagerie Esri World_Imagery (ligne avant colonne dans son adresse). Aucune clé, aucun SDK. Le relief
 * attend sa source (#22660) : tant qu'elle n'est pas décidée, il n'est pas offert, et s'il était demandé il peindrait
 * le plan plutôt qu'une source inventée.
 */
export type TileAddress = { readonly z: number; readonly x: number; readonly y: number };

/** La mention exigée par le fournisseur de l'imagerie : un nom propre, pas un libellé traduit. */
export const ESRI_ATTRIBUTION = '© Esri, Maxar';

export const tileUrlOf = (style: MapStyle, tile: TileAddress): string =>
  style === 'satellite'
    ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`
    : `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`;
