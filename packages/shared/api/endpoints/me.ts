/**
 * Les adresses du groupe `me` du catalogue d'API Meeshy — GÉNÉRÉ, ne pas éditer à la main.
 *
 * Source : services/gateway/route-manifest.json. Régénérer après tout changement de route :
 *
 *   cd packages/shared && npm run api-endpoints:generate
 *
 * S'importe en espace de noms, ce qui laisse le bundler retirer chaque entrée non appelée :
 *
 *   import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
 *
 * Les paramètres sont encodés ICI (encodeURIComponent) : passer la valeur brute.
 */

/** GET · POST /api/v1/me/account/deletion */
export const accountDeletion = '/api/v1/me/account/deletion';

/** GET · PUT /api/v1/me/agent */
export const agent = '/api/v1/me/agent';

/** POST /api/v1/me/agent/forget */
export const agentForget = '/api/v1/me/agent/forget';

/** PATCH /api/v1/me/agent/settings */
export const agentSettings = '/api/v1/me/agent/settings';

/** PUT /api/v1/me/birth-date */
export const birthDate = '/api/v1/me/birth-date';

/** GET · PUT · DELETE /api/v1/me/call-availability */
export const callAvailability = '/api/v1/me/call-availability';

/** GET · POST /api/v1/me/categories */
export const categories = '/api/v1/me/categories';

/** PATCH · DELETE /api/v1/me/categories/:categoryId */
export const categoriesByCategoryId = (categoryId: string): string => `/api/v1/me/categories/${encodeURIComponent(categoryId)}`;

/** POST /api/v1/me/categories/reorder */
export const categoriesReorder = '/api/v1/me/categories/reorder';

/** GET /api/v1/me/consents */
export const consents = '/api/v1/me/consents';

/** PUT /api/v1/me/consents/:purpose */
export const consentsByPurpose = (purpose: string): string => `/api/v1/me/consents/${encodeURIComponent(purpose)}`;

/** POST /api/v1/me/contact-exchange */
export const contactExchange = '/api/v1/me/contact-exchange';

/** DELETE /api/v1/me/delete-account */
export const deleteAccount = '/api/v1/me/delete-account';

/** GET /api/v1/me/delete-account/cancel */
export const deleteAccountCancel = '/api/v1/me/delete-account/cancel';

/** GET /api/v1/me/delete-account/confirm */
export const deleteAccountConfirm = '/api/v1/me/delete-account/confirm';

/** GET /api/v1/me/delete-account/delete-now */
export const deleteAccountDeleteNow = '/api/v1/me/delete-account/delete-now';

/** POST /api/v1/me/device/activity */
export const deviceActivity = '/api/v1/me/device/activity';

/** GET · PUT /api/v1/me/device/activity/settings */
export const deviceActivitySettings = '/api/v1/me/device/activity/settings';

/** POST /api/v1/me/device/alive */
export const deviceAlive = '/api/v1/me/device/alive';

/** POST /api/v1/me/device/battery */
export const deviceBattery = '/api/v1/me/device/battery';

/** GET · PUT /api/v1/me/device/battery/settings */
export const deviceBatterySettings = '/api/v1/me/device/battery/settings';

/** POST /api/v1/me/device/call */
export const deviceCall = '/api/v1/me/device/call';

/** GET · PUT /api/v1/me/device/call/settings */
export const deviceCallSettings = '/api/v1/me/device/call/settings';

/** POST /api/v1/me/device/motion */
export const deviceMotion = '/api/v1/me/device/motion';

/** GET · PUT /api/v1/me/device/motion/settings */
export const deviceMotionSettings = '/api/v1/me/device/motion/settings';

/** GET · PUT /api/v1/me/device/reachability/settings */
export const deviceReachabilitySettings = '/api/v1/me/device/reachability/settings';

/** GET /api/v1/me/device/settings */
export const deviceSettings = '/api/v1/me/device/settings';

/** POST /api/v1/me/device/sleep */
export const deviceSleep = '/api/v1/me/device/sleep';

/** GET · PUT /api/v1/me/device/sleep/settings */
export const deviceSleepSettings = '/api/v1/me/device/sleep/settings';

/** PUT /api/v1/me/device/time-zone */
export const deviceTimeZone = '/api/v1/me/device/time-zone';

/** GET · PUT /api/v1/me/device/time-zone/settings */
export const deviceTimeZoneSettings = '/api/v1/me/device/time-zone/settings';

/** GET /api/v1/me/engagement */
export const engagement = '/api/v1/me/engagement';

/** GET /api/v1/me/export */
const export_ = '/api/v1/me/export';
export { export_ as export };

/** POST /api/v1/me/game/chest/claim */
export const gameChestClaim = '/api/v1/me/game/chest/claim';

