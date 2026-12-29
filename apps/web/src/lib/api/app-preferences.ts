import * as z from 'zod/mini';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { unwrap } from './client';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';
import { APP_PREFERENCES_QUERY_KEY } from './me-keys';
import { preferenceWritesSettled } from './preference-writes';

/**
 * **LE PORT DES RÉGLAGES D'USAGE** (#5563) — `GET`/`PATCH me.preferences`,
 * les routes unifiées de #4181 (`services/gateway/src/routes/me/preferences/
 * unified-routes.ts`). Miroir `UserPreferencesManager` (iOS), limité à ce que
 * l'écran montre.
 *
 * **Un réglage n'entre ici que si la passerelle l'OBÉIT** (loi 4 : un contrôle
 * existe s'il a un effet) :
 *  - `application.theme` — relu par iOS à chaque synchronisation
 *    (`ThemeManager.observeRemoteThemeSync`) ;
 *  - `notification.pushEnabled` / `soundEnabled` — la porte et la sourdine de
 *    `PushNotificationService` (`shouldSendPush`, `muted`) ;
 *  - `notification.contactActivityEnabled` — la RÉCEPTION de « X était sur
 *    Meeshy récemment » (#8285) ;
 *  - `notification.gameEnabled` — les notifications du JEU (invitation et
 *    acceptation de duo, résultat de ligue, étape de saison), que `GameNotifier`
 *    lit avant tout autre garde (#9490) ; absente côté serveur : reçues ;
 *  - `notification.gamePhotoEnabled` — « Moments à immortaliser » (#10268) : le
 *    PUSH d'une étape franchie app fermée, que la porte du type
 *    `game_photo_moment` (`notifications/type-preference.ts`) lit après
 *    `gameEnabled` ; absente côté serveur : reçus ;
 *  - `notification.bringEnabled` — « Recevoir des Bring » (#16588), l'interrupteur
 *    GLOBAL que `BringService.recipientPreferences` lit avant de faire sonner :
 *    coupé, chaque émetteur lit « Bring indisponible » ; absent côté serveur :
 *    reçus ;
 *  - `notification.togetherEnabled` — « Recevoir les invitations « ensemble » »
 *    (#17990), l'interrupteur GLOBAL que `guestReceivesInvitesFrom` (#17023)
 *    lit avant qu'une invitation « regarder ensemble » parte ; absent côté
 *    serveur : reçues ;
 *  - `notification.talkieEnabled` — « Recevoir le talkie » (#20700),
 *    l'interrupteur GLOBAL que `talkieGate` (#14407) lit avant d'ouvrir une
 *    prise de parole ; absent côté serveur : reçu ;
 *  - `notification.bloodProximityEnabled` — « Quand un de mes Sangs s'approche » (#20540), la porte du push
 *    `blood_proximity` (`notifications/type-preference.ts`) ; absente côté serveur : reçue ;
 *  - `notification.voicemailEnabled` — « Messagerie » (#21180), la porte de la notification `voicemail`
 *    (message laissé après un appel manqué, `notifications/type-preference.ts`) ; absente côté serveur : reçue ;
 *  - les dix-neuf réceptions par type d'iOS (`newMessageEnabled`,
 *    `mentionEnabled`, `reactionEnabled`, le fil social…, #21807), que
 *    `isNotificationTypeEnabledByPreference` lit ; absentes côté serveur :
 *    reçues ;
 *  - `privacy.showOnlineStatus` / `showLastSeen` — `PresenceVisibilityService`
 *    et l'audience de `user:status` (`socketio/presence-audience.ts`) ;
 *  - `privacy.showReadReceipts` — `MessageReadStatusService`,
 *    `MeeshySocketIOManager` ;
 *  - `privacy.showTypingIndicator` — `PrivacyPreferencesService` ;
 *  - `privacy.hideProfileFromSearch` — toutes les recherches par identifiant
 *    (numéro, e-mail, carnet) et l'annonce « X a rejoint Meeshy » (#8104, #8105) ;
 *  - `privacy.acceptCallsFromNonContacts` — la porte de sonnerie des appels
 *    (`services/calls/callRingPolicy.ts`, #8073) ;
 *  - `privacy.notifyContactsOnReturn` — l'ÉMISSION de « X était sur Meeshy
 *    récemment » vers les amis et les porteurs du numéro ou de l'e-mail
 *    (#8285), jamais quand la présence est masquée ;
 *  - `privacy.attachCityToPublications` — « Joindre ma ville à mes publications »
 *    (spec 2026-12-06), la porte de la ville d'origine jointe à une publication
 *    (`lib/location/publication-origin.ts`) ; ABSENTE à la lecture (ancien
 *    serveur) : activée, comme son défaut serveur — le serveur l'ignore de
 *    toute façon quand elle est coupée ;
 *  - `privacy.saveMediaToGallery` — « Sauvegarder média » (#14641), la porte
 *    de l'enregistrement automatique des médias reçus dans la galerie de la
 *    coque Android (`gallery/auto-save-runtime.ts`), synchronisée avec iOS ;
 *    ABSENTE à la lecture (ancien serveur) : coupée — un média ne rejoint la
 *    galerie que si on le veut ;
 *  - `privacy.allowAnalytics` — la bascule « Analytique » (#10502), section
 *    « Données » de la Confidentialité comme sur iOS (#21807), qui gouverne le consentement que la télémétrie
 *    déclare (`lib/telemetry/analytics-consent.ts`) ; coupée ⇒ `denied`, et
 *    la passerelle ne range alors aucune ligne de comportement. OPTIONNELLE à
 *    la lecture : absente, elle reste INCONNUE, jamais un refus ni un accord ;
 *  - `message.suggestedRepliesEnabled` — « Réponses suggérées » (#22911, D4 #22886),
 *    la porte des puces de réponse au-dessus du composer
 *    (`lib/suggested-replies/setting.ts`) ; aucun lecteur serveur (les
 *    suggestions naissent et meurent sur l'appareil), mais le réglage est
 *    celui de la PERSONNE, donc synchronisé entre ses appareils ; ABSENT à la
 *    lecture (ancien document, catégorie non servie) : activé, son défaut.
 * Les vibrations (aucun lecteur serveur, aucun effet web) et le téléchargement
 * automatique des médias (#5563, issue dédiée) n'y sont PAS.
 *
 * **La lecture est une PROJECTION** : `?fields=` ne demande que ces
 * valeurs, et le décodeur n'en laisse entrer aucune autre — le cache de
 * requêtes est persisté dans le `localStorage` (`query-client.ts`). Une valeur
 * de mauvais type rend la lecture ILLISIBLE plutôt qu'une valeur devinée : une
 * bascule de confidentialité affichée à tort « désactivée » ferait croire au
 * lecteur qu'il est caché quand il ne l'est pas.
 */

