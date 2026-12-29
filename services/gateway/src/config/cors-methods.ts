export const CORS_METHODS = 'GET,HEAD,PUT,PATCH,POST,DELETE';

/**
 * Les en-têtes de réponse qu'un client d'une AUTRE origine a le droit de LIRE
 * (`response.headers.get(...)`). `ETag` n'est pas dans la safelist CORS
 * (fetch.spec.whatwg.org/#cors-safelisted-response-header-name) : sans cette
 * déclaration, `reply.header('ETag', …)` — posé par `conditionalGetOnSend`
 * (`utils/etag.ts`) sur ~200 endpoints GET, et par `GET /sync` directement —
 * est invisible à `apps/web`/`apps/web-v2` (origine distincte de la
 * passerelle), qui ne peut donc jamais composer `If-None-Match` et ne reçoit
 * jamais de 304 (#5015). iOS (`URLSession`, hors CORS) n'est pas concerné.
 * `Retry-After` et les deux compteurs de débit portent la consigne d'attente
 * d'un 503 ou d'un 429 : non exposés, le web rejoue à l'aveugle (#26642).
 * `X-Feed-Request-Id` désigne la page d'un fil relu en 304, que le navigateur rend avec son corps d'avant (#26655).
 */
export const CORS_EXPOSED_HEADERS = 'ETag, Retry-After, X-RateLimit-Remaining, X-RateLimit-Reset, X-Feed-Request-Id, X-Relations-Truncated';

/**
 * Durée de garde d'un pré-vol (#26642). Sans elle, le navigateur oublie son autorisation après 5 s et redouble chaque
 * appel d'un `OPTIONS` : 178 pré-vols sur 385 requêtes mesurés le 2026-12-26, dont 108 répétitions. Deux heures est le
 * plafond de Chromium ; WebKit s'arrête à dix minutes. Un resserrement de la politique CORS met donc jusqu'à ce délai à
 * atteindre un navigateur. Les routeurs de repli de Traefik gardent leurs 5 s : ils servent le retour de la passerelle.
 */
export const CORS_MAX_AGE_SECONDS = 7200;
