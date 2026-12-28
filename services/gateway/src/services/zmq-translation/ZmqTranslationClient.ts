/**
 * Client ZMQ haute performance pour communication avec le service de traduction
 * Architecture: PUB/SUB + REQ/REP avec gestion asynchrone
 *
 * Architecture refactorisée:
 * - ZmqConnectionManager: Gestion des sockets (PUSH/SUB)
 * - ZmqMessageHandler: Traitement des messages reçus
 * - ZmqRequestSender: Envoi des requêtes
 * - ZmqTranslationClient: Orchestrateur principal (API publique)
 */

import { EventEmitter } from 'events';
import { ZmqConnectionManager, type ConnectionManagerConfig } from './ZmqConnectionManager';
import { ZmqMessageHandler } from './ZmqMessageHandler';
import { ZmqRequestSender } from './ZmqRequestSender';
import { readZmqToleranceConfig } from './zmqToleranceConfig';

// Re-export tous les types publics
export * from './types';

// Import types
import type {
  TranslationRequest,
  AudioProcessRequest,
  TranscriptionOnlyRequest,
  VoiceAPIRequest,
  VoiceProfileRequest,
  CacheForgetRequest,
  TranslationSkippedPayload,
  TranslationErrorPayload
} from './types';
import {
  TRANSLATION_FAILED_ERROR_CODE,
  TRANSLATION_IN_PROGRESS_ERROR_CODE,
  TRANSLATION_REJECTED_ERROR_CODE,
  UNSUPPORTED_LANGUAGE_ERROR_CODE,
} from './types';
import { SettledTranscriptions } from './SettledTranscriptions';
import { TranslationTaskProgress } from './TranslationTaskProgress';
import { TranslatorPulse } from './TranslatorPulse';
import { isTransientPoolRefusal } from './utils/zmq-helpers';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedInterval, guardedTimeout } from '../../utils/guarded-timer';
// Logger dédié pour ZmqTranslationClient
const logger = enhancedLogger.child({ module: 'ZmqTranslationClient' });


export interface TranslateTextObjectParams {
  postId: string;
  textObjectIndex: number;
  text: string;
  sourceLanguage: string;
  targetLanguages: string[];
}

/** L'échéance d'un appelant qui rend la main : passée, plus rien ne repart en son nom. */
export type TranslationDeadline = {
  readonly retryEnabled?: boolean;
  readonly timeoutMs?: number;
};

type TypedTimeoutErrors = {
  translationError: TranslationErrorPayload;
};

type TimeoutErrorEvent<E extends string> = E extends keyof TypedTimeoutErrors
  ? TypedTimeoutErrors[E]
  : Record<string, unknown>;

export interface ZMQClientStats {
  requests_sent: number;
  results_received: number;
  errors_received: number;
  pool_full_rejections: number;
  translation_skipped: number;
  translation_rejected: number;
  translation_retried: number;
  avg_response_time: number;
  uptime_seconds: number;
  memory_usage_mb: number;
}

// Tolérance ZMQ surchargeable par env (cf. zmqToleranceConfig.ts) : permet
// d'ajuster timeouts / retries / circuit-breaker en prod sans redéployer de code.
// But : ne jamais dropper une traduction tant que le translator finit par
// répondre, sans tempête de retries dupliqués.
const _zmqTolerance = readZmqToleranceConfig();

// Timeout par tentative pour une requête de traduction texte (défaut 30 s).
const ZMQ_REQUEST_TIMEOUT_MS = _zmqTolerance.requestTimeoutMs;
// Nombre de retries avant émission d'erreur (tentatives totales = +1).
const ZMQ_MAX_RETRIES = _zmqTolerance.maxRetries;
// Pipelines voix longs (voice_translate / voice_translate_async) : plusieurs
// minutes (Whisper + NLLB + Chatterbox). Re-pousser dupliquerait le job dans le
// worker pool et saturerait le CPU → un seul tir, deadman long, pas de retry.
const ZMQ_VOICE_TRANSLATE_DEADMAN_MS = _zmqTolerance.voiceTranslateDeadmanMs;

/** Le renvoi d'une tâche qui ne se renvoie pas (`retryEnabled: false`) : il n'a donc pas à en garder l'audio. */
const neverResent = async (taskId: string): Promise<string> => taskId;

// Circuit breaker : ouvre après N erreurs consécutives.
const CB_FAILURE_THRESHOLD = _zmqTolerance.cbFailureThreshold;
// Reste ouvert ce délai avant auto-reset.
const CB_COOLDOWN_MS = _zmqTolerance.cbCooldownMs;

export class ZmqTranslationClient extends EventEmitter {
  private connectionManager: ZmqConnectionManager;
  private messageHandler: ZmqMessageHandler;
  private requestSender: ZmqRequestSender;

  private host: string;
  private pushPort: number;
  private subPort: number;

  private running: boolean = false;
  private startTime: number = Date.now();

  // Polling interval ID (pour compatibilité Jest)
  private pollingIntervalId: NodeJS.Timeout | null = null;

  // Retry counts per taskId (cleaned up on completion or final timeout)
  private retryCount: Map<string, number> = new Map();