export { APP_PREFERENCES_QUERY_KEY };

export type AppPreferencesDeps = { readonly source: DataSource; readonly transport: HttpTransport };

const ThemeMode = z.enum(['light', 'dark', 'auto']);

/**
 * `application.translationDisplay` (#26314) — « Traduire automatiquement ». Absent :
 * personne n'a choisi, les paires servies par le serveur puis l'original. Gardé TEL
 * QUEL, même inconnu : la loi `translation-display` lit l'illisible « original »,
 * et une valeur venue d'une app plus récente ne rend pas les autres réglages illisibles.
 * `translationLanguage` est la langue vers laquelle ce mode traduit, pour ce que le
 * serveur compose seul (notifications).
 */
const Application = z.object({ theme: ThemeMode, translationDisplay: z.optional(z.string()), translationLanguage: z.optional(z.string()) });
/**
 * Les réceptions OPTIONNELLES à la lecture : un serveur qui ne les sert pas
 * (avant #9490, #10175, #14407, #17023, #20540, #21180, ou un document écrit
 * avant leur naissance) veut dire « reçu », comme `isNotificationTypeEnabledByPreference`
 * (`services/gateway/src/services/notifications/type-preference.ts`) les lit.
 * Viennent ensuite les réceptions par type qu'iOS expose dans
 * `NotificationSettingsView` (#21807), puis les appels, le système et l'affichage
 * des pushes sur les téléphones du compte (#6722), que la passerelle applique aussi.
 */