/** POST /api/v1/me/game/duo/:duoId/abandon */
export const gameDuoByDuoIdAbandon = (duoId: string): string => `/api/v1/me/game/duo/${encodeURIComponent(duoId)}/abandon`;

/** POST /api/v1/me/game/duo/:duoId/accept */
export const gameDuoByDuoIdAccept = (duoId: string): string => `/api/v1/me/game/duo/${encodeURIComponent(duoId)}/accept`;

/** POST /api/v1/me/game/duo/invite */
export const gameDuoInvite = '/api/v1/me/game/duo/invite';

/** POST /api/v1/me/game/flame/freezes */
export const gameFlameFreezes = '/api/v1/me/game/flame/freezes';

/** POST /api/v1/me/game/flame/goal */
export const gameFlameGoal = '/api/v1/me/game/flame/goal';

/** POST /api/v1/me/game/flame/pause */
export const gameFlamePause = '/api/v1/me/game/flame/pause';

/** POST /api/v1/me/game/flame/relight */
export const gameFlameRelight = '/api/v1/me/game/flame/relight';

/** PUT /api/v1/me/game/frames/atmosphere */
export const gameFramesAtmosphere = '/api/v1/me/game/frames/atmosphere';

/** GET /api/v1/me/game/group-challenges/:conversationId */
export const gameGroupChallengesByConversationId = (conversationId: string): string => `/api/v1/me/game/group-challenges/${encodeURIComponent(conversationId)}`;

/** POST /api/v1/me/game/group-challenges/:conversationId/choose */
export const gameGroupChallengesByConversationIdChoose = (conversationId: string): string => `/api/v1/me/game/group-challenges/${encodeURIComponent(conversationId)}/choose`;

/** POST /api/v1/me/game/guide/seen */
export const gameGuideSeen = '/api/v1/me/game/guide/seen';

/** POST /api/v1/me/game/league/consent */
export const gameLeagueConsent = '/api/v1/me/game/league/consent';

/** GET /api/v1/me/game/league/friends */
export const gameLeagueFriends = '/api/v1/me/game/league/friends';

/** PUT /api/v1/me/game/league/pseudonym */
export const gameLeaguePseudonym = '/api/v1/me/game/league/pseudonym';

/** GET /api/v1/me/game/league/week */
export const gameLeagueWeek = '/api/v1/me/game/league/week';

/** GET /api/v1/me/game/league/weeks/:weekKey */
export const gameLeagueWeeksByWeekKey = (weekKey: string): string => `/api/v1/me/game/league/weeks/${encodeURIComponent(weekKey)}`;

/** POST /api/v1/me/game/missions/:missionId/reroll */
export const gameMissionsByMissionIdReroll = (missionId: string): string => `/api/v1/me/game/missions/${encodeURIComponent(missionId)}/reroll`;

/** PUT /api/v1/me/game/photo-moments/invitations */
export const gamePhotoMomentsInvitations = '/api/v1/me/game/photo-moments/invitations';

/** POST /api/v1/me/game/photo-moments/kept */
export const gamePhotoMomentsKept = '/api/v1/me/game/photo-moments/kept';

/** POST /api/v1/me/game/photo-moments/presented */
export const gamePhotoMomentsPresented = '/api/v1/me/game/photo-moments/presented';

/** POST /api/v1/me/game/prestige */
export const gamePrestige = '/api/v1/me/game/prestige';

/** GET · PUT /api/v1/me/game/privacy */
export const gamePrivacy = '/api/v1/me/game/privacy';

/** GET /api/v1/me/game/seasons/:number */
export const gameSeasonsByNumber = (number: string): string => `/api/v1/me/game/seasons/${encodeURIComponent(number)}`;

/** GET /api/v1/me/game/seasons/calendar */
export const gameSeasonsCalendar = '/api/v1/me/game/seasons/calendar';

/** POST /api/v1/me/game/season/seal */
export const gameSeasonSeal = '/api/v1/me/game/season/seal';

/** POST /api/v1/me/game/season/steps/:step/claim */
export const gameSeasonStepsByStepClaim = (step: string): string => `/api/v1/me/game/season/steps/${encodeURIComponent(step)}/claim`;

/** PUT /api/v1/me/game/showcase/order */
export const gameShowcaseOrder = '/api/v1/me/game/showcase/order';

/** PUT /api/v1/me/game/visibility */
export const gameVisibility = '/api/v1/me/game/visibility';

/** POST /api/v1/me/health/fall */
export const healthFall = '/api/v1/me/health/fall';

/** POST /api/v1/me/health/fall/ok */
export const healthFallOk = '/api/v1/me/health/fall/ok';

