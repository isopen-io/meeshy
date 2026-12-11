/**
 * Les adresses du groupe `stickers` du catalogue d'API Meeshy — GÉNÉRÉ, ne pas éditer à la main.
 *
 * Source : services/gateway/route-manifest.json. Régénérer après tout changement de route :
 *
 *   cd packages/shared && npm run api-endpoints:generate
 *
 * S'importe en espace de noms, ce qui laisse le bundler retirer chaque entrée non appelée :
 *
 *   import * as stickersEndpoints from '@meeshy/shared/api/endpoints/stickers';
 *
 * Les paramètres sont encodés ICI (encodeURIComponent) : passer la valeur brute.
 */

/** GET · DELETE /api/v1/stickers/:id */
export const byId = (id: string): string => `/api/v1/stickers/${encodeURIComponent(id)}`;

/** GET /api/v1/stickers/file/:token */
export const fileByToken = (token: string): string => `/api/v1/stickers/file/${encodeURIComponent(token)}`;

/** POST /api/v1/stickers/legacy-identities */
export const legacyIdentities = '/api/v1/stickers/legacy-identities';

/** POST /api/v1/stickers/resolve */
export const resolve = '/api/v1/stickers/resolve';

/** POST /api/v1/stickers */
export const root = '/api/v1/stickers';