export const RECEIVED_BY_DEFAULT = [
  'bringEnabled',
  'togetherEnabled',
  'talkieEnabled',
  'bloodProximityEnabled',
  'voicemailEnabled',
  'gameEnabled',
  'gamePhotoEnabled',
  'newMessageEnabled',
  'missedCallEnabled',
  'conversationEnabled',
  'replyEnabled',
  'mentionEnabled',
  'reactionEnabled',
  'contactRequestEnabled',
  'groupInviteEnabled',
  'memberJoinedEnabled',
  'memberLeftEnabled',
  'deviceBatteryEnabled',
  'deviceUnreachableEnabled',
  'postLikeEnabled',
  'postCommentEnabled',
  'postRepostEnabled',
  'storyReactionEnabled',
  'commentReplyEnabled',
  'commentLikeEnabled',
  'friendContentEnabled',
  'callsEnabled',
  'systemEnabled',
  'showPreview',
  'showSenderName',
  'groupNotifications',
] as const;

export type ReceivedByDefault = (typeof RECEIVED_BY_DEFAULT)[number];

const DndDay = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const DndTime = z.string();

const Notification = z.object({
  pushEnabled: z.boolean(),
  soundEnabled: z.boolean(),
  contactActivityEnabled: z.boolean(),
  bringEnabled: z.optional(z.boolean()),
  togetherEnabled: z.optional(z.boolean()),
  talkieEnabled: z.optional(z.boolean()),
  bloodProximityEnabled: z.optional(z.boolean()),
  voicemailEnabled: z.optional(z.boolean()),
  gameEnabled: z.optional(z.boolean()),
  gamePhotoEnabled: z.optional(z.boolean()),
  newMessageEnabled: z.optional(z.boolean()),
  missedCallEnabled: z.optional(z.boolean()),
  conversationEnabled: z.optional(z.boolean()),
  replyEnabled: z.optional(z.boolean()),
  mentionEnabled: z.optional(z.boolean()),
  reactionEnabled: z.optional(z.boolean()),
  contactRequestEnabled: z.optional(z.boolean()),
  groupInviteEnabled: z.optional(z.boolean()),
  memberJoinedEnabled: z.optional(z.boolean()),
  memberLeftEnabled: z.optional(z.boolean()),
  deviceBatteryEnabled: z.optional(z.boolean()),
  deviceUnreachableEnabled: z.optional(z.boolean()),
  postLikeEnabled: z.optional(z.boolean()),
  postCommentEnabled: z.optional(z.boolean()),
  postRepostEnabled: z.optional(z.boolean()),
  storyReactionEnabled: z.optional(z.boolean()),
  commentReplyEnabled: z.optional(z.boolean()),
  commentLikeEnabled: z.optional(z.boolean()),
  friendContentEnabled: z.optional(z.boolean()),
  callsEnabled: z.optional(z.boolean()),
  systemEnabled: z.optional(z.boolean()),
  showPreview: z.optional(z.boolean()),
  showSenderName: z.optional(z.boolean()),
  groupNotifications: z.optional(z.boolean()),
  dndEnabled: z.optional(z.boolean()),
  dndStartTime: z.optional(DndTime),
  dndEndTime: z.optional(DndTime),
  dndDays: z.optional(z.array(DndDay)),
  dndUtcOffsetMinutes: z.optional(z.number()),
});
const Privacy = z.object({
  showOnlineStatus: z.boolean(),
  showLastSeen: z.boolean(),
  showReadReceipts: z.boolean(),
  showTypingIndicator: z.boolean(),
  hideProfileFromSearch: z.boolean(),
  acceptCallsFromNonContacts: z.boolean(),
  notifyContactsOnReturn: z.boolean(),
  attachCityToPublications: z.optional(z.boolean()),
  saveMediaToGallery: z.optional(z.boolean()),
  allowAnalytics: z.optional(z.boolean()),
});

