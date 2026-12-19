import { E2EE_LIVE_LOCATION_POINT_VERSION_BYTE } from '@meeshy/shared/types/e2ee-live-location-relay';

/**
 * Un corps qui a la FORME d'un point scellé par Sender Key (#24660) : l'octet de
 * version d'un `SenderKeyMessage` puis 621 octets, la taille mesurée d'un clair
 * rempli à 512 octets. La forme réelle est confrontée à libsignal par
 * `libsignal-sender-key-point.test.ts`.
 */
export const SEALED_POINT = Buffer.from([
  E2EE_LIVE_LOCATION_POINT_VERSION_BYTE,
  ...Array.from({ length: 621 }, (_, index) => (index * 37) % 256),
]).toString('base64');