/** GET · PUT /api/v1/me/health/fall/settings */
export const healthFallSettings = '/api/v1/me/health/fall/settings';

/** POST · DELETE /api/v1/me/health/unwell */
export const healthUnwell = '/api/v1/me/health/unwell';

/** GET · PUT /api/v1/me/health/unwell/settings */
export const healthUnwellSettings = '/api/v1/me/health/unwell/settings';

/** GET /api/v1/me/kernel */
export const kernel = '/api/v1/me/kernel';

/** PUT /api/v1/me/kernel/alert-position */
export const kernelAlertPosition = '/api/v1/me/kernel/alert-position';

/** GET /api/v1/me/kernel/attempts */
export const kernelAttempts = '/api/v1/me/kernel/attempts';

/** POST /api/v1/me/kernel/code/finish */
export const kernelCodeFinish = '/api/v1/me/kernel/code/finish';

/** POST /api/v1/me/kernel/code/start */
export const kernelCodeStart = '/api/v1/me/kernel/code/start';

/** POST /api/v1/me/kernel/code/trial */
export const kernelCodeTrial = '/api/v1/me/kernel/code/trial';

/** POST /api/v1/me/kernel/deposit-keys */
export const kernelDepositKeys = '/api/v1/me/kernel/deposit-keys';

/** POST /api/v1/me/kernel/deposits */
export const kernelDeposits = '/api/v1/me/kernel/deposits';

/** DELETE /api/v1/me/kernel/deposits/:id */
export const kernelDepositsById = (id: string): string => `/api/v1/me/kernel/deposits/${encodeURIComponent(id)}`;

/** POST /api/v1/me/kernel/deposits/:id/commit */
export const kernelDepositsByIdCommit = (id: string): string => `/api/v1/me/kernel/deposits/${encodeURIComponent(id)}/commit`;

/** PUT /api/v1/me/kernel/deposits/:id/parts/:n */
export const kernelDepositsByIdPartsByN = (id: string, n: string): string => `/api/v1/me/kernel/deposits/${encodeURIComponent(id)}/parts/${encodeURIComponent(n)}`;

/** POST /api/v1/me/kernel/deposits/convert */
export const kernelDepositsConvert = '/api/v1/me/kernel/deposits/convert';

/** POST /api/v1/me/kernel/deposits/discard */
export const kernelDepositsDiscard = '/api/v1/me/kernel/deposits/discard';

/** PUT /api/v1/me/kernel/deposit-setting */
export const kernelDepositSetting = '/api/v1/me/kernel/deposit-setting';

/** GET /api/v1/me/kernel/deposits/unconverted */
export const kernelDepositsUnconverted = '/api/v1/me/kernel/deposits/unconverted';

/** POST /api/v1/me/kernel/destroy */
export const kernelDestroy = '/api/v1/me/kernel/destroy';

/** POST /api/v1/me/kernel/destroy/confirm */
export const kernelDestroyConfirm = '/api/v1/me/kernel/destroy/confirm';

/** POST /api/v1/me/kernel/folders */
export const kernelFolders = '/api/v1/me/kernel/folders';

/** POST /api/v1/me/kernel/folders/recovery */
export const kernelFoldersRecovery = '/api/v1/me/kernel/folders/recovery';

/** GET · POST /api/v1/me/kernel/items */
export const kernelItems = '/api/v1/me/kernel/items';

/** GET · DELETE /api/v1/me/kernel/items/:id */
export const kernelItemsById = (id: string): string => `/api/v1/me/kernel/items/${encodeURIComponent(id)}`;

/** POST /api/v1/me/kernel/items/:id/commit */
export const kernelItemsByIdCommit = (id: string): string => `/api/v1/me/kernel/items/${encodeURIComponent(id)}/commit`;

/** GET · PUT /api/v1/me/kernel/items/:id/parts/:n */
export const kernelItemsByIdPartsByN = (id: string, n: string): string => `/api/v1/me/kernel/items/${encodeURIComponent(id)}/parts/${encodeURIComponent(n)}`;

/** POST /api/v1/me/kernel/items/move */
export const kernelItemsMove = '/api/v1/me/kernel/items/move';

/** POST /api/v1/me/kernel/lock */
export const kernelLock = '/api/v1/me/kernel/lock';

/** POST /api/v1/me/kernel/setup/finish */
export const kernelSetupFinish = '/api/v1/me/kernel/setup/finish';

/** POST /api/v1/me/kernel/setup/start */
export const kernelSetupStart = '/api/v1/me/kernel/setup/start';

/** POST /api/v1/me/kernel/setup/trial */
export const kernelSetupTrial = '/api/v1/me/kernel/setup/trial';

/** POST /api/v1/me/kernel/unlock/abort */
export const kernelUnlockAbort = '/api/v1/me/kernel/unlock/abort';