  // Ce que le translator a dit des traductions en attente (#26284)
  private readonly taskProgress = new TranslationTaskProgress();

  // Transcriptions déjà livrées : une passe en double ne les efface pas (incident 2026-08-04)
  private readonly settledTranscriptions = new SettledTranscriptions();

  private readonly pulse = new TranslatorPulse(ZMQ_REQUEST_TIMEOUT_MS);

  // Circuit breaker state
  private cbConsecutiveErrors: number = 0;
  private cbOpenedAt: number | null = null;

  // Statistiques
  private stats: ZMQClientStats = {
    requests_sent: 0,
    results_received: 0,
    errors_received: 0,
    pool_full_rejections: 0,
    translation_skipped: 0,
    translation_rejected: 0,
    translation_retried: 0,
    avg_response_time: 0,
    uptime_seconds: 0,
    memory_usage_mb: 0
  };

  constructor(
    host: string = process.env.ZMQ_TRANSLATOR_HOST || '0.0.0.0',
    pushPort: number = parseInt(process.env.ZMQ_TRANSLATOR_PUSH_PORT || '5555'),
    subPort: number = parseInt(process.env.ZMQ_TRANSLATOR_SUB_PORT || '5558')
  ) {
    super();
    this.host = host;
    this.pushPort = pushPort;
    this.subPort = subPort;

    // Créer les composants
    const config: ConnectionManagerConfig = {
      host: this.host,
      pushPort: this.pushPort,
      subPort: this.subPort
    };

    this.connectionManager = new ZmqConnectionManager(config);
    this.messageHandler = new ZmqMessageHandler();
    this.requestSender = new ZmqRequestSender(this.connectionManager);

    // Setup event forwarding from messageHandler to this client
    this.setupEventForwarding();
  }

  /**
   * Registers a timeout for a pending ZMQ request.
   *
   * Default behavior: 30s timeout + up to 4 retries with the SAME taskId. A
   * silent translator is not sent another copy: the PUSH socket still holds the
   * last one, and its queue is bounded. The attempt counts all the same.
   *
   * When `retryEnabled` is false (long voice pipelines), the function arms a
   * single long "deadman" timeout (`timeoutMs`) with no retry: the translator
   * worker pool queues the work and the result comes back asynchronously via
   * the SUB socket. Re-pushing the request would just create a parallel
   * duplicate job in the worker pool and saturate CPU.
   *
   * @param taskId - Correlation ID for the request (preserved across retries)
   * @param errorEvent - The error event payload to emit if the request fails
   * @param errorEventName - The EventEmitter event name to emit on final failure
   * @param resend - Async function that re-sends the request with the same taskId
   * @param opts.retryEnabled - When false, no retry; one shot with the long deadman
   * @param opts.timeoutMs - Override timeout (defaults to ZMQ_REQUEST_TIMEOUT_MS)
   */
  private _registerRequestTimeout<E extends string>(
    taskId: string,
    errorEventName: E,
    errorEvent: TimeoutErrorEvent<E>,
    resend: (existingTaskId: string, pendingLanguages?: string[]) => Promise<string>,
    opts: TranslationDeadline = {}
  ): void {
    const retryEnabled = opts.retryEnabled !== false;
    const timeoutMs = opts.timeoutMs ?? ZMQ_REQUEST_TIMEOUT_MS;

    this.requestSender.registerTimeout(taskId, timeoutMs, async (pendingLanguages, keepPending) => {
      if (!retryEnabled) {
        logger.error(`❌ ZMQ deadman timeout (${Math.round(timeoutMs / 1000)}s) for taskId=${taskId}, giving up (retry disabled by caller)`);
        this._forgetRequest(taskId);
        this.stats.errors_received++;
        this.emit(errorEventName, { ...errorEvent, taskId });
        return;
      }

      const retries = this.retryCount.get(taskId) ?? 0;

      if (retries < ZMQ_MAX_RETRIES) {
        const isSilent = this.pulse.isSilent();
        logger.warn(`⏱️ ZMQ timeout for taskId=${taskId} (attempt ${retries + 1}/${ZMQ_MAX_RETRIES + 1}), ${isSilent ? 'translator silent, last copy still queued' : 'retrying with same taskId'}...`);
        try {
          if (isSilent) keepPending();
          else await resend(taskId, pendingLanguages);
          this.retryCount.set(taskId, retries + 1);
          this._registerRequestTimeout(taskId, errorEventName, errorEvent, resend, opts);
        } catch (err) {
          logger.error(`❌ ZMQ retry failed for taskId=${taskId}: ${err}`);
          this._forgetRequest(taskId);
          this.stats.errors_received++;
          this.emit(errorEventName, { ...errorEvent, taskId });
        }
      } else {
        logger.error(`❌ ZMQ timeout after ${ZMQ_MAX_RETRIES + 1} attempt(s) for taskId=${taskId}, giving up`);
        this._forgetRequest(taskId);
        this.stats.errors_received++;
        this.emit(errorEventName, { ...errorEvent, taskId });
      }
    });
  }