/** La catégorie `message` (#22911) : OPTIONNELLE en entier — un serveur qui ne la sert pas veut dire « activé ». */
const Message = z.object({ suggestedRepliesEnabled: z.optional(z.boolean()) });

const Complete = z.object({ application: Application, notification: Notification, privacy: Privacy, message: z.optional(Message) });
const Served = z.object({
  application: z.optional(Application),
  notification: z.optional(Notification),
  privacy: z.optional(Privacy),
  message: z.optional(Message),
});

export type ThemeMode = z.infer<typeof ThemeMode>;
export type DndDay = z.infer<typeof DndDay>;

export type AppPreferences = Readonly<
  z.infer<typeof Application> &
    Omit<z.infer<typeof Notification>, ReceivedByDefault> &
    Omit<z.infer<typeof Privacy>, 'saveMediaToGallery' | 'attachCityToPublications'> &
    Record<ReceivedByDefault, boolean> & {
      readonly saveMediaToGallery: boolean;
      readonly attachCityToPublications: boolean;
      readonly suggestedRepliesEnabled: boolean;
    }
>;

export type PreferencesPatch = Partial<AppPreferences>;

export type PreferenceCategory = 'application' | 'notification' | 'privacy' | 'message';

/** Chaque réglage, et la catégorie de la passerelle qui le range. */
export const APP_PREFERENCE_FIELDS = {
  translationDisplay: 'application',
  translationLanguage: 'application',
  theme: 'application',
  pushEnabled: 'notification',
  soundEnabled: 'notification',
  contactActivityEnabled: 'notification',
  bringEnabled: 'notification',
  togetherEnabled: 'notification',
  talkieEnabled: 'notification',
  bloodProximityEnabled: 'notification',
  voicemailEnabled: 'notification',
  gameEnabled: 'notification',
  gamePhotoEnabled: 'notification',
  newMessageEnabled: 'notification',
  missedCallEnabled: 'notification',
  conversationEnabled: 'notification',
  replyEnabled: 'notification',
  mentionEnabled: 'notification',
  reactionEnabled: 'notification',
  contactRequestEnabled: 'notification',
  groupInviteEnabled: 'notification',
  memberJoinedEnabled: 'notification',
  memberLeftEnabled: 'notification',
  deviceBatteryEnabled: 'notification',
  deviceUnreachableEnabled: 'notification',
  postLikeEnabled: 'notification',
  postCommentEnabled: 'notification',
  postRepostEnabled: 'notification',
  storyReactionEnabled: 'notification',
  commentReplyEnabled: 'notification',
  commentLikeEnabled: 'notification',
  friendContentEnabled: 'notification',
  callsEnabled: 'notification',
  systemEnabled: 'notification',
  showPreview: 'notification',
  showSenderName: 'notification',
  groupNotifications: 'notification',
  dndEnabled: 'notification',
  dndStartTime: 'notification',
  dndEndTime: 'notification',
  dndDays: 'notification',
  dndUtcOffsetMinutes: 'notification',
  showOnlineStatus: 'privacy',
  showLastSeen: 'privacy',
  showReadReceipts: 'privacy',
  showTypingIndicator: 'privacy',
  hideProfileFromSearch: 'privacy',
  acceptCallsFromNonContacts: 'privacy',
  notifyContactsOnReturn: 'privacy',
  attachCityToPublications: 'privacy',
  saveMediaToGallery: 'privacy',
  allowAnalytics: 'privacy',
  suggestedRepliesEnabled: 'message',
} as const satisfies Readonly<Record<keyof AppPreferences, PreferenceCategory>>;

const DND_FIELDS = ['dndEnabled', 'dndStartTime', 'dndEndTime', 'dndDays', 'dndUtcOffsetMinutes'] as const;

type PreferenceKey = keyof typeof APP_PREFERENCE_FIELDS;

const PREFERENCE_KEYS = Object.keys(APP_PREFERENCE_FIELDS) as readonly PreferenceKey[];

