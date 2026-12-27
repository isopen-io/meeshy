/**
 * Les adresses du groupe `relations` du catalogue d'API Meeshy — GÉNÉRÉ, ne pas éditer à la main.
 *
 * Source : services/gateway/route-manifest.json. Régénérer après tout changement de route :
 *
 *   cd packages/shared && npm run api-endpoints:generate
 *
 * S'importe en espace de noms, ce qui laisse le bundler retirer chaque entrée non appelée :
 *
 *   import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
 *
 * Les paramètres sont encodés ICI (encodeURIComponent) : passer la valeur brute.
 */

/** GET /api/v1/relations/activity */
export const activity = '/api/v1/relations/activity';

/** GET /api/v1/relations/battery */
export const battery = '/api/v1/relations/battery';

/** POST /api/v1/relations/battery/asks/:askId/answer */
export const batteryAsksByAskIdAnswer = (askId: string): string => `/api/v1/relations/battery/asks/${encodeURIComponent(askId)}/answer`;

/** GET /api/v1/relations/blood-bundle */
export const bloodBundle = '/api/v1/relations/blood-bundle';

/** GET /api/v1/relations/:userId */
export const byUserId = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}`;

/** GET · PUT /api/v1/relations/:userId/activity/settings */
export const byUserIdActivitySettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/activity/settings`;

/** GET /api/v1/relations/:userId/battery */
export const byUserIdBattery = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/battery`;

/** POST /api/v1/relations/:userId/battery/ask */
export const byUserIdBatteryAsk = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/battery/ask`;

/** POST /api/v1/relations/:userId/battery/pull */
export const byUserIdBatteryPull = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/battery/pull`;

/** GET · PUT /api/v1/relations/:userId/battery/settings */
export const byUserIdBatterySettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/battery/settings`;

/** PUT /api/v1/relations/:userId/blood-bundle */
export const byUserIdBloodBundle = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/blood-bundle`;

/** GET · PUT /api/v1/relations/:userId/call-availability/settings */
export const byUserIdCallAvailabilitySettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/call-availability/settings`;

/** POST /api/v1/relations/:userId/check/ask */
export const byUserIdCheckAsk = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/check/ask`;

/** GET · PUT /api/v1/relations/:userId/fall/settings */
export const byUserIdFallSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/fall/settings`;

/** GET · PUT /api/v1/relations/:userId/inactivity/settings */
export const byUserIdInactivitySettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/inactivity/settings`;

/** POST /api/v1/relations/:userId/level */
export const byUserIdLevel = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/level`;

/** POST /api/v1/relations/:userId/location/ask */
export const byUserIdLocationAsk = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/location/ask`;

/** GET /api/v1/relations/:userId/location/history */
export const byUserIdLocationHistory = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/location/history`;

/** DELETE /api/v1/relations/:userId/location/known */
export const byUserIdLocationKnown = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/location/known`;

/** POST /api/v1/relations/:userId/location/request */
export const byUserIdLocationRequest = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/location/request`;

/** GET · PUT /api/v1/relations/:userId/motion/settings */
export const byUserIdMotionSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/motion/settings`;

/** GET · PUT /api/v1/relations/:userId/phone-call/settings */
export const byUserIdPhoneCallSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/phone-call/settings`;

/** GET /api/v1/relations/:userId/phone-reachability */
export const byUserIdPhoneReachability = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/phone-reachability`;

/** GET · PUT /api/v1/relations/:userId/phone-reachability/settings */
export const byUserIdPhoneReachabilitySettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/phone-reachability/settings`;

/** POST /api/v1/relations/:userId/ritual */
export const byUserIdRitual = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/ritual`;

/** GET · PUT /api/v1/relations/:userId/settings */
export const byUserIdSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/settings`;

/** GET · PUT /api/v1/relations/:userId/sleep/settings */
export const byUserIdSleepSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/sleep/settings`;

/** POST /api/v1/relations/:userId/sos/ack */
export const byUserIdSosAck = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/sos/ack`;

/** GET · PUT /api/v1/relations/:userId/unwell/settings */
export const byUserIdUnwellSettings = (userId: string): string => `/api/v1/relations/${encodeURIComponent(userId)}/unwell/settings`;

/** GET /api/v1/relations/call-availability */
export const callAvailability = '/api/v1/relations/call-availability';

/** POST /api/v1/relations/checks/:askId/answer */
export const checksByAskIdAnswer = (askId: string): string => `/api/v1/relations/checks/${encodeURIComponent(askId)}/answer`;

/** GET /api/v1/relations/config */
export const config = '/api/v1/relations/config';

/** GET /api/v1/relations/distances */
export const distances = '/api/v1/relations/distances';

/** GET /api/v1/relations/falls */
export const falls = '/api/v1/relations/falls';

/** GET /api/v1/relations/inactivity */
export const inactivity = '/api/v1/relations/inactivity';

/** GET /api/v1/relations/local-times */
export const localTimes = '/api/v1/relations/local-times';

/** POST /api/v1/relations/location/asks/:askId/answer */
export const locationAsksByAskIdAnswer = (askId: string): string => `/api/v1/relations/location/asks/${encodeURIComponent(askId)}/answer`;

/** GET /api/v1/relations/locations */
export const locations = '/api/v1/relations/locations';

/** GET /api/v1/relations/locations/mine */
export const locationsMine = '/api/v1/relations/locations/mine';

/** GET /api/v1/relations/motion */
export const motion = '/api/v1/relations/motion';

/** GET /api/v1/relations/now-playing */
export const nowPlaying = '/api/v1/relations/now-playing';

/** GET /api/v1/relations/phone-calls */
export const phoneCalls = '/api/v1/relations/phone-calls';

/** GET /api/v1/relations/phone-reachability */
export const phoneReachability = '/api/v1/relations/phone-reachability';

/** GET /api/v1/relations */
export const root = '/api/v1/relations';

/** GET /api/v1/relations/sleep */
export const sleep = '/api/v1/relations/sleep';

/** GET /api/v1/relations/sos */
export const sos = '/api/v1/relations/sos';

/** GET /api/v1/relations/states */
export const states = '/api/v1/relations/states';

/** GET /api/v1/relations/summary */
export const summary = '/api/v1/relations/summary';

/** GET /api/v1/relations/unwell */
export const unwell = '/api/v1/relations/unwell';