  /**
   * Silence maximal toléré sur le SUB avant recréation du socket. Chaque ping
   * du pouls ramène un pong : 120 s sans RIEN = traducteur mort ou socket
   * zombie (incident prod 2026-07-04 : canal retour sourd pendant des heures,
   * TCP établi mais aucun message délivré à l'app).
   */
  private static readonly SUB_SILENCE_RESET_MS = 120_000;

  /**
   * Voice translation operations that must NOT be retried by the ZMQ client.
   * These are long-running pipelines (Whisper + NLLB + TTS) queued by the
   * translator's worker pool — retries would just duplicate work in the queue.
   */
  private static readonly VOICE_LONG_RUNNING_TYPES = new Set<string>([
    'voice_translate',
    'voice_translate_async',
  ]);

  private _cbIsOpen(): boolean {
    if (this.cbOpenedAt === null) return false;
    if (Date.now() - this.cbOpenedAt >= CB_COOLDOWN_MS) {
      this.cbOpenedAt = null;
      this.cbConsecutiveErrors = 0;
      logger.info('[CB] Circuit breaker reset — translator may be back');
      return false;
    }
    return true;
  }

  /** `false` : le disjoncteur est ouvert, ou le traducteur ne donne plus signe de vie. */
  isAcceptingRequests(): boolean {
    return !this._cbIsOpen() && !this.pulse.isSilent();
  }

  private _cbRecordSuccess(): void {
    this.cbConsecutiveErrors = 0;
    this.cbOpenedAt = null;
  }

  private _isPendingNonTranslationRequest(taskId: string): boolean {
    return this.requestSender.hasPendingRequest(taskId) && !this.requestSender.hasPendingTranslationRequest(taskId);
  }

  private _forgetRequest(taskId: string): void {
    this.retryCount.delete(taskId);
    this.taskProgress.forget(taskId);
  }

  private _settleLanguage(taskId: string | undefined, language: string): void {
    if (!taskId) return;
    const settled = this.requestSender.settleTranslationLanguage(taskId, language);
    if (settled === null || settled.remaining.length === 0) this._forgetRequest(taskId);
  }

  /**
   * Le translator tient encore la tâche : le budget de renvois, qui mesure son
   * SILENCE, repart de zéro. Passé le plafond, il court de nouveau.
   */
  private _keepWaiting(taskId: string): void {
    if (!this.requestSender.hasPendingTranslationRequest(taskId)) return;
    if (this.taskProgress.noteInProgress(taskId, Date.now())) this.retryCount.delete(taskId);
  }

  /**
   * Une langue a échoué pour une raison passagère (#26284). Elle reste attendue :
   * le deadman déjà armé la redemandera sous le même taskId, que la garde
   * d'ordre des éditions reconnaît. Ses essais épuisés, elle est annoncée une
   * fois, sans solder les autres langues. Une tâche qui n'est plus attendue
   * (abandonnée et déjà annoncée, rendue, ou tenue par une autre passerelle du
   * même canal) se compte sans rien annoncer. Le disjoncteur n'en compte rien : il
   * ne compte que des erreurs reçues, et celle-ci est passagère.
   */
  private _retryOrAnnounce(event: TranslationErrorPayload, taskId: string, language: string): void {
    if (!this.requestSender.hasPendingTranslationRequest(taskId)) {
      this.stats.errors_received++;
      return;
    }
    if (this.taskProgress.noteFailure(taskId, language)) {
      this.retryCount.delete(taskId);
      this.stats.translation_retried++;
      return;
    }
    this.stats.errors_received++;
    this._settleLanguage(taskId, language);
    this.emit('translationError', event);
  }

  private _cbRecordError(): void {
    this.cbConsecutiveErrors++;
    if (this.cbConsecutiveErrors >= CB_FAILURE_THRESHOLD && this.cbOpenedAt === null) {
      this.cbOpenedAt = Date.now();
      logger.warn(`[CB] Circuit breaker OPEN after ${this.cbConsecutiveErrors} consecutive errors — blocking ZMQ for ${CB_COOLDOWN_MS / 1000}s`);
    }
  }