const FIELDS_QUERY = PREFERENCE_KEYS.map((key) => `${APP_PREFERENCE_FIELDS[key]}.${key}`).join(',');

type Receptions = { readonly [Key in ReceivedByDefault]?: boolean | undefined };

/** `fromEntries` sur la liste EXHAUSTIVE des clés : chaque clé de `ReceivedByDefault` y reçoit sa valeur. */
const receivedOrDefault = (served: Receptions): Record<ReceivedByDefault, boolean> =>
  Object.fromEntries(RECEIVED_BY_DEFAULT.map((key) => [key, served[key] ?? true])) as Record<ReceivedByDefault, boolean>;

const servedOnly = (served: Receptions): Partial<Record<ReceivedByDefault, boolean>> =>
  Object.fromEntries(
    RECEIVED_BY_DEFAULT.flatMap((key) => {
      const value = served[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );

/** « Ne pas déranger » (#6722) : cinq champs que la passerelle sert ensemble ; absents, le volet ne montre pas la section. */
const doNotDisturbServed = (served: z.infer<typeof Notification>): Partial<Pick<z.infer<typeof Notification>, (typeof DND_FIELDS)[number]>> =>
  Object.fromEntries(DND_FIELDS.flatMap((key) => (served[key] === undefined ? [] : [[key, served[key]] as const])));

const alwaysServed = ({ pushEnabled, soundEnabled, contactActivityEnabled }: z.infer<typeof Notification>) => ({ pushEnabled, soundEnabled, contactActivityEnabled });

const applicationServed = ({ theme, translationDisplay, translationLanguage }: z.infer<typeof Application>) => ({
  theme,
  ...(translationDisplay === undefined ? {} : { translationDisplay }),
  ...(translationLanguage === undefined ? {} : { translationLanguage }),
});

export function decodeAppPreferences(raw: unknown): AppPreferences | null {
  const parsed = Complete.safeParse(raw);
  if (!parsed.success) return null;
  const { allowAnalytics, attachCityToPublications, ...privacy } = parsed.data.privacy;
  return {
    ...applicationServed(parsed.data.application),
    ...alwaysServed(parsed.data.notification),
    ...receivedOrDefault(parsed.data.notification),
    ...doNotDisturbServed(parsed.data.notification),
    ...privacy,
    ...(allowAnalytics === undefined ? {} : { allowAnalytics }),
    saveMediaToGallery: parsed.data.privacy.saveMediaToGallery ?? false,
    attachCityToPublications: attachCityToPublications ?? true,
    suggestedRepliesEnabled: parsed.data.message?.suggestedRepliesEnabled ?? true,
  };
}

export function decodeServedPreferences(raw: unknown): PreferencesPatch | null {
  const parsed = Served.safeParse(raw);
  if (!parsed.success) return null;
  const notification = parsed.data.notification;
  const { allowAnalytics, saveMediaToGallery, attachCityToPublications, ...privacy } = parsed.data.privacy ?? {};
  return {
    ...(parsed.data.application === undefined ? {} : applicationServed(parsed.data.application)),
    ...(notification === undefined ? {} : { ...alwaysServed(notification), ...servedOnly(notification), ...doNotDisturbServed(notification) }),
    ...privacy,
    ...(allowAnalytics === undefined ? {} : { allowAnalytics }),
    ...(saveMediaToGallery === undefined ? {} : { saveMediaToGallery }),
    ...(attachCityToPublications === undefined ? {} : { attachCityToPublications }),
    ...(parsed.data.message?.suggestedRepliesEnabled === undefined ? {} : { suggestedRepliesEnabled: parsed.data.message.suggestedRepliesEnabled }),
  };
}

/**
 * Les DÉFAUTS d'un réglage qu'un cache persisté par une version antérieure ne porte pas encore : un réglage
 * « activé par défaut » s'y lit activé (la ville des publications, chaque réception, les réponses suggérées),
 * l'enregistrement en galerie coupé — jamais coupé faute de clé en attendant la relecture.
 */
const DEFAULTS_FOR_OLDER_CACHES: Readonly<Record<ReceivedByDefault | 'attachCityToPublications' | 'saveMediaToGallery' | 'suggestedRepliesEnabled', boolean>> = {
  ...receivedOrDefault({}),
  attachCityToPublications: true,
  saveMediaToGallery: false,
  suggestedRepliesEnabled: true,
};

export const withPreferenceDefaults = (cached: AppPreferences): AppPreferences => ({ ...DEFAULTS_FOR_OLDER_CACHES, ...cached });

export type PreferencesPatchBody = Partial<Record<PreferenceCategory, Readonly<Record<string, PreferencesPatch[keyof PreferencesPatch]>>>>;

export function preferencesPatchBody(patch: PreferencesPatch): PreferencesPatchBody {
  return PREFERENCE_KEYS.reduce<PreferencesPatchBody>((body, key) => {
    const value = patch[key];
    if (value === undefined) return body;
    const category = APP_PREFERENCE_FIELDS[key];
    return { ...body, [category]: { ...body[category], [key]: value } };
  }, {});
}

const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });

export async function loadAppPreferences(
  params: AppPreferencesDeps & { readonly signal?: AbortSignal },
): Promise<ApiResult<AppPreferences>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { fixtureAppPreferences } = await import('./fixtures-app-preferences');
    return { ok: true, data: fixtureAppPreferences() };
  }
  const result = await params.transport.request<unknown>({
    method: 'GET',
    path: `${meEndpoints.preferences}?fields=${FIELDS_QUERY}`,
    ...withSignal(params.signal),
  });
  if (!result.ok) return result;
  const preferences = decodeAppPreferences(result.data);
  return preferences === null ? { ok: false, status: 0, error: 'Réglages illisibles' } : { ok: true, data: preferences };
}

