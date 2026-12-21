import type { SharedLocationShareOrigin } from '@meeshy/shared/types/shared-location-constants';

/**
 * **D'OÙ VIENT LE GESTE DE PARTAGER** (#24087) : la notification d'une demande de position ouvre la fiche du
 * demandeur avec `?share=request`, et la feuille de partage s'y ouvre sur la position exacte
 * (`preselectedSharedLocationPrecision`). Sans ce paramètre, le partage est spontané. `public/sw-push.js` en
 * porte le jumeau.
 */
export const SHARE_ORIGIN_PARAM = 'share';
export const SHARE_ORIGIN_REQUEST = 'request';

export const shareOriginOf = (search: URLSearchParams): SharedLocationShareOrigin =>
  search.get(SHARE_ORIGIN_PARAM) === SHARE_ORIGIN_REQUEST ? 'request' : 'spontaneous';

export const shareOriginOfAddress = (): SharedLocationShareOrigin =>
  shareOriginOf(new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));