/** POST /api/v1/me/kernel/unlock/finish */
export const kernelUnlockFinish = '/api/v1/me/kernel/unlock/finish';

/** POST /api/v1/me/kernel/unlock/start */
export const kernelUnlockStart = '/api/v1/me/kernel/unlock/start';

/** POST /api/v1/me/live-activity-tokens */
export const liveActivityTokens = '/api/v1/me/live-activity-tokens';

/** POST /api/v1/me/location/blood */
export const locationBlood = '/api/v1/me/location/blood';

/** GET · PUT /api/v1/me/location/blood-settings */
export const locationBloodSettings = '/api/v1/me/location/blood-settings';

/** GET /api/v1/me/location/consultations */
export const locationConsultations = '/api/v1/me/location/consultations';

/** GET · PUT /api/v1/me/location/ghost */
export const locationGhost = '/api/v1/me/location/ghost';

/** DELETE /api/v1/me/location/history */
export const locationHistory = '/api/v1/me/location/history';

/** GET /api/v1/me/media-library */
export const mediaLibrary = '/api/v1/me/media-library';

/** POST /api/v1/me/meesh/mint */
export const meeshMint = '/api/v1/me/meesh/mint';

/** GET · PATCH /api/v1/me/onboarding */
export const onboarding = '/api/v1/me/onboarding';

/** GET /api/v1/me/permissions */
export const permissions = '/api/v1/me/permissions';

/** GET · PATCH · DELETE /api/v1/me/preferences */
export const preferences = '/api/v1/me/preferences';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/application */
export const preferencesApplication = '/api/v1/me/preferences/application';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/audio */
export const preferencesAudio = '/api/v1/me/preferences/audio';

/** GET · POST /api/v1/me/preferences/categories */
export const preferencesCategories = '/api/v1/me/preferences/categories';

/** GET · PATCH · DELETE /api/v1/me/preferences/categories/:categoryId */
export const preferencesCategoriesByCategoryId = (categoryId: string): string => `/api/v1/me/preferences/categories/${encodeURIComponent(categoryId)}`;

/** POST /api/v1/me/preferences/categories/reorder */
export const preferencesCategoriesReorder = '/api/v1/me/preferences/categories/reorder';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/document */
export const preferencesDocument = '/api/v1/me/preferences/document';

/** GET /api/v1/me/preferences/encryption */
export const preferencesEncryption = '/api/v1/me/preferences/encryption';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/message */
export const preferencesMessage = '/api/v1/me/preferences/message';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/notification */
export const preferencesNotification = '/api/v1/me/preferences/notification';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/privacy */
export const preferencesPrivacy = '/api/v1/me/preferences/privacy';

/** GET · PUT · PATCH · DELETE /api/v1/me/preferences/video */
export const preferencesVideo = '/api/v1/me/preferences/video';

/** PUT /api/v1/me/profile-decor */
export const profileDecor = '/api/v1/me/profile-decor';

/** GET /api/v1/me */
export const root = '/api/v1/me';

/** GET /api/v1/me/security-events */
export const securityEvents = '/api/v1/me/security-events';

/** GET · POST /api/v1/me/sos */
export const sos = '/api/v1/me/sos';

/** POST /api/v1/me/sos/end */
export const sosEnd = '/api/v1/me/sos/end';

/** POST /api/v1/me/sos/position */
export const sosPosition = '/api/v1/me/sos/position';

/** GET · PUT /api/v1/me/sos/settings */
export const sosSettings = '/api/v1/me/sos/settings';

/** GET /api/v1/me/starred-messages */
export const starredMessages = '/api/v1/me/starred-messages';

/** PUT · DELETE /api/v1/me/starred-messages/:messageId */
export const starredMessagesByMessageId = (messageId: string): string => `/api/v1/me/starred-messages/${encodeURIComponent(messageId)}`;

/** GET · POST /api/v1/me/stickers */
export const stickers = '/api/v1/me/stickers';

/** DELETE /api/v1/me/stickers/:stickerId */
export const stickersByStickerId = (stickerId: string): string => `/api/v1/me/stickers/${encodeURIComponent(stickerId)}`;

/** POST /api/v1/me/stickers/:stickerId/use */
export const stickersByStickerIdUse = (stickerId: string): string => `/api/v1/me/stickers/${encodeURIComponent(stickerId)}/use`;

/** GET · PUT /api/v1/me/terms */
export const terms = '/api/v1/me/terms';

/** POST /api/v1/me/wellness/ok */
export const wellnessOk = '/api/v1/me/wellness/ok';

/** GET · PUT /api/v1/me/wellness/settings */
export const wellnessSettings = '/api/v1/me/wellness/settings';