export async function patchAppPreferences(deps: AppPreferencesDeps, patch: PreferencesPatch): Promise<ApiResult<PreferencesPatch>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixturePatchAppPreferences } = await import('./fixtures-app-preferences');
    return { ok: true, data: fixturePatchAppPreferences(patch) };
  }
  const result = await deps.transport.request<unknown>({
    method: 'PATCH',
    path: meEndpoints.preferences,
    body: preferencesPatchBody(patch),
  });
  if (!result.ok) return result;
  const served = decodeServedPreferences(result.data);
  return served === null ? { ok: false, status: 0, error: 'Réglages illisibles' } : { ok: true, data: served };
}

/**
 * **TRENTE MINUTES DE FRAÎCHEUR** (#6974) — le cas le PLUS net du lot : des
 * réglages n'ont qu'un auteur, et il est assis devant l'écran. `routes/
 * settings.tsx:154` les relisait pourtant à chaque retour de focus passé les
 * 30 s du défaut (`query-client.ts:234`).
 *
 * Ce qui autorise la fenêtre : `app-preferences-actions.ts` écrit le cache aux
 * TROIS temps d'un basculement (`:62` l'avance optimiste, `:69` le retour
 * arrière sur échec, `:74` la valeur SERVIE) — un réglage changé ici n'attend
 * jamais une relecture pour s'afficher.
 *
 * Ce qui la rend sûre face à un AUTRE appareil : `user:preferences-updated
 * { userId, category }`, que la passerelle émet pour chaque catégorie écrite,
 * périme cette requête (`conversation-preferences-sync.ts`, #18914) — le
 * réglage arrive à la relecture qui suit, sans attendre la fenêtre.
 */
export const APP_PREFERENCES_STALE_TIME = 30 * 60_000;

export function appPreferencesQueryOptions(deps: AppPreferencesDeps) {
  return {
    queryKey: APP_PREFERENCES_QUERY_KEY,
    staleTime: APP_PREFERENCES_STALE_TIME,
    queryFn: async ({ signal, client }: { readonly signal?: AbortSignal; readonly client?: object }) => {
      await preferenceWritesSettled(client, APP_PREFERENCES_QUERY_KEY);
      return unwrap(await loadAppPreferences({ ...deps, ...withSignal(signal) }));
    },
  };
}
