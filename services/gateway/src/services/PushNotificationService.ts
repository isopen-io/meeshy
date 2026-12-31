/**
 * Push Notification Service
 *
 * Handles sending push notifications via:
 * - Firebase Cloud Messaging (FCM) - iOS, Android, Web
 * - Apple Push Notification Service (APNS) - iOS native, VoIP calls
 *
 * @module services/PushNotificationService
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import { CALL_PUSH_TTL_MS } from '@meeshy/shared/types/call-rules';
import { enhancedLogger, performanceLogger } from '../utils/logger-enhanced';
import { CircuitBreaker, circuitBreakerManager } from '../utils/circuitBreaker';
import { webPushFor } from './web-push-config';
import { androidNotificationConfig } from './android-push-config';
import { withRecipient } from './push-recipient';
import { withoutCipherKeyMaterial } from './push-cipher-material';
import {
  isNotificationRevocationPush,
  NOTIFICATION_REVOCATION_TTL_MS,
} from './notifications/notificationRevocationPush';
import type { NotificationPreference } from '@meeshy/shared/types/preferences';
import { applyUserPreferences, isCallPushDataType, type PushUnread } from './push-delivery-preferences';
import { pushPayloadForToken, pushRoutingClientOf, tokenRendersPushFromData, tokenRoutesPushType } from './push-type-routing';
import { apnsThreadIdOf, loggableCollapseId } from './notifications/push-thread';
import { isBadgeSyncPush } from './notifications/badgeSyncPush';
import { sendViaPushToTalk, type PushToTalkTransport } from './talkie/pushToTalkApns';
import { sendViaLiveActivity, sendViaLiveActivityUpdate, type LiveActivityEndState, type LiveActivityTarget } from './notifications/liveActivityApns';
import type { SharedLocationArrivalLiveActivityState, SharedLocationLiveActivityUpdateOptions } from '@meeshy/shared/types/shared-location-live-activity';
import {
  APNS_PERMANENT_REASONS,
  apnsFailureOutcome,
  circuitOpenError,
  fcmFailureVerdict,
  fcmRejectionOutcome,
  type FcmSendOutcome,
  isRetryableApnsReason,
  isRetryableFcmCode,
} from './pushFailureClassification';
import { apnsReady, pushTransportConfigFromEnv, type PushTransports } from './push-transport-config';
import { keepTokensOfLiveSessions } from './pushTokenSessions';

const pushLogger = enhancedLogger.child({ module: 'PushNotificationService' });

// ============================================
// TYPES
// ============================================

export interface PushNotificationPayload {
  title: string;
  /**
   * Optional subtitle, displayed natively by iOS between title and body on
   * lock-screen banners. Used for group/global message notifications to
   * carry the conversation name (e.g. "Meeshy Global") while keeping the
   * title focused on the sender. Survives iOS Communication Notification
   * rewriting (INSendMessageIntent.donate) which can mutate the title.
   * Android/FCM web push ignore subtitle gracefully.
   */
  subtitle?: string;
  body: string;
  /**
   * Pure background push (APNs `apns-push-type: background`, priority 5,
   * `content-available: 1`, NO alert/sound/badge): a data-only wake for
   * signals the user must never see as a banner — e.g. `call_cancel`, which
   * stops CallKit ringing on a device whose socket never came up, or
   * `notification_revoked`, which retires a banner already delivered. On FCM
   * the flag makes the message DATA-ONLY on every platform (no `notification`
   * block, no `webpush.notification`, `aps` reduced to `content-available`):
   * a `notification` block is rendered by the SYSTEM while the app is
   * backgrounded, and the handler that must act never runs. NEVER use the
   * `voip` type for such signals: every VoIP push must report a new incoming
   * call to CallKit or the system kills the app.
   */
  silent?: boolean;
  /**
   * GW8 — préférence utilisateur `soundEnabled:false` : la bannière reste
   * visible mais AUCUN son n'est joué (clé `sound` omise côté APNs/FCM).
   * Distinct de `silent` (push background invisible). Posé uniquement par
   * `applyDeliveryPreferences`, jamais par un producteur.
   */
  muted?: boolean;
  data?: Record<string, string>;
  link?: string;
  badge?: number;
  sound?: string;
  // For iOS
  category?: string;
  /** Le fil d'une conversation : iOS empile, Android et le web en font le `tag` qui remplace (`push-thread.ts`). */
  threadId?: string;
  /** Le fil lu par iOS SEUL (`aps.thread-id`), qui regroupe sans remplacer : le jeu (`push-thread.ts`). */
  apnsThreadId?: string;
  // For VoIP calls
  callId?: string;
  callerName?: string;
  callerAvatar?: string;
  // APNs collapse-id: allows replacing an existing notification in Notification Center
  collapseId?: string;
  /**
   * iOS `aps.interruption-level` (iOS 15+). `time-sensitive` passe les modes de
   * concentration que l'utilisateur a ouverts à Meeshy, jamais le bouton
   * silencieux ; `critical` exige l'entitlement Critical Alerts ET l'autorisation
   * `.criticalAlert` de l'utilisateur. Absent = `active` (le défaut d'Apple).
   */
  interruptionLevel?: 'passive' | 'active' | 'time-sensitive' | 'critical';
  /** Son CRITIQUE (`aps.sound = { critical: 1, name, volume }`), avec `interruptionLevel: 'critical'` seulement. */
  criticalSound?: { volume: number };
  /** Durée de vie du push : expiration APNs et TTL FCM Android — une sonnerie périmée ne doit pas sonner. */
  ttlMs?: number;
  /**
   * FCM Android en DATA-ONLY : le client rend lui-même (service au premier plan,
   * flux alarme). Un bloc `notification` serait rendu par le système et le
   * gestionnaire du client ne tournerait jamais app fermée (le Bring, #13936).
   */
  dataOnlyOnAndroid?: boolean;
}