  /**
   * Configure le forwarding des événements du handler vers le client
   */
  private setupEventForwarding(): void {
    // Translation events
    this.messageHandler.on('translationCompleted', (received) => {
      const sourceText = this.requestSender.pendingTranslationText(received.taskId);
      const event = sourceText === undefined ? received : { ...received, sourceText };
      this.stats.results_received++;
      this._cbRecordSuccess();
      // Le translator rend UNE langue par événement : solder la requête entière
      // ici désarmait deadman, retry et erreur pour toutes les autres langues,
      // qui n'avaient alors plus aucun chemin de récupération. On ne solde que
      // la langue rendue ; la requête ne tombe qu'avec sa dernière.
      this._settleLanguage(event.taskId, event.result?.targetLanguage ?? event.targetLanguage ?? '');
      this.emit('translationCompleted', event);
      // Also forward the per-messageId scoped event (ZmqMessageHandler emits
      // both) so callers — PostService's story-caption translation,
      // CallEventsHandler's call-transcription translation — can subscribe
      // narrowly instead of filtering every global translation completion
      // in the process.
      if (event.result?.messageId) {
        this.emit(`translationCompleted:${event.result.messageId}`, event);
      }
    });

    this.messageHandler.on('translationError', (event: TranslationErrorPayload) => {
      // Le translator ne publie `translation_error` que pour une traduction
      // TEXTE. Sous le taskId d'une requête audio, transcription ou voix encore
      // en attente, l'erreur est mal adressée (#18063) : la solder désarmait
      // deadman et retry d'une requête qui ne revenait plus, la compter
      // poussait le disjoncteur pour une panne qui n'en est pas une, et la
      // relayer devenait un `translation:failed` diffusé pour le message audio —
      // l'échec d'une traduction texte jamais demandée. Elle ne fait donc rien
      // d'autre qu'une ligne de journal ; la requête garde son propre chemin
      // d'échec (`audioProcessError`, `voiceAPIError`, deadman).
      if (event.taskId && this._isPendingNonTranslationRequest(event.taskId)) {
        logger.warn(`⚠️ translation_error ignoré : taskId=${event.taskId} vise une requête non texte encore en attente`);
        return;
      }

      // Une langue sans code NLLB-200 ne se servira JAMAIS : la relancer cinq
      // fois puis annoncer l'échec (`translation:failed`) était l'incident du
      // 2026-11-01. Seule SA langue se solde, sans compter d'échec au disjoncteur ;
      // son lecteur reçoit l'original.
      // Un refus de qualité (#26284) a le même sort, pour la même raison.
      const rejected = event.errorCode === TRANSLATION_REJECTED_ERROR_CODE;
      if ((rejected || event.errorCode === UNSUPPORTED_LANGUAGE_ERROR_CODE) && event.targetLanguage) {
        if (rejected) this.stats.translation_rejected++;
        this._settleLanguage(event.taskId, event.targetLanguage);
        this.emit('translationUnsupported', event);
        return;
      }

      if (event.taskId && event.errorCode === TRANSLATION_IN_PROGRESS_ERROR_CODE) {
        this._keepWaiting(event.taskId);
        return;
      }

      if (event.taskId && event.errorCode === TRANSLATION_FAILED_ERROR_CODE && event.targetLanguage) {
        this._retryOrAnnounce(event, event.taskId, event.targetLanguage);
        return;
      }

      this.stats.errors_received++;

      // Le translator publie aussi ce libellé pour chaque tâche refusée à son
      // ARRÊT : un arrêt chargé ouvrait le disjoncteur et bloquait TOUTES les
      // traductions 30 s (#17004). Le refus est neutre : il ne compte pas, et
      // ne remet pas non plus la série à zéro — ce n'est pas un succès.
      const transientRefusal = isTransientPoolRefusal(event);
      if (!transientRefusal) this._cbRecordError();

      // « pool full » est un refus TRANSITOIRE, pas un échec : le pool de
      // workers du translator est saturé à l'instant t, et la même requête
      // repasse quelques secondes plus tard. Le solder ici effaçait le budget
      // de retry ET annulait le deadman — le message n'était jamais traduit, et
      // personne ne le réessayait. Le lecteur d'une autre langue restait sur
      // l'original, définitivement (même dommage que le cas jumeau de
      // `ZmqTranslationClient.multiLanguageSettle.test.ts`).
      //
      // La machine de renvoi existe déjà : `_registerRequestTimeout` garde la
      // requête, la renvoie avec le MÊME taskId et ses seules langues encore
      // manquantes, jusqu'à `ZMQ_MAX_RETRIES`, puis émet l'échec une fois. Elle
      // ne servait qu'au translator SILENCIEUX. On la laisse simplement armée
      // plutôt que d'ouvrir une file de réessai parallèle : rien de retenu de
      // plus, aucun compteur en double.
      //
      // Un refus qui arrive pour un taskId DÉJÀ soldé (dernière langue rendue,
      // ou deadman tombé) n'a plus rien à réarmer — il s'annonce tout de suite,
      // sinon personne ne l'apprend jamais.
      if (transientRefusal) {
        this.stats.pool_full_rejections++;
        if (event.taskId && this.requestSender.hasPendingRequest(event.taskId)) return;
      }

      if (event.taskId) {
        this._forgetRequest(event.taskId);
        this.requestSender.removePendingRequest(event.taskId);
      }
      this.emit('translationError', event);
    });

    // Un texte trop long ne sera JAMAIS traduit (#17204) : le laisser armé le
    // faisait renvoyer jusqu'à ZMQ_MAX_RETRIES puis annoncer un échec. Il se
    // solde sans rien compter au disjoncteur — ce n'est ni une panne ni un
    // succès — et son lecteur garde l'original. Sans taskId (ancien
    // translator), il n'y a rien à solder. Le refus ne vise que la traduction
    // TEXTE : sous un taskId d'audio ou de voix, la requête reste armée (#18042).
    this.messageHandler.on('translationSkipped', (event: TranslationSkippedPayload) => {
      this.stats.translation_skipped++;
      if (event.taskId && this.requestSender.hasPendingTranslationRequest(event.taskId)) {
        this._forgetRequest(event.taskId);
        this.requestSender.removePendingRequest(event.taskId);
      }
      this.emit('translationSkipped', event);
    });

    // Audio events
    this.messageHandler.on('audioProcessCompleted', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      this.emit('audioProcessCompleted', event);
    });

