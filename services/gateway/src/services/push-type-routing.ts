/**
 * QUI SAIT OUVRIR QUOI (#10267, § 5.16.4 « Rétrocompatibilité ») — un push dont le TYPE est neuf ne part que vers
 * un appareil dont la version sait le router. Un ancien client ne reçoit RIEN plutôt qu'une bannière dont le tap
 * n'ouvre pas ce qu'elle annonce : la ligne `Notification` reste dans la cloche, que tout client lit.
 *
 * La loi est fail-closed : un type qui déclare un plancher n'est servi qu'à un jeton dont la plateforme est connue,
 * dont le client déclare une version de routage, et dont `appVersion` (posé par `routes/push-tokens.ts`) se lit et
 * atteint ce plancher. Un plancher `null` dit « ce client ne route pas encore ce type » : aucune version ne l'ouvre.
 * Un type absent de la table part partout, comme avant.
 *
 * Deux applications publient sur `platform: 'android'` : l'application native (`apps/android`, publiée sous
 * `me.meeshy.app` depuis qu'elle a repris la fiche Play de la coque, #13619 ; `me.meeshy.android` avant) et la coque
 * Capacitor (`apps/web/android`, renommée `me.meeshy.webapp`, qui pose la version de `@meeshy/web`). Un jeton
 * `me.meeshy.app` est donc lu NATIF, y compris celui qu'une coque 2.x avait déclaré : la mise à jour vers la native
 * garde le jeton FCM et son `bundleId`, et la native ne crée pas les canaux propres à la coque. Un jeton Android sans
 * `bundleId` reconnu n'est d'aucune des deux, il ne reçoit aucun type à plancher.
 * Le navigateur et la coque sont le MÊME code (`target.ts`, `sw-push.js`) : même plancher.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { compareAppVersions } from '../utils/appVersion';

export type PushRoutingClient = 'ios' | 'android-native' | 'android-shell' | 'web';

export type RoutableToken = {
  readonly platform: string;
  readonly appVersion: string | null;
  readonly bundleId: string | null;
};

/** Un plancher qui n'exige AUCUNE version lisible : tout jeton du client reçoit le type (`bring_stopped` iOS). */
export const ANY_VERSION = '*';

export type PushTypeRoutingFloors = ReadonlyMap<string, Readonly<Record<PushRoutingClient, string | null>>>;

/**
 * `bring` (#13936) n'a PAS de plancher, et c'est voulu : la sonnerie est une ALERTE dont le titre et le corps disent
 * tout (« X fait sonner votre téléphone ») — un ancien iOS la rend avec la sonnerie d'appel, un ancien Android natif
 * en fait une bannière ordinaire. Pour une urgence, une bannière vaut mieux que rien.
 *
 * `bring_stopped` remplace sur iOS la bannière de la sonnerie (alerte passive, même `collapse-id`) : TOUT jeton iOS
 * la reçoit, version lisible ou non (`ANY_VERSION`). Sur Android c'est un data-only sans titre, qu'un ancien
 * Android natif rendrait en bannière VIDE. Il ne part donc vers l'Android natif qu'à partir de la 3.1.0, la
 * version qui l'arrête (`proche-bring@android`) et qui déclare enfin `appVersion` + `bundleId` sur son jeton.
 * La coque et le navigateur ne sonnent que par la socket : rien à arrêter par push.
 */
const BRING_STOPPED_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: ANY_VERSION, 'android-native': '3.1.0', 'android-shell': null, web: null,
};

/**
 * `game_photo_moment` : la coque et le navigateur le routent (vers `/me/progression/carnet`) depuis la première
 * version de `@meeshy/web` construite après l'arrivée de `GAME_PHOTO_TYPES` dans `target.ts` et `sw-push.js`
 * (2026-10-25, 52e409b9d), soit la 2.23.0 : la 2.22.0 a été coupée avant. iOS et l'Android natif ne le routent pas encore.
 */