export interface PushResult {
  success: boolean;
  tokenId: string;
  error?: string;
  /**
   * True when the token itself is not at fault: the server's own provider client is not
   * initialised (#26126), or `error` represents a transient provider-side failure (APNs
   * InternalServerError/ServiceUnavailable, FCM messaging/internal-error, etc.)
   * rather than a permanently invalid token. `handleFailedToken` uses this to
   * avoid deactivating healthy tokens during an Apple/Google outage.
   */
  transient?: boolean;
}

export interface SendPushOptions {
  userId: string;
  payload: PushNotificationPayload;
  // Optional: target specific token types. `pushtotalk` (#17142) is never a default: only the talkie wake asks for it.
  types?: ('apns' | 'fcm' | 'voip' | 'pushtotalk')[];
  // Optional: target specific platforms
  platforms?: ('ios' | 'android' | 'web')[];
  // Skip the DND-hours/days check in `isPushAllowed` — for call-management
  // pushes only (incoming VoIP ring, its silent cancel, answered-elsewhere).
  // A DND schedule is meant for message notifications; every comparable
  // product (FaceTime, WhatsApp, Signal) still rings through it. Note (GW6):
  // call pushes are a dedicated category — `isPushAllowed` short-circuits on
  // `callsEnabled` alone for them, so neither this flag nor `pushEnabled:
  // false` governs call pushes (see isCallRelatedPush / the isCallPush
  // early-return). `pushEnabled: false` still blocks every NON-call push —
  // except the `notification_revoked` control push, classified by its DATA
  // TYPE and governed by no preference at all (see `applyUserPreferences`).
  bypassDnd?: boolean;
  /**
   * Contourne l'intégralité d'`applyUserPreferences` (#14472) : ni `pushEnabled`,
   * ni Ne pas déranger, ni les préférences de livraison. Drapeau interne,
   * jamais sérialisé dans le payload — posé par les builders Bring seulement
   * (`buildBringRingPushes` / `buildBringStoppedPushes`) ; le type de données
   * seul n'autorise plus rien.
   */
  bypassDeliveryPreferences?: boolean;
  /** Le non-lu, calculé SEULEMENT si un appareil peut recevoir ce push (#26453). */
  unread?: () => Promise<PushUnread>;
  /** Les préférences que le producteur vient de lire pour ce destinataire : elles ne sont pas relues. */
  preferences?: NotificationPreference;
}

// ============================================
// CONFIGURATION
// ============================================

const config = pushTransportConfigFromEnv(process.env);

// ============================================
// TRANSIENT ERROR CLASSIFICATION
// ============================================

// Up to 2 retries (3 attempts total) with exponential backoff before a
// transient failure is surfaced as a real delivery failure.
const PUSH_RETRY_MAX_ATTEMPTS = 2;
const PUSH_RETRY_BASE_DELAY_MS = 200;
const FCM_PROVIDER_HEALTH_WINDOW_MS = 10 * 60_000;

/**
 * Le son APNs : le nom, ou le dictionnaire CRITIQUE quand le producteur l'a
 * demandé avec le niveau `critical` — jamais l'un sans l'autre.
 */
function apnsSoundOf(payload: PushNotificationPayload): string | { critical: 1; name: string; volume: number } {
  const name = payload.sound || 'default';
  return payload.criticalSound && payload.interruptionLevel === 'critical'
    ? { critical: 1, name, volume: Math.min(1, Math.max(0, payload.criticalSound.volume)) }
    : name;
}

// ============================================
// SERVICE CLASS
// ============================================

export class PushNotificationService {
  private prisma: PrismaClient;
  private firebaseMessaging: any = null;
  // Two APNs Provider instances: one for sandbox (debug builds, aps-environment=development),
  // one for production (TestFlight/App Store, aps-environment=production). The token's
  // apnsEnvironment field decides which one is used. Same Apple p8 key works for both —
  // only the host differs (api.sandbox.push.apple.com vs api.push.apple.com), set via the
  // `production` boolean of @parse/node-apn's Provider.
  private apnsClientProduction: any = null;
  private apnsClientSandbox: any = null;
  private initialized = false;
  private initializing: Promise<void> | null = null;

  // Circuit breakers prevent hammering FCM/APNs during outages.
  // OPEN after 5 consecutive failures; recovers after 60s with 2 probe successes.
  private fcmCircuitBreaker = new CircuitBreaker({
    name: 'FCM',
    failureThreshold: 5,
    failureWindowMs: 60_000,
    resetTimeoutMs: 60_000,
    successThreshold: 2,
    timeout: 10_000,
    fallback: () => { throw circuitOpenError('FCM'); },
  });
  private apnsCircuitBreaker = new CircuitBreaker({
    name: 'APNS',
    failureThreshold: 5,
    failureWindowMs: 60_000,
    resetTimeoutMs: 60_000,
    successThreshold: 2,
    timeout: 10_000,
    fallback: () => { throw circuitOpenError('APNS'); },
  });