    this.messageHandler.on('audioProcessError', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      this.emit('audioProcessError', event);
    });

    // Voice API events
    this.messageHandler.on('voiceAPISuccess', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      this.emit('voiceAPISuccess', event);
    });

    this.messageHandler.on('voiceAPIError', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      this.emit('voiceAPIError', event);
    });

    this.messageHandler.on('voiceJobProgress', (event) => {
      this.emit('voiceJobProgress', event);
    });

    // Voice Profile events
    this.messageHandler.on('voiceProfileAnalyzeResult', (event) => {
      this.retryCount.delete(event.request_id);
      this.requestSender.removePendingRequest(event.request_id);
      this.emit('voiceProfileAnalyzeResult', event);
    });

    this.messageHandler.on('voiceProfileVerifyResult', (event) => {
      this.retryCount.delete(event.request_id);
      this.requestSender.removePendingRequest(event.request_id);
      this.emit('voiceProfileVerifyResult', event);
    });

    this.messageHandler.on('voiceProfileCompareResult', (event) => {
      this.retryCount.delete(event.request_id);
      this.requestSender.removePendingRequest(event.request_id);
      this.emit('voiceProfileCompareResult', event);
    });

    this.messageHandler.on('voiceProfileError', (event) => {
      this.retryCount.delete(event.request_id);
      this.requestSender.removePendingRequest(event.request_id);
      this.emit('voiceProfileError', event);
    });

    // Transcription events
    this.messageHandler.on('transcriptionCompleted', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      this.settledTranscriptions.mark(event.taskId);
      this.emit('transcriptionCompleted', event);
    });

    this.messageHandler.on('transcriptionError', (event) => {
      this.retryCount.delete(event.taskId);
      this.requestSender.removePendingRequest(event.taskId);
      if (this.settledTranscriptions.has(event.taskId)) {
        logger.warn(
          `⚠️ transcription_error ignoré pour taskId=${event.taskId} : la transcription a déjà été livrée`
        );
        return;
      }
      this.emit('transcriptionError', event);
    });

    // Transcription ready (avant traduction)
    this.messageHandler.on('transcriptionReady', (event) => {
      this.requestSender.renewTimeout(event.taskId);
      this.emit('transcriptionReady', event);
    });

    // Translation ready events (progressive)
    this.messageHandler.on('translationReady', (event) => {
      this.emit('translationReady', event);
    });

    this.messageHandler.on('audioTranslationReady', (event) => {
      this.requestSender.renewTimeout(event.taskId);
      this.emit('audioTranslationReady', event);
    });

    this.messageHandler.on('audioTranslationsProgressive', (event) => {
      this.requestSender.renewTimeout(event.taskId);
      this.emit('audioTranslationsProgressive', event);
    });

    this.messageHandler.on('audioTranslationsCompleted', (event) => {
      this.requestSender.renewTimeout(event.taskId);
      this.emit('audioTranslationsCompleted', event);
    });

    // Voice Translation Job events
    this.messageHandler.on('voiceTranslationCompleted', (event) => {
      this.emit('voiceTranslationCompleted', event);
    });

    this.messageHandler.on('voiceTranslationFailed', (event) => {
      this.emit('voiceTranslationFailed', event);
    });

    // Story text object translation events
    this.messageHandler.on('cacheForgetDone', (event) => {
      this.emit('cacheForgetDone', event);
    });

    this.messageHandler.on('storyTextObjectTranslationCompleted', (event) => {
      this.emit('storyTextObjectTranslationCompleted', event);
    });
  }

  /**
   * Initialise le client ZMQ
   */
  async initialize(): Promise<void> {
    try {
      logger.info(`🔧 Début initialisation ZmqTranslationClient...`);

      // Initialiser le connection manager
      await this.connectionManager.initialize();

      // Démarrer l'écoute des résultats
      logger.info(`🔧 Démarrage de l'écoute des résultats...`);
      this._startResultListener();
      this.pulse.start(() => this.connectionManager.sendPing());

      this.running = true;
      logger.info('✅ ZmqTranslationClient initialisé avec succès');
      logger.info(`🔌 Socket PUSH connecté: ${this.host}:${this.pushPort} (envoi commandes)`);
      logger.info(`🔌 Socket SUB connecté: ${this.host}:${this.subPort} (réception résultats)`);

    } catch (error) {
      logger.error(`❌ Erreur initialisation ZmqTranslationClient: ${error}`);
      throw error;
    }
  }

  /**
   * Démarre l'écoute des résultats avec polling (compatible Jest)
   * COPIÉ DU FICHIER MONOLITHIQUE pour garantir compatibilité avec jest.useFakeTimers()
   */
  private async _startResultListener(): Promise<void> {
    logger.info('🎧 Démarrage écoute des résultats de traduction...');

    // Un seul receive() en vol : zeromq.js n'autorise qu'une lecture à la
    // fois par socket — l'ancien tick 100 ms relançait receive() par-dessus
    // celui en attente et jetait « Socket is busy reading » 10×/s dans un
    // catch muet. Incident prod 2026-07-04 : le canal retour est resté
    // sourd des heures sans une seule ligne de log.
    let receiveInFlight = false;
    let lastMessageAt = Date.now();
    let lastSilenceLogAt = 0;

    const checkForMessages = async () => {
      /* istanbul ignore next -- clearInterval is called in close() before this fires in tests */
      if (!this.running) {
        logger.info('🛑 Arrêt de l\'écoute - running=false');
        return;
      }

      // Watchdog : le pouls ramène un pong toutes les 15 s — un silence
      // prolongé signifie un traducteur mort ou un socket SUB zombie. Recréer
      // le socket est sans danger : PUB/SUB n'a pas d'état de session.
      // Déclenché MÊME si un receive() est en vol : un zombie a par
      // définition un receive pending éternel ; le close() du recreate le
      // rejette et libère le flag pour le nouveau socket.
      const silenceMs = Date.now() - lastMessageAt;
      if (silenceMs > ZmqTranslationClient.SUB_SILENCE_RESET_MS) {
        if (Date.now() - lastSilenceLogAt > ZmqTranslationClient.SUB_SILENCE_RESET_MS) {
          lastSilenceLogAt = Date.now();
          logger.warn(
            `⚠️ [ZMQ-SUB] Aucun message depuis ${Math.round(silenceMs / 1000)}s — recréation du socket SUB`
          );
          try {
            await this.connectionManager.recreateSubSocket();
            lastMessageAt = Date.now();
          } catch (recreateError) {
            logger.error(`❌ [ZMQ-SUB] Échec recréation du socket SUB: ${recreateError}`);
          }
        }
        return;
      }

      if (receiveInFlight) {
        return;
      }

      receiveInFlight = true;
      try {
        // #16599 — on VIDE le canal : dès qu'un résultat est traité, la
        // lecture suivante repart sans attendre le tick. Relancer au tick
        // plafonnait la passerelle à ~10 résultats/s, et le N-ième résultat
        // d'une rafale (sous-titres d'appel compris) attendait N × 100 ms.
        // Toujours un seul receive() en vol ; une erreur sort de la boucle
        // et laisse le tick relancer, sans boucle chaude.
        while (this.running) {
          const message = await this.connectionManager.receive();

          /* istanbul ignore else -- `ZmqConnectionManager.receive()` LÈVE quand aucun message n'est disponible (`throw new Error('No message available')`) : il ne rend jamais null/undefined. Vérifié le 2026-09-24. */
          if (message) {
            lastMessageAt = Date.now();
            this.pulse.heard();
            await this.messageHandler.handleMessage(message);
          }
        }
      } catch (receiveError) {
        // « No message… » est le régime normal du polling ; toute autre
        // erreur est un vrai signal et doit se voir dans les logs.
        const text = String(receiveError);
        if (!text.includes('No message') && this.running) {
          logger.error(`❌ [ZMQ-SUB] Erreur réception résultat: ${text}`);
        }
      } finally {
        receiveInFlight = false;
      }
    };

    // Démarrer le polling avec setInterval
    logger.info('🔄 Démarrage polling avec setInterval...');
    this.pollingIntervalId = guardedInterval({ name: 'zmq-result-polling', everyMs: 100, logger, run: checkForMessages }); // 100ms entre chaque vérification
    this.pollingIntervalId.unref?.();
  }

  /**
   * Envoie une requête de traduction
   */
  async sendTranslationRequest(request: TranslationRequest, deadline?: TranslationDeadline): Promise<string> {
    if (this._cbIsOpen()) {
      throw new Error('ZMQ circuit breaker OPEN: translator unavailable, request rejected');
    }
    const taskId = await this.requestSender.sendTranslationRequest(request);
    this.stats.requests_sent++;
    this._registerRequestTimeout(
      taskId,
      'translationError',
      { taskId, messageId: request.messageId, error: 'ZMQ timeout: no response from translator', conversationId: request.conversationId, metadata: {} },
      async (existingTaskId: string, pendingLanguages?: string[]) => {
        // Ne redemander QUE les langues encore manquantes : re-pousser une langue
        // déjà rendue duplique le travail du worker pool ML pour rien.
        const outstanding = pendingLanguages?.length
          ? { ...request, targetLanguages: pendingLanguages }
          : request;
        await this.requestSender.sendTranslationRequest(outstanding, existingTaskId);
        this.stats.requests_sent++;
        return existingTaskId;
      },
      deadline
    );
    return taskId;
  }

  /**
   * Envoie une requête de processing audio
   *
   * Pipeline long (Whisper + NLLB + Chatterbox, plusieurs minutes) : aucun
   * retry n'est armé, comme pour `sendTranscriptionOnlyRequest`.
   *
   * Prod incident 2026-08-06 : le timeout par défaut (30 s, retry activé)
   * était systématiquement dépassé par le pipeline complet. Le gateway
   * re-poussait le MÊME taskId toutes les 30 s (jusqu'à 5 tentatives),
   * dupliquant le job dans le worker pool ML — la contention GPU qui en
   * résultait faisait à son tour dépasser le watchdog de synthèse TTS
   * (180 s), aboutissant à un échec total et répété du même message
   * ('translation_failed') toutes les ~3 minutes, indéfiniment.
   */
  async sendAudioProcessRequest(request: Omit<AudioProcessRequest, 'type'>): Promise<string> {
    if (this._cbIsOpen()) {
      throw new Error('ZMQ circuit breaker OPEN: translator unavailable, request rejected');
    }
    const taskId = await this.requestSender.sendAudioProcessRequest(request);
    this.stats.requests_sent++;
    this._registerRequestTimeout(
      taskId,
      'audioProcessError',
      { taskId, messageId: request.messageId, attachmentId: request.attachmentId, error: 'ZMQ timeout: no response from translator' },
      async (existingTaskId: string) => {
        await this.requestSender.sendAudioProcessRequest(request, existingTaskId);
        this.stats.requests_sent++;
        return existingTaskId;
      },
      { retryEnabled: false, timeoutMs: ZMQ_VOICE_TRANSLATE_DEADMAN_MS }
    );
    return taskId;
  }

  /**
   * Envoie une requête de transcription seule
   */
  async sendTranscriptionOnlyRequest(
    request: Omit<TranscriptionOnlyRequest, 'type' | 'taskId'>
  ): Promise<string> {
    const taskId = await this.requestSender.sendTranscriptionOnlyRequest(request);
    this.stats.requests_sent++;
    this._registerRequestTimeout(
      taskId,
      'transcriptionError',
      { taskId, messageId: request.messageId, attachmentId: request.attachmentId, error: 'ZMQ timeout: no response from translator' },
      async (existingTaskId: string) => {
        await this.requestSender.sendTranscriptionOnlyRequest(request, existingTaskId);
        this.stats.requests_sent++;
        return existingTaskId;
      },
      // Whisper dépasse couramment les 30 s (42 s pour une note de 19 s en
      // prod). Re-pousser le même taskId dupliquait le job : la seconde passe
      // mourait sur le fichier temporaire nettoyé par la première et son erreur
      // écrasait une transcription déjà livrée. Même remède que les pipelines
      // voix longs — un seul tir, deadman long, pas de retry.
      { retryEnabled: false, timeoutMs: ZMQ_VOICE_TRANSLATE_DEADMAN_MS }
    );
    return taskId;
  }

  /**
   * Envoie une requête Voice API.
   *
   * Pour `voice_translate` / `voice_translate_async` (pipelines longs), aucun retry
   * n'est armé : la requête est PUSH-ée une seule fois vers le translator qui la
   * met en file dans son worker pool. La réponse remonte de manière asynchrone
   * via le canal PUB/SUB. Un deadman de 15 minutes émet `voiceAPIError` si rien
   * ne revient (le translator est probablement mort).
   *
   * Pour les autres opérations Voice API (rapides : status, list, feedback, …),
   * l'échéance de l'appelant s'applique, sinon le retry par défaut (30 s × 4).
   */
  async sendVoiceAPIRequest(request: VoiceAPIRequest, deadline?: TranslationDeadline): Promise<string> {
    const taskId = await this.requestSender.sendVoiceAPIRequest(request);
    this.stats.requests_sent++;

    const isLongRunning = ZmqTranslationClient.VOICE_LONG_RUNNING_TYPES.has(request.type);

    this._registerRequestTimeout(
      taskId,
      'voiceAPIError',
      { taskId, requestType: request.type, error: 'ZMQ timeout: no response from translator', errorCode: 'TIMEOUT' },
      isLongRunning ? neverResent : this._voiceResend(request),
      isLongRunning
        ? { retryEnabled: false, timeoutMs: ZMQ_VOICE_TRANSLATE_DEADMAN_MS }
        : deadline
    );
    return taskId;
  }

  /** À part : une fermeture écrite dans `sendVoiceAPIRequest` y retiendrait l'audio de TOUTES les demandes. */
  private _voiceResend(request: VoiceAPIRequest) {
    return async (existingTaskId: string): Promise<string> => {
      await this.requestSender.sendVoiceAPIRequest(request, existingTaskId);
      this.stats.requests_sent++;
      return existingTaskId;
    };
  }

  /**
   * Envoie une requête Voice Profile
   */
  async sendVoiceProfileRequest(request: VoiceProfileRequest, deadline?: TranslationDeadline): Promise<string> {
    const taskId = await this.requestSender.sendVoiceProfileRequest(request);
    this.stats.requests_sent++;
    this._registerRequestTimeout(
      taskId,
      'voiceProfileError',
      { request_id: taskId, error: 'ZMQ timeout: no response from translator', success: false },
      async (existingTaskId: string) => {
        await this.requestSender.sendVoiceProfileRequest(request, existingTaskId);
        this.stats.requests_sent++;
        return existingTaskId;
      },
      deadline
    );
    return taskId;
  }

  /**
   * Méthodes de compatibilité avec l'API publique originale
   */
  async translateText(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    messageId: string,
    conversationId: string,
    modelType: string = 'basic',
    deadline?: TranslationDeadline
  ): Promise<string> {
    const request: TranslationRequest = {
      messageId: messageId,
      text: text,
      sourceLanguage: sourceLanguage,
      targetLanguages: [targetLanguage],
      conversationId: conversationId,
      modelType: modelType
    };

    return await this.sendTranslationRequest(request, deadline);
  }

  async translateToMultipleLanguages(
    text: string,
    sourceLanguage: string,
    targetLanguages: string[],
    messageId: string,
    conversationId: string,
    modelType: string = 'basic'
  ): Promise<string> {
    const request: TranslationRequest = {
      messageId: messageId,
      text: text,
      sourceLanguage: sourceLanguage,
      targetLanguages: targetLanguages,
      conversationId: conversationId,
      modelType: modelType
    };

    return await this.sendTranslationRequest(request);
  }

  /** #13102 — demande au translator d'oublier des pièces ou des messages effacés. */
  sendCacheForget(request: CacheForgetRequest): Promise<void> {
    return this.requestSender.sendCacheForgetRequest(request);
  }

  /**
   * Envoie un textObject de story au pipeline de traduction.
   * Fire-and-forget: n'attend pas la réponse (gérée par Task 15 handler).
   */
  translateTextObject(params: TranslateTextObjectParams): void {
    this.requestSender.sendStoryTextObjectRequest(params).catch((err) => {
      logger.warn('translateTextObject: ZMQ send failed', { err, postId: params.postId, index: params.textObjectIndex });
    });
  }

  /** Sain tant que le traducteur répond ; un ping parti ne prouve rien, la file locale l'accepte toujours. */
  async healthCheck(): Promise<boolean> {
    try {
      if (!this.running || !this.connectionManager.getIsConnected()) {
        return false;
      }

      // Un envoi réussi ne prouve rien : le socket PUSH met en file sans traducteur.
      await this.connectionManager.sendPing();
      return !this.pulse.isSilent();

    } catch (error) {
      // Chemin NOMINAL d'un ping qui échoue : `ZmqConnectionManager.sendPing`
      // journalise puis RELANCE (`ZmqConnectionManager.ts`, `throw error;` du
      // catch de `sendPing`). Ce bloc n'a jamais été inatteignable — il portait
      // une annotation qui le disait, et un témoin le prouve désormais
      // (`__tests__/unit/services/ZmqTranslationClient.healthCheck.test.ts`).
      logger.error(`❌ Health check échoué: ${error}`);
      return false;
    }
  }

  /**
   * Récupère les statistiques
   */
  getStats(): ZMQClientStats {
    const uptime = (Date.now() - this.startTime) / 1000;

    return {
      ...this.stats,
      uptime_seconds: uptime,
      memory_usage_mb: process.memoryUsage().heapUsed / 1024 / 1024
    };
  }

  /**
   * Récupère le nombre de requêtes en cours
   */
  getPendingRequestsCount(): number {
    return this.requestSender.getPendingRequestsCount();
  }

  /**
   * Ferme le client et nettoie les ressources
   */
  async close(): Promise<void> {
    logger.info('🛑 Arrêt ZmqTranslationClient...');

    this.running = false;

    try {
      // Arrêter le polling
      if (this.pollingIntervalId) {
        clearInterval(this.pollingIntervalId);
        this.pollingIntervalId = null;
      }
      this.pulse.stop();

      // Fermer le connection manager
      await this.connectionManager.close();

      // Nettoyer les composants (requestSender.clear() annule aussi les timeouts)
      this.requestSender.clear();
      this.messageHandler.clear();
      this.retryCount.clear();
      this.taskProgress.clear();

      logger.info('✅ ZmqTranslationClient arrêté');

    } catch (error) {
      /* istanbul ignore next -- `ZmqConnectionManager.close()` attrape et n'expose rien (son catch journalise SANS relancer, contrairement à `sendPing`). Vérifié le 2026-09-24. */
      logger.error(`❌ Erreur arrêt ZmqTranslationClient: ${error}`);
    }
  }

  /**
   * Méthode de test pour vérifier la réception (pour tests)
   */
  /* istanbul ignore next -- diagnostic utility; all meaningful behaviour is covered by the other tests */
  async testReception(): Promise<void> {
    logger.info('🧪 [ZMQ-Client] Test de réception des messages...');

    // Envoyer un ping et attendre la réponse
    try {
      await this.connectionManager.sendPing();
      logger.info(`🧪 [ZMQ-Client] Ping envoyé pour test via port ${this.pushPort}`);

      // Attendre un peu pour voir si on reçoit quelque chose
      guardedTimeout({ name: 'zmq-reception-test-report', afterMs: 3000, logger, run: () => {
        logger.info(`🧪 [ZMQ-Client] Test terminé. Messages reçus: ${this.stats.results_received}`);
        logger.info(`🧪 [ZMQ-Client] Heartbeats: ${this.stats.uptime_seconds}s`);
        logger.info(`🧪 [ZMQ-Client] Running: ${this.running}`);
      } });

    } catch (error) {
      logger.error(`❌ [ZMQ-Client] Erreur test réception: ${error}`);
    }
  }
}
