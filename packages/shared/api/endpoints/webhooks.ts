/**
 * Les adresses du groupe `webhooks` du catalogue d'API Meeshy — GÉNÉRÉ, ne pas éditer à la main.
 *
 * Source : services/gateway/route-manifest.json. Régénérer après tout changement de route :
 *
 *   cd packages/shared && npm run api-endpoints:generate
 *
 * S'importe en espace de noms, ce qui laisse le bundler retirer chaque entrée non appelée :
 *
 *   import * as webhooksEndpoints from '@meeshy/shared/api/endpoints/webhooks';
 *
 * Les paramètres sont encodés ICI (encodeURIComponent) : passer la valeur brute.
 */

/** GET · POST /api/v1/webhooks/whatsapp */
export const whatsapp = '/api/v1/webhooks/whatsapp';