  // Dernière livraison FCM réussie par plateforme : un refus d'identifiants n'accuse le jeton que si Firebase
  // livre ailleurs sur la même plateforme (#18910).
  private fcmLastDeliveryAt = new Map<string, number>();

  // In-flight deactivation guard: prevents duplicate DB writes when the same
  // token fails multiple concurrent sends (e.g. a burst of push requests).
  private deactivatingTokenIds = new Set<string>();

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    // Les deux disjoncteurs existaient sans être ENREGISTRÉS : la table servie
    // par `/health/circuit-breakers` (#4219) ne montrait donc que `cacheStore`.
    // Un disjoncteur absent du registre est un disjoncteur qu'aucun écran ne
    // peut voir s'ouvrir.
    circuitBreakerManager.register('fcm', this.fcmCircuitBreaker);
    circuitBreakerManager.register('apns', this.apnsCircuitBreaker);
  }

  /**
   * Sleep helper, broken out so tests can stub it to skip real backoff delays.
   */
  private async wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Ouvre les transports au premier envoi. Les envois qui arrivent pendant l'ouverture l'attendent, ils ne la rejouent pas. */
  initialize(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    this.initializing ??= this.openTransports().finally(() => { this.initializing = null; });
    return this.initializing;
  }

  private async openTransports(): Promise<void> {
    if (!config.enabled) {
      pushLogger.info('Push notifications disabled');
      this.initialized = true;
      return;
    }

    // Initialize Firebase Admin SDK
    if (config.fcmEnabled && config.firebaseCredentialsPath) {
      try {
        const { getApps, initializeApp, cert } = await import('firebase-admin/app');
        const { getMessaging } = await import('firebase-admin/messaging');
        const fs = await import('fs');
        const path = await import('path');

        const credentialsPath = path.resolve(config.firebaseCredentialsPath);

        if (fs.existsSync(credentialsPath) && fs.statSync(credentialsPath).isFile()) {
          const serviceAccount = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));

          if (!getApps().length) {
            initializeApp({
              credential: cert(serviceAccount),
            });
          }

          this.firebaseMessaging = getMessaging();
          pushLogger.info('Firebase Admin SDK initialized');
        } else {
          const reason = fs.existsSync(credentialsPath) ? 'path is a directory, not a file' : 'file not found';
          pushLogger.warn('Firebase credentials invalid', { credentialsPath, reason });
        }
      } catch (error) {
        pushLogger.error('Failed to initialize Firebase', { error });
      }
    }

    // Initialize APNS clients (one per environment)
    if (apnsReady(config)) {
      try {
        const apn = await import('@parse/node-apn').catch(() => null);

        if (apn) {
          const baseTokenOptions = {
            token: {
              key: config.apns.keyPath || config.apns.keyContent,
              keyId: config.apns.keyId,
              teamId: config.apns.teamId,
            },
          };

          this.apnsClientProduction = new apn.Provider({
            ...baseTokenOptions,
            production: true,
          });
          this.apnsClientSandbox = new apn.Provider({
            ...baseTokenOptions,
            production: false,
          });

          pushLogger.info('APNS clients initialized');
        } else {
          pushLogger.warn('@parse/node-apn not installed, APNS push disabled');
        }
      } catch (error) {
        pushLogger.error('Failed to initialize APNS', { error });
      }
    }

    this.initialized = true;
  }

  /** Les transports qui peuvent RÉELLEMENT partir (#17249) : un client initialisé, pas une variable posée. */
  async deliveryTransports(): Promise<PushTransports> {
    await this.initialize();
    return { apns: config.enabled && !!this.apnsClientProduction && !!this.apnsClientSandbox, fcm: config.enabled && !!this.firebaseMessaging };
  }

  /**
   * Send push notification to a user
   */
  async sendToUser(options: SendPushOptions): Promise<PushResult[]> {
    await this.initialize();

    if (!config.enabled) {
      return [];
    }

    const { userId, types, platforms } = options;

    // The `ENABLE_VOIP_PUSH` kill switch must gate every path that can reach
    // a `voip` token, not just a narrow helper — the real incoming-call push
    // (CallEventsHandler) calls sendToUser({ types: ['voip'] }) directly.
    // Excluding `voip` here means a disabled kill switch never even queries
    // voip tokens, rather than querying them and failing the send later.
    const requestedTypes = types && types.length > 0 ? types : (['apns', 'fcm', 'voip'] as const);
    const effectiveTypes = config.voipEnabled
      ? requestedTypes
      : requestedTypes.filter((type) => type !== 'voip');

    if (effectiveTypes.length === 0) {
      return [];
    }

    // Build query for user's push tokens
    const whereClause: any = {
      userId,
      isActive: true,
      type: { in: effectiveTypes },
    };

    if (platforms && platforms.length > 0) {
      whereClause.platform = { in: platforms };
    }

    // Get user's active push tokens
    const activeTokens = await this.prisma.pushToken.findMany({
      where: whereClause,
      select: {
        id: true,
        token: true,
        type: true,
        platform: true,
        bundleId: true,
        apnsEnvironment: true,
        appVersion: true,
        sessionId: true,
      },
    });

    // #9616 — un jeton dont la session est morte (révoquée, échue) ne part pas, même si son retrait a été manqué.
    const liveTokens = await keepTokensOfLiveSessions(this.prisma, userId, activeTokens);

    // #10267 — un type neuf ne part que vers les appareils qui savent l'ouvrir (`push-type-routing.ts`). Un jeton
    // PushToTalk (#17142) n'est enregistré QUE par un client qui sait le traiter : il porte sa capacité.
    const pushType = options.payload.data?.type;
    const tokens = liveTokens.filter((token) => token.type === 'pushtotalk' || tokenRoutesPushType(token, pushType));

    if (tokens.length === 0) {
      pushLogger.debug('No active tokens found for user', { userId, pushType, excluded: activeTokens.length });
      return [];
    }

    // Après les jetons (#26453) : préférences et non-lu ne se lisent que pour un appareil qui existe.
    const preferredPayload = await applyUserPreferences(this.prisma, options);
    if (!preferredPayload) {
      pushLogger.info('Push blocked by user preferences', { userId });
      return [];
    }
    const effectivePayload = withoutCipherKeyMaterial(preferredPayload);

    // Fan out to every device token in parallel: a user's devices are
    // independent, and each provider call is wrapped in a CircuitBreaker with a
    // 10s timeout plus retries. A sequential loop lets one slow/timing-out token
    // stall delivery to all the user's other healthy devices. Each token's
    // follow-up DB write targets a distinct row and handleFailedToken is guarded
    // per-tokenId, so concurrent execution is safe.
    const results = await Promise.all(
      tokens.map(async (tokenRecord): Promise<PushResult> => {
        try {
          let result: PushResult;
          // #21180 — un type neuf qui est un message se replie vers l'appareil qui ne le route pas encore.
          const tokenPayload = pushPayloadForToken(tokenRecord, effectivePayload);

          if (tokenRecord.type === 'fcm') {
            result = await this.sendViaFCM(tokenRecord, withRecipient(tokenPayload, userId));
          } else if (tokenRecord.type === 'apns') {
            result = await this.sendViaAPNS(tokenRecord, withRecipient(tokenPayload, userId), false);
          } else if (tokenRecord.type === 'voip') {
            result = await this.sendViaAPNS(tokenRecord, withRecipient(tokenPayload, userId), true);
          } else if (tokenRecord.type === 'pushtotalk') {
            result = await sendViaPushToTalk(this.apnsTransport('sendViaPushToTalk'), tokenRecord, tokenPayload);
          } else {
            result = { success: false, tokenId: tokenRecord.id, error: `Unknown token type: ${tokenRecord.type}` };
          }

          // Handle failed tokens
          if (!result.success) {
            await this.handleFailedToken(tokenRecord.id, result.error || 'Unknown error', result.transient);
            return result;
          }

          // The push was delivered. Bookkeeping (lastUsedAt / failure reset) is
          // best-effort: a DB hiccup here must not flip a delivered push to
          // failed, which would make callers retry and double-send.
          try {
            await this.prisma.pushToken.update({
              where: { id: tokenRecord.id },
              data: {
                lastUsedAt: new Date(),
                failedAttempts: 0,
                lastError: null,
              },
            });
          } catch (updateError) {
            pushLogger.warn('Failed to update push token bookkeeping after successful send', {
              tokenId: tokenRecord.id,
              error: updateError instanceof Error ? updateError.message : 'Unknown error',
            });
          }

          return result;
        } catch (error) {
          const errorMsg = error instanceof Error ? error.message : 'Unknown error';
          await this.handleFailedToken(tokenRecord.id, errorMsg);
          return { success: false, tokenId: tokenRecord.id, error: errorMsg };
        }
      })
    );

    return results;
  }

  /**
   * Send notification via Firebase Cloud Messaging
   */
  private async sendViaFCM(
    tokenRecord: { id: string; token: string; platform: string; bundleId?: string | null; appVersion?: string | null },
    payload: PushNotificationPayload
  ): Promise<PushResult> {
    if (!this.firebaseMessaging) {
      return { success: false, tokenId: tokenRecord.id, error: 'Firebase not initialized', transient: true };
    }

    try {
      // Un push SILENCIEUX est DATA-ONLY sur toutes les plateformes, et le
      // ring Android l'est aussi. Un message FCM portant un bloc
      // `notification` est rendu par le SYSTÈME quand l'app est backgroundée
      // ou tuée : `onMessageReceived` ne s'exécute JAMAIS — le full-screen
      // ring (MeeshyFcmService), les handlers stop-ring
      // (call_cancel/call_answered_elsewhere) et la révocation
      // (`notification_revoked`) seraient donc morts précisément dans le
      // scénario pour lequel ils existent ; sur le web, le SDK afficherait
      // une bannière VIDE sans jamais appeler `onBackgroundMessage`. Le
      // title/body localisés serveur du ring voyagent DANS data pour que le
      // client rende sa notification d'appel dans la langue résolue de
      // l'utilisateur (Prisme). Vers l'Android natif, TOUT push est data-only
      // (#19091) : son pipeline rend la bannière et y scelle le verrou PIN.
      const isCallPush = isCallPushDataType(payload.data?.type);
      const isBadgeOnly = isBadgeSyncPush(payload);
      const dataOnly =
        payload.silent === true ||
        isBadgeOnly ||
        ((tokenRecord.platform === 'android' || tokenRecord.platform === 'web') && isCallPush) ||
        (tokenRecord.platform === 'android' && payload.dataOnlyOnAndroid === true) ||
        tokenRendersPushFromData({
          platform: tokenRecord.platform,
          bundleId: tokenRecord.bundleId ?? null,
          appVersion: tokenRecord.appVersion ?? null,
        });

      const message: any = dataOnly
        ? {
            token: tokenRecord.token,
            data: {
              ...(payload.data || {}),
              ...(payload.title ? { title: payload.title } : {}),
              ...(payload.body ? { body: payload.body } : {}),
            },
          }
        : {
            token: tokenRecord.token,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: payload.data || {},
          };

      // Platform-specific options
      if (tokenRecord.platform === 'ios' && isBadgeOnly) {
        // #18910 — la pastille seule : `aps = { badge }`, ni alert ni son ni mutable-content ni
        // content-available ; `alert` + priorité 5 en en-têtes, remplaçable par `collapse-id`.
        message.apns = {
          headers: { 'apns-push-type': 'alert', 'apns-priority': '5' },
          payload: { aps: { badge: payload.badge } },
        };
      } else if (tokenRecord.platform === 'ios' && payload.silent === true) {
        // Background pur, miroir exact du chemin APNs direct : `content-available`
        // seul, sans alert ni mutable-content (Apple rejette la combinaison),
        // `apns-push-type: background` + priorité 5 en en-têtes.
        message.apns = {
          headers: { 'apns-push-type': 'background', 'apns-priority': '5' },
          payload: { aps: { 'content-available': 1 } },
        };
      } else if (tokenRecord.platform === 'ios') {
        // `content-available: 1` wakes the app in the background even when it
        // has been swiped away, which is the only path that runs the
        // `application(_:didReceiveRemoteNotification:fetchCompletionHandler:)`
        // delegate. That delegate calls `PushDeliveryReceiptService.ack`, which
        // posts `mark-as-received` and lets the sender's checkmark flip from
        // ✓ to ✓✓ even when the recipient never foregrounds the app.
        //
        // When a `subtitle` is provided, we MUST use the structured `alert`
        // object (with title/subtitle/body) — the flat top-level
        // `notification.title/body` from FCM does NOT carry subtitle, so iOS
        // would silently drop it. Setting `aps.alert` here overrides the flat
        // one as APNs honours the more specific payload.
        const apsBase: Record<string, unknown> = {
          badge: payload.badge,
          ...(payload.muted ? {} : { sound: apnsSoundOf(payload) }),
          ...(payload.interruptionLevel ? { 'interruption-level': payload.interruptionLevel } : {}),
          category: payload.category,
          'thread-id': apnsThreadIdOf(payload),
          'mutable-content': 1,
          'content-available': 1,
        };
        if (payload.subtitle) {
          apsBase.alert = {
            title: payload.title,
            subtitle: payload.subtitle,
            body: payload.body,
          };
        }
        message.apns = {
          payload: {
            aps: apsBase,
          },
        };
      } else if (tokenRecord.platform === 'android') {
        // `notificationCount` is the Android analog of `aps.badge`: launchers
        // that support badging render it on the app icon. Forwarding it keeps
        // the Android launcher badge in sync with the unread count carried by
        // the push payload — the same F1 guarantee already wired for iOS above,
        // which otherwise leaves the Android badge frozen when the app is closed.
        // Data-only : pas de sous-bloc notification non plus — il
        // réintroduirait le rendu système que le data-only vient d'éviter.
        // TTL aligné sur la fenêtre de sonnerie serveur (call-rules) pour les
        // APPELS : sans lui FCM garde le message ~4 semaines et un téléphone
        // qui resurgit du hors-réseau sonne plein écran pour un appel mort
        // depuis longtemps (et un stop-ring plus vieux que la sonnerie n'a
        // plus rien à éteindre).
        //
        // La RÉVOCATION attend plus longtemps — la bannière qu'elle retire
        // attend aussi — mais elle attend BORNÉ : FCM ne stocke que 100
        // messages non-collapsibles par appareil hors ligne avant de tout
        // jeter, et une purge de post à large audience évincerait sinon les
        // pushes de vrais messages en attente pour cet appareil.
        message.android = dataOnly
          ? {
              priority: 'high',
              ...(isCallPush ? { ttl: CALL_PUSH_TTL_MS } : {}),
              ...(payload.ttlMs !== undefined && !isCallPush ? { ttl: payload.ttlMs } : {}),
              ...(isNotificationRevocationPush(payload) ? { ttl: NOTIFICATION_REVOCATION_TTL_MS } : {}),
            }
          : {
              priority: 'high',
              notification: androidNotificationConfig(payload, {
                client: pushRoutingClientOf({ platform: tokenRecord.platform, bundleId: tokenRecord.bundleId ?? null }),
              }),
            };
      } else if (tokenRecord.platform === 'web') {
        Object.assign(message, webPushFor(payload, { isCallPush, dataOnly, callTtlMs: CALL_PUSH_TTL_MS }));
      }

      if (payload.collapseId) {
        message.android = {
          ...message.android,
          collapseKey: payload.collapseId,
        };
        if (message.apns) {
          message.apns.headers = {
            ...message.apns.headers,
            'apns-collapse-id': payload.collapseId,
          };
        }
      }

      const fcmCorr = {
        tokenId: tokenRecord.id,
        platform: tokenRecord.platform,
        collapseId: loggableCollapseId(payload)
      };
      const outcome = await this.fcmCircuitBreaker.execute(() =>
        performanceLogger.withTiming(
          'push.sendViaFCM',
          () => this.sendFcmWithRetry(message, fcmCorr),
          fcmCorr
        )
      );
      if (outcome.rejection) {
        pushLogger.warn('push.sendViaFCM.rejected', { ...fcmCorr, errorCode: outcome.rejection.code });
        const providerHealthy = this.fcmDeliveredRecentlyOn(tokenRecord.platform);
        return { success: false, tokenId: tokenRecord.id, ...fcmRejectionOutcome(outcome.rejection, { providerHealthy }) };
      }
      this.fcmLastDeliveryAt.set(tokenRecord.platform, Date.now());
      pushLogger.info('push.sendViaFCM.success', fcmCorr);
      return { success: true, tokenId: tokenRecord.id };
    } catch (error: any) {
      // Handle specific FCM errors
      const errorCode = error?.code || error?.errorInfo?.code;

      pushLogger.warn('push.sendViaFCM.failure', {
        tokenId: tokenRecord.id,
        platform: tokenRecord.platform,
        collapseId: loggableCollapseId(payload),
        errorCode,
        errorMessage: error?.message
      });

      // Firebase a répondu sur le jeton par une valeur (plus haut) : une exception est une panne du fournisseur,
      // un délai dépassé ou un disjoncteur ouvert — jamais la faute du jeton.
      return { success: false, tokenId: tokenRecord.id, error: error.message || 'FCM error', transient: true };
    }
  }

  private fcmDeliveredRecentlyOn(platform: string): boolean {
    const at = this.fcmLastDeliveryAt.get(platform);
    return at !== undefined && Date.now() - at <= FCM_PROVIDER_HEALTH_WINDOW_MS;
  }

  /**
   * Sends via FCM, retrying transient provider errors (`messaging/internal-error`,
   * etc.) with exponential backoff. A rejection of the token or of the message
   * (unregistered, malformed) is Firebase ANSWERING, not Firebase failing: it is
   * returned as a value, so the circuit breaker only counts provider faults.
   */
  private async sendFcmWithRetry(message: unknown, corr: Record<string, unknown>): Promise<FcmSendOutcome> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.firebaseMessaging!.send(message);
        return { rejection: null };
      } catch (error: any) {
        const code = error?.code || error?.errorInfo?.code;
        if (!isRetryableFcmCode(code) || attempt >= PUSH_RETRY_MAX_ATTEMPTS) {
          if (fcmFailureVerdict(code) === 'provider-outage') throw error;
          return { rejection: { code, message: error?.message || code } };
        }
        pushLogger.warn('push.sendViaFCM.retry', { ...corr, attempt: attempt + 1, code });
        await this.wait(PUSH_RETRY_BASE_DELAY_MS * 2 ** attempt);
      }
    }
  }

  /**
   * Send notification via Apple Push Notification Service.
   *
   * Routes to either the sandbox or production APNs Provider based on the
   * token's `apnsEnvironment`. Sandbox tokens (from iOS debug builds) MUST
   * be sent via `api.sandbox.push.apple.com`; production tokens (TestFlight,
   * App Store) MUST be sent via `api.push.apple.com`. Cross-routing returns
   * `BadDeviceToken` from Apple — this is exactly the bug this method fixes.
   */
  private async sendViaAPNS(
    tokenRecord: {
      id: string;
      token: string;
      bundleId?: string | null;
      apnsEnvironment?: string | null;
    },
    payload: PushNotificationPayload,
    isVoIP: boolean
  ): Promise<PushResult> {
    const env = tokenRecord.apnsEnvironment === 'development' ? 'sandbox' : 'production';
    const client = env === 'sandbox' ? this.apnsClientSandbox : this.apnsClientProduction;

    if (!client) {
      return { success: false, tokenId: tokenRecord.id, error: `APNS ${env} client not initialized`, transient: true };
    }

    try {
      const apn = await import('@parse/node-apn');
      const notification = new apn.Notification();

      const isSilent = payload.silent === true && !isVoIP;
      const isBadgeOnly = isBadgeSyncPush(payload);
      if (isBadgeOnly) {
        // #18910 — `aps = { badge }` seul : ni alert, ni son (une pastille ne montre rien).
        notification.alert = undefined as never;
        notification.sound = undefined as never;
        notification.badge = payload.badge as number;
      } else if (isSilent) {
        // Explicitly strip every user-visible field — a background push that
        // carries an alert/sound/badge is rejected or displayed by APNs.
        notification.alert = undefined as never;
        notification.sound = undefined as never;
        notification.badge = undefined as never;
      } else {
        notification.alert = {
          title: payload.title,
          body: payload.body,
          ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
        };

        if (payload.badge !== undefined) {
          notification.badge = payload.badge;
        }

        // GW8 — `muted` = bannière visible sans son : la clé `sound` doit être
        // ABSENTE du payload compilé (une valeur vide/inconnue rejouerait le
        // son par défaut côté APNs).
        notification.sound = payload.muted ? (undefined as never) : apnsSoundOf(payload);
        if (payload.interruptionLevel) {
          notification.aps = { ...notification.aps, 'interruption-level': payload.interruptionLevel };
        }
      }
      notification.topic = isVoIP
        ? config.apns.voipBundleId
        : (tokenRecord.bundleId || config.apns.bundleId);

      if (isVoIP) {
        notification.pushType = 'voip';
        notification.priority = 10; // Immediate delivery for calls
      } else if (isBadgeOnly) {
        notification.pushType = 'alert';
        notification.priority = 5;
      } else if (isSilent) {
        // Apple requires `apns-push-type: background` + priority 5 for pure
        // content-available pushes; priority 10 on a background push is
        // rejected/deprioritized by APNs.
        notification.pushType = 'background';
        notification.priority = 5;
      }

      // Expiration alignée sur la fenêtre de sonnerie (call-rules), miroir du TTL
      // FCM Android : sans elle APNs peut livrer un ring VoIP ou un stop-ring
      // périmé à la reconnexion — CallKit fait sonner le téléphone pour un
      // appel missed depuis longtemps. Classé par le TYPE de données, pas par
      // `silent` : la révocation d'une bannière est silencieuse aussi, et elle
      // doit attendre un téléphone hors réseau aussi longtemps qu'APNs le permet.
      const isCallPush = isVoIP || isCallPushDataType(payload.data?.type);
      if (isCallPush) {
        notification.expiry = Math.floor(Date.now() / 1000) + CALL_PUSH_TTL_MS / 1000;
      } else if (payload.ttlMs !== undefined) {
        notification.expiry = Math.floor((Date.now() + payload.ttlMs) / 1000);
      }

      if (payload.category) {
        (notification as any).category = payload.category;
      }

      const threadId = apnsThreadIdOf(payload);
      if (threadId) {
        notification.threadId = threadId;
      }

      // mutable-content routes ALERT pushes through the Notification Service
      // Extension; it has no meaning on a background push (Apple rejects the
      // combination), so only set it on visible notifications.
      if (!isSilent && !isBadgeOnly) {
        notification.mutableContent = true;
      }

      if (payload.collapseId) {
        notification.collapseId = payload.collapseId;
      }

      // `content-available: 1` wakes the app in the background so the silent
      // push handler in `AppDelegate` can post the delivery receipt
      // (`PushDeliveryReceiptService.ack`). Without this, an offline recipient
      // never triggers `mark-as-received` and the sender's checkmark stays at
      // ✓ until the recipient manually foregrounds the app.
      if (!isVoIP && !isBadgeOnly) {
        notification.contentAvailable = true;
      }

      if (payload.data) {
        notification.payload = { ...payload.data };
      } else {
        notification.payload = {};
      }

      // Include VoIP call fields in payload for PushKit handling
      if (isVoIP) {
        if (payload.callId) notification.payload.callId = payload.callId;
        if (payload.callerName) notification.payload.callerName = payload.callerName;
        if (payload.callerAvatar) notification.payload.callerAvatar = payload.callerAvatar;
      }

      const apnsCorr = {
        tokenId: tokenRecord.id,
        apnsEnv: env,
        topic: notification.topic,
        isVoIP,
        bundleId: tokenRecord.bundleId ?? undefined,
        collapseId: loggableCollapseId(payload)
      };
      const result = await this.apnsCircuitBreaker.execute(() =>
        performanceLogger.withTiming(
          'push.sendViaAPNS',
          () => this.sendApnsWithRetry(client, notification, tokenRecord.token, apnsCorr),
          apnsCorr
        )
      );

      if (result.failed.length > 0) {
        const failure = result.failed[0];
        const { error, transient } = apnsFailureOutcome(failure);
        pushLogger.warn('push.sendViaAPNS.failure', {
          ...apnsCorr,
          reason: error,
          statusCode: failure.status
        });
        return { success: false, tokenId: tokenRecord.id, error, transient };
      }

      pushLogger.info('push.sendViaAPNS.success', apnsCorr);
      return { success: true, tokenId: tokenRecord.id };
    } catch (error: any) {
      pushLogger.warn('push.sendViaAPNS.failure', {
        tokenId: tokenRecord.id,
        apnsEnv: env,
        isVoIP,
        errorMessage: error?.message
      });
      // Une exception n'est jamais la faute du jeton : réseau, disjoncteur ouvert, client APNs.
      return { success: false, tokenId: tokenRecord.id, error: error.message || 'APNS error', transient: true };
    }
  }

  private apnsTransport(step: string): PushToTalkTransport {
    return {
      hasClient: (env) => !!(env === 'sandbox' ? this.apnsClientSandbox : this.apnsClientProduction),
      send: (env, notification, token, corr) => this.apnsCircuitBreaker.execute(() => performanceLogger.withTiming(`push.${step}`,
        () => this.sendApnsWithRetry(env === 'sandbox' ? this.apnsClientSandbox : this.apnsClientProduction, notification, token, corr), corr)),
      defaultBundleId: config.apns.bundleId,
      log: (event, fields) => (event === 'success' ? pushLogger.info : pushLogger.warn).call(pushLogger, `push.${step}.${event}`, fields),
    };
  }

  async sendLiveActivityEnd(target: LiveActivityTarget, state: LiveActivityEndState): Promise<PushResult> {
    await this.initialize();
    return !config.enabled ? { success: false, tokenId: 'live-activity', error: 'Push disabled' } : sendViaLiveActivity(this.apnsTransport('sendLiveActivityEnd'), target, state);
  }

  async sendLiveActivityUpdate(target: LiveActivityTarget, state: SharedLocationArrivalLiveActivityState, options: SharedLocationLiveActivityUpdateOptions): Promise<PushResult> {
    await this.initialize();
    return !config.enabled ? { success: false, tokenId: 'live-activity', error: 'Push disabled' } : sendViaLiveActivityUpdate(this.apnsTransport('sendLiveActivityUpdate'), target, state, options);
  }

  /**
   * Sends via APNs, retrying transient provider reasons (`InternalServerError`,
   * `ServiceUnavailable`, `TooManyRequests`, `Shutdown`) with exponential
   * backoff. Permanent reasons (`BadDeviceToken`, `Unregistered`, ...) are
   * returned on the first attempt — retrying a dead token wastes round-trips.
   */
  private async sendApnsWithRetry(
    client: { send: (notification: unknown, token: string) => Promise<unknown> },
    notification: unknown,
    token: string,
    corr: Record<string, unknown>
  ): Promise<{ failed: Array<{ response?: { reason?: string }; status?: number | string }>; sent: unknown[] }> {
    for (let attempt = 0; ; attempt++) {
      const result = (await client.send(notification, token)) as {
        failed: Array<{ response?: { reason?: string }; status?: number | string }>;
        sent: unknown[];
      };
      const reason = result.failed[0]?.response?.reason;
      if (result.failed.length === 0 || !isRetryableApnsReason(reason) || attempt >= PUSH_RETRY_MAX_ATTEMPTS) {
        return result;
      }
      pushLogger.warn('push.sendViaAPNS.retry', { ...corr, attempt: attempt + 1, reason });
      await this.wait(PUSH_RETRY_BASE_DELAY_MS * 2 ** attempt);
    }
  }

  /**
   * Handle failed token delivery.
   * Uses an in-flight guard to prevent duplicate DB writes when the same
   * token fails multiple concurrent sends in a burst scenario.
   *
   * `transient` failures (Apple/Google provider-side outages, already retried
   * by `sendApnsWithRetry`/`sendFcmWithRetry`) are logged but never count
   * toward the 3-strike deactivation threshold — the token itself is fine,
   * only the provider had a hiccup.
   */
  private async handleFailedToken(tokenId: string, error: string, transient = false): Promise<void> {
    if (this.deactivatingTokenIds.has(tokenId)) {
      pushLogger.debug('handleFailedToken skipped (already in-flight)', { tokenId });
      return;
    }
    if (transient) {
      pushLogger.warn('Push delivery failed transiently, token left active', { tokenId, error });
      return;
    }
    this.deactivatingTokenIds.add(tokenId);
    try {
      const token = await this.prisma.pushToken.findUnique({
        where: { id: tokenId },
        select: { failedAttempts: true },
      });

      if (!token) return;

      const newFailedAttempts = token.failedAttempts + 1;

      // Deactivate token after 3 consecutive failures, or immediately when the
      // provider says the token itself is permanently invalid
      const shouldDeactivate = newFailedAttempts >= 3 ||
        error === 'TOKEN_INVALID' ||
        APNS_PERMANENT_REASONS.has(error) ||
        error.includes('NotRegistered') ||
        error.includes('InvalidRegistration');

      await this.prisma.pushToken.update({
        where: { id: tokenId },
        data: {
          failedAttempts: newFailedAttempts,
          lastError: error,
          isActive: !shouldDeactivate,
        },
      });

      if (shouldDeactivate) {
        pushLogger.warn('Token deactivated', {
          tokenId,
          failedAttempts: newFailedAttempts,
          reason: error
        });
      }
    } finally {
      this.deactivatingTokenIds.delete(tokenId);
    }
  }

  /**
   * Shutdown the service
   */
  async shutdown(): Promise<void> {
    if (this.apnsClientProduction) {
      await this.apnsClientProduction.shutdown();
    }
    if (this.apnsClientSandbox) {
      await this.apnsClientSandbox.shutdown();
    }
    this.initialized = false;
  }
}

/** Le seul exemplaire de la passerelle : ses disjoncteurs sont ceux que l'écran d'administration montre (#26468). */
let pushNotificationServiceInstance: PushNotificationService | null = null;

export function getPushNotificationService(prisma: PrismaClient): PushNotificationService {
  if (!pushNotificationServiceInstance) {
    pushNotificationServiceInstance = new PushNotificationService(prisma);
  }
  return pushNotificationServiceInstance;
}