/**
 * `talkie_incoming` (#17142) : un réveil qui n'est utile qu'à un client qui sait émettre `talkie:join` et jouer la voix
 * depuis la notification ; un ancien client n'en ferait qu'une bannière vide (Android data-only) ou inutile. Chaque lot
 * client pose ici sa première version. iOS le route depuis la 1.1.7. L'Android natif depuis la 3.1.0 (#17144) : son
 * `PushMessageDispatcher` passe le data-only à `TalkieWakeHandler` AVANT le chemin des messages, et
 * `TalkieWakePushRouter` lit les clés que `buildTalkieWakePushes` pose (`type`, `talkieId`, `fromUserId`, `fromName`,
 * `title`, `body`, `phase`, `audioUrl`, `attachmentUrl`) pour démarrer `TalkieWakeService` (premier plan
 * `mediaPlayback`, `talkie:join`) ; c'est aussi la première native qui déclare `appVersion` + `bundleId` sur son jeton.
 * La coque et le navigateur ne le routent pas encore. La porte du talkie lit la MÊME table (`talkieWakeChannel`) —
 * sans appareil capable, la voix se replie en message vocal au lieu d'attendre en vain.
 */
const TALKIE_INCOMING_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: '1.1.7', 'android-native': '3.1.0', 'android-shell': null, web: null,
};

/**
 * `battery_pull` (#14147) : le réveil SILENCIEUX qui demande au téléphone de relever sa batterie maintenant. Un client
 * qui ne sait pas relever n'en ferait rien (iOS) ou une bannière vide (Android data-only) : aucun client publié ne le
 * route encore, chaque lot client pose ici sa première version. La demande part aussi par la socket, sans plancher.
 */
const BATTERY_PULL_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: null, 'android-native': null, 'android-shell': null, web: null,
};

/**
 * `e2ee_device_verification` (#19156, spec 2026-11-17 § 5.3) : l'annonce visible d'un nouvel
 * appareil chiffré sur mon compte. Un client qui ne sait pas confirmer par code n'en ferait
 * qu'une bannière qui n'ouvre rien d'utile : aucun client publié ne la route encore, et chaque
 * lot client (iOS 4, Android 5, web 6) pose ici sa première version DANS la même PR. Le
 * rapprochement par `GET /e2ee/devices` ne dépend pas de ces planchers.
 */
const E2EE_DEVICE_VERIFICATION_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: null, 'android-native': null, 'android-shell': null, web: null,
};

/**
 * `location_share_ended` (#19463) : le data-only silencieux qui retire l'Activité en direct, l'écran verrouillé et
 * la notification en cours d'un partage de position terminé. Un ancien Android natif en ferait une bannière vide ;
 * aucun client publié ne le route encore, chaque lot client pose ici sa première version DANS la même PR. Le jeton
 * d'Activité en direct (`POST /me/live-activity-tokens`) ne dépend pas de ces planchers.
 */
const LOCATION_SHARE_ENDED_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: null, 'android-native': null, 'android-shell': null, web: null,
};

/**
 * `game_flame_evening` (#20612) : le rappel du soir ouvre la fiche de la Flamme. La coque et le navigateur le routent
 * (`GAME_FLAME_TYPES` dans `target.ts` et `sw-push.js`) depuis la première version de `@meeshy/web` construite après
 * leur arrivée, au plus tôt la 2.32.2. iOS l'ouvre sur la fiche de la Flamme, à ses gestes, depuis la 1.1.9 (#20614),
 * la version dont le train était ouvert quand il a appris le type. L'Android natif l'ouvre au même endroit depuis la
 * 3.1.1 (#20615) : la 3.1.0 est publiée sur Play sans le type. Sans appareil capable, le job ne l'annonce pas : un
 * rappel du soir qui n'atteint que la cloche ne prend pas un des deux créneaux du jour.
 */
const GAME_FLAME_EVENING_FLOORS: Readonly<Record<PushRoutingClient, string | null>> = {
  ios: '1.1.9', 'android-native': '3.1.1', 'android-shell': '2.32.2', web: '2.32.2',
};

export const PUSH_TYPE_ROUTING_FLOORS: PushTypeRoutingFloors = new Map([
  ['game_photo_moment', { ios: null, 'android-native': null, 'android-shell': '2.23.0', web: '2.23.0' }],
  ['bring_stopped', BRING_STOPPED_FLOORS],
  ['talkie_incoming', TALKIE_INCOMING_FLOORS],
  ['battery_pull', BATTERY_PULL_FLOORS],
  ['e2ee_device_verification', E2EE_DEVICE_VERIFICATION_FLOORS],
  ['location_share_ended', LOCATION_SHARE_ENDED_FLOORS],
  ['game_flame_evening', GAME_FLAME_EVENING_FLOORS],
]);

const ANDROID_NATIVE_BUNDLE = /^me\.meeshy\.(app|android)(\.|$)/;
const ANDROID_SHELL_BUNDLE = /^me\.meeshy\.webapp(\.|$)/;
const READABLE_VERSION = /^\d+(\.\d+){0,2}(?=$|[\s(+-])/;

export function pushRoutingClientOf(token: Pick<RoutableToken, 'platform' | 'bundleId'>): PushRoutingClient | null {
  if (token.platform === 'ios') return 'ios';
  if (token.platform === 'web') return 'web';
  if (token.platform !== 'android') return null;
  const bundleId = typeof token.bundleId === 'string' ? token.bundleId : '';
  if (ANDROID_NATIVE_BUNDLE.test(bundleId)) return 'android-native';
  return ANDROID_SHELL_BUNDLE.test(bundleId) ? 'android-shell' : null;
}

const readableVersion = (appVersion: string | null): string | null =>
  typeof appVersion === 'string' ? (READABLE_VERSION.exec(appVersion.trim())?.[0] ?? null) : null;

export function tokenRoutesPushType(
  token: RoutableToken,
  type: string | undefined,
  floors: PushTypeRoutingFloors = PUSH_TYPE_ROUTING_FLOORS,
): boolean {
  const byClient = type === undefined ? undefined : floors.get(type);
  if (byClient === undefined) return true;
  const client = pushRoutingClientOf(token);
  const floor = client === null ? null : byClient[client];
  if (floor === ANY_VERSION) return true;
  const version = readableVersion(token.appVersion);
  if (floor === null || version === null) return false;
  return compareAppVersions(version, floor) >= 0;
}

/**
 * UN TYPE NEUF QUI EST UN MESSAGE SE REPLIE, IL NE SE TAIT PAS (#21180). La table des planchers ci-dessus retient un
 * push qu'un ancien client n'ouvrirait pas ; celle-ci le RÉÉCRIT : un appareil qui ne route pas encore le type le reçoit
 * sous le type de repli, avec la même conversation, le même message, le même titre et le même corps. Un plancher `null`
 * dit « ce client ne route pas encore ce type » ; une version illisible se replie aussi.
 *
 * `voicemail` est un message laissé après un appel manqué. Mesuré le 2026-12-01 sur les quatre clients : la NSE iOS
 * (`NotificationPayloadHelpers.messageArrivalTypes`, `NotificationService.swift`), le service worker web et la coque
 * (`DELIVERY_RECEIPT_TYPES`, `REPLYABLE_TYPES` de `sw-push.js`) et l'Android natif (`PushTapDestination`) ne reconnaissent
 * l'arrivée d'un message, son accusé de remise, sa bulle pré-enregistrée et sa réponse depuis la bannière que sous
 * `new_message`. Chaque lot client pose ici sa première version DANS la même PR ; un plancher `null` replie encore.
 * L'Android natif l'ouvre depuis la 3.1.1 (#21239) : la cloche et le toast la rangent parmi les messages, le toucher
 * ouvre la conversation sur le vocal, et l'accusé de remise, la réponse depuis la bannière et la révocation par
 * conversation reconnaissent une bannière posée sous `voicemail`. La 3.1.0 est publiée sans le type.
 *
 * Le navigateur et la coque (#21239) la routent depuis la première `@meeshy/web` construite après l'arrivée de
 * `voicemail` dans `sw-push.js` et ses jumeaux de page et de coque, au plus tôt la 2.32.2 (`dev` porte la 2.32.1) : même
 * code, même plancher. Un navigateur ne déclare aucune version aujourd'hui (aucun chemin de `apps/web` n'inscrit de jeton
 * `web`), il reste donc replié ; la cloche et `notification:new`, servis à la page toujours à jour, portent `voicemail`.
 *
 * iOS l'ouvre depuis la 1.1.10 (#21239) : la NSE la compte parmi les arrivées de message (bulle pré-enregistrée, accusé
 * de remise), la range sous `MEESHY_MESSAGE` (réponse depuis la bannière) et le toucher ouvre la conversation sur le
 * vocal. La 1.1.9 est partie en revue (build 1994) sans le type : elle reçoit `new_message`.
 */
export type PushTypeFallback = {
  readonly fallback: string;
  readonly floors: Readonly<Record<PushRoutingClient, string | null>>;
};

export type PushTypeFallbacks = ReadonlyMap<string, PushTypeFallback>;

export const PUSH_TYPE_FALLBACKS: PushTypeFallbacks = new Map([
  ['voicemail', { fallback: 'new_message', floors: { ios: '1.1.10', 'android-native': '3.1.1', 'android-shell': '2.32.2', web: '2.32.2' } }],
]);

/**
 * Le type sous lequel une bannière DÉJÀ LIVRÉE se désigne pour être retirée (#21180). Un appareil qui ne route pas le
 * type neuf l'a posée sous son repli (Android, la coque : sous l'index de la conversation) ; un appareil qui le route
 * y voit le même arrivage de message. La révocation parle donc la langue du repli, que tous comprennent.
 */
export const bannerTypeOf = (type: string, fallbacks: PushTypeFallbacks = PUSH_TYPE_FALLBACKS): string =>
  fallbacks.get(type)?.fallback ?? type;

type TypedPayload = { readonly data?: Readonly<Record<string, string>> };

export function pushPayloadForToken<P extends TypedPayload>(
  token: RoutableToken,
  payload: P,
  fallbacks: PushTypeFallbacks = PUSH_TYPE_FALLBACKS,
): P {
  const type = payload.data?.type;
  const rule = type === undefined ? undefined : fallbacks.get(type);
  if (rule === undefined || tokenRoutesPushType(token, type, new Map([[type as string, rule.floors]]))) return payload;
  return { ...payload, data: { ...payload.data, type: rule.fallback } };
}

/**
 * #19091 — l'application native rend ELLE-MÊME toute notification depuis `data` (`MeeshyFcmService` → pipeline), et
 * c'est là que le verrou PIN scelle une conversation verrouillée. Un bloc `notification` y est rendu par le SYSTÈME app
 * fermée, hors du pipeline, donc en clair : vers elle, le fil FCM est data-only. Le plancher est la 3.1.0, première
 * native qui déclare `appVersion` + `bundleId` ; une coque 2.x restée sous `me.meeshy.app`, une version illisible et
 * tout autre client gardent le bloc `notification`, le seul qu'ils savent afficher (rétrocompatibilité, #9223).
 */
export const ANDROID_NATIVE_DATA_ONLY_FLOOR = '3.1.0';

export function tokenRendersPushFromData(token: RoutableToken): boolean {
  if (pushRoutingClientOf(token) !== 'android-native') return false;
  const version = readableVersion(token.appVersion);
  return version !== null && compareAppVersions(version, ANDROID_NATIVE_DATA_ONLY_FLOOR) >= 0;
}

/** Les jetons qu'une notification ordinaire atteint au chokepoint : jamais `voip` (`NotificationService.createNotification`). */
const NOTIFICATION_TOKEN_TYPES = ['apns', 'fcm'] as const;

/**
 * Le compte a-t-il AU MOINS un appareil que le chokepoint servirait pour ce type ? La même loi, lue AVANT
 * d'annoncer : un producteur qui consigne « annoncé par push » (le registre photo, `notifiedAt`) ne le fait que
 * si un push PEUT partir — sinon l'étape serait tenue pour présentée sans qu'aucun écran ne l'ait montrée.
 */
export async function accountRoutesPushType(
  prisma: { readonly pushToken: Pick<PrismaClient['pushToken'], 'findMany'> },
  userId: string,
  type: string,
): Promise<boolean> {
  const tokens = await prisma.pushToken.findMany({
    where: { userId, isActive: true, type: { in: [...NOTIFICATION_TOKEN_TYPES] } },
    select: { platform: true, appVersion: true, bundleId: true },
  });
  return tokens.some((token) => tokenRoutesPushType(token, type));
}
