/**
 * ZMQ Message Handler
 * Traite les messages reçus du service Translator (simple JSON et multipart)
 *
 * Responsabilités:
 * - Parse les messages JSON
 * - Gère les messages multipart avec binaires
 * - Route les événements selon leur type
 * - Extrait les données binaires (audio, embeddings)
 */

import { EventEmitter } from 'events';
import type {
  ZMQEvent,
  TranslationCompletedEvent,
  TranslationErrorEvent,
  TranslationSkippedEvent,
  TranslationSkippedPayload,
  TranslationErrorPayload,
  AudioProcessCompletedEvent,
  AudioProcessErrorEvent,
  VoiceAPISuccessEvent,
  VoiceAPIErrorEvent,
  VoiceJobProgressEvent,
  VoiceProfileAnalyzeResult,
  VoiceProfileVerifyResult,
  VoiceProfileCompareResult,
  VoiceProfileErrorEvent,
  TranscriptionCompletedEvent,
  TranscriptionReadyEvent,
  TranslationReadyEvent,
  AudioTranslationReadyEvent,
  AudioTranslationsProgressiveEvent,
  AudioTranslationsCompletedEvent,
  TranscriptionErrorEvent,
  VoiceTranslationCompletedEvent,
  VoiceTranslationFailedEvent,
  StoryTextObjectTranslationCompletedEvent,
  CacheForgetDoneEvent
} from './types';
import { TRANSLATION_IN_PROGRESS_ERROR_CODE } from './types';
import { extractAudioBinaryFrames } from './utils/binary-frames';
import { enhancedLogger } from '../../utils/logger-enhanced';
// Logger dédié pour ZmqMessageHandler
const logger = enhancedLogger.child({ module: 'ZmqMessageHandler' });

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** Une raison venue du fil ne remplit ni le journal ni l'événement relayé (#18064). */
const SKIP_REASON_MAX_LENGTH = 64;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};


export interface MessageHandlerStats {
  messagesProcessed: number;
  translationCompleted: number;
  translationErrors: number;
  audioCompleted: number;
  audioErrors: number;
  voiceEvents: number;
  transcriptionCompleted: number;
  transcriptionErrors: number;
  multipartMessages: number;
  voiceTranslationCompleted: number;
  voiceTranslationFailed: number;
  storyTextObjectTranslationCompleted: number;
}

export class ZmqMessageHandler extends EventEmitter {
  private processedResults = new Set<string>();

  private stats: MessageHandlerStats = {
    messagesProcessed: 0,
    translationCompleted: 0,
    translationErrors: 0,
    audioCompleted: 0,
    audioErrors: 0,
    voiceEvents: 0,
    transcriptionCompleted: 0,
    transcriptionErrors: 0,
    multipartMessages: 0,
    voiceTranslationCompleted: 0,
    voiceTranslationFailed: 0,
    storyTextObjectTranslationCompleted: 0,
  };

  /**
   * Gère un message ZMQ (simple JSON ou multipart)
   *
   * Pour les messages multipart (audio_process_completed):
   * - Frame 0: JSON metadata avec binaryFrames
   * - Frame 1+: Données binaires (audios, embeddings)
   */
  async handleMessage(message: Buffer | Buffer[]): Promise<void> {
    try {
      // Déterminer si c'est multipart
      let firstFrame: Buffer;
      let binaryFrames: Buffer[] = [];

      if (Array.isArray(message)) {
        // Multipart: premier frame = JSON, reste = binaires
        [firstFrame, ...binaryFrames] = message;
        this.stats.multipartMessages++;
      } else {
        // Simple: un seul frame JSON
        firstFrame = message;
      }

      const messageStr = firstFrame.toString('utf-8');
      const event: ZMQEvent = JSON.parse(messageStr);

      // Log multipart
      if (binaryFrames.length > 0) {
        const totalSize = binaryFrames.reduce((sum, f) => sum + f.length, 0);
        logger.info(`📦 Multipart reçu: ${binaryFrames.length} frames binaires, ${totalSize} bytes`);
      }

      this.stats.messagesProcessed++;

      // Router l'événement selon son type
      await this.routeEvent(event, binaryFrames);

    } catch (error) {
      logger.error(`❌ Erreur traitement message ZMQ: ${error}`);
    }
  }

  /**
   * Route l'événement vers le handler approprié
   */
  private async routeEvent(event: ZMQEvent, binaryFrames: Buffer[]): Promise<void> {
    switch (event.type) {
      case 'translation_completed':
        this.handleTranslationCompleted(event as TranslationCompletedEvent);
        break;

      case 'translation_error':
        this.handleTranslationError(event as TranslationErrorEvent);
        break;

      case 'translation_skipped':
        this.handleTranslationSkipped(event as TranslationSkippedEvent);
        break;

      case 'audio_process_completed':
        this.handleAudioProcessCompleted(event as unknown as AudioProcessCompletedEvent, binaryFrames);
        break;

      case 'audio_process_error':
        this.handleAudioProcessError(event as unknown as AudioProcessErrorEvent);
        break;

      case 'voice_api_success':
        this.handleVoiceAPISuccess(event as unknown as VoiceAPISuccessEvent);
        break;

      case 'voice_api_error':
        this.handleVoiceAPIError(event as unknown as VoiceAPIErrorEvent);
        break;

      case 'voice_job_progress':
        this.handleVoiceJobProgress(event as unknown as VoiceJobProgressEvent);
        break;

      case 'voice_profile_analyze_result':
        this.handleVoiceProfileAnalyze(event as unknown as VoiceProfileAnalyzeResult);
        break;

      case 'voice_profile_verify_result':
        this.handleVoiceProfileVerify(event as unknown as VoiceProfileVerifyResult);
        break;

      case 'voice_profile_compare_result':
        this.handleVoiceProfileCompare(event as unknown as VoiceProfileCompareResult);
        break;

      case 'voice_profile_error':
        this.handleVoiceProfileError(event as unknown as VoiceProfileErrorEvent);
        break;

      case 'transcription_completed':
        this.handleTranscriptionCompleted(event as unknown as TranscriptionCompletedEvent);
        break;

      case 'transcription_ready':
        // Transcription prête (avant traduction) - envoi progressif
        this.handleTranscriptionReady(event as unknown as TranscriptionReadyEvent);
        break;

      case 'audio_translation_ready':
        // Traduction unique (1 seule langue demandée)
        // Attacher les frames binaires à l'événement pour extraction
        (event as any).__binaryFrames = binaryFrames;
        this.handleAudioTranslationReady(event as unknown as AudioTranslationReadyEvent);
        break;

      case 'audio_translations_progressive':
        // Traduction progressive (multi-langues, pas la dernière)
        // Attacher les frames binaires à l'événement pour extraction
        (event as any).__binaryFrames = binaryFrames;
        this.handleAudioTranslationsProgressive(event as unknown as AudioTranslationsProgressiveEvent);
        break;

      case 'audio_translations_completed':
        // Dernière traduction terminée (multi-langues)
        // Attacher les frames binaires à l'événement pour extraction
        (event as any).__binaryFrames = binaryFrames;
        this.handleAudioTranslationsCompleted(event as unknown as AudioTranslationsCompletedEvent);
        break;

      case 'translation_ready':
        // DEPRECATED: Ancien événement conservé pour rétrocompatibilité
        this.handleTranslationReady(event as unknown as TranslationReadyEvent);
        break;

      case 'transcription_error':
        this.handleTranscriptionError(event as unknown as TranscriptionErrorEvent);
        break;

      case 'voice_translation_completed':
        this.handleVoiceTranslationCompleted(event as unknown as VoiceTranslationCompletedEvent);
        break;

      case 'voice_translation_failed':
        this.handleVoiceTranslationFailed(event as unknown as VoiceTranslationFailedEvent);
        break;

      case 'story_text_object_translation_completed':
        this.handleStoryTextObjectTranslationCompleted(event as unknown as StoryTextObjectTranslationCompletedEvent);
        break;

      case 'cache_forget_done':
        this.emit('cacheForgetDone', { requestId: (event as CacheForgetDoneEvent).requestId });
        break;

      case 'pong':
        // Gestion des réponses ping/pong (silencieux en production)
        break;

      default:
        logger.warn(`⚠️ Type d'événement inconnu: ${(event as any).type}`);
    }
  }

  /**
   * Gère un événement de traduction terminée
   */
  private handleTranslationCompleted(event: TranslationCompletedEvent): void {
    // Utiliser taskId pour la déduplication (permet la retraduction avec un nouveau taskId)
    const resultKey = `${event.taskId}_${event.targetLanguage}`;

    // Vérifier si ce taskId a déjà été traité (évite les doublons accidentels)
    if (this.processedResults.has(resultKey)) {
      return;
    }

    // VALIDATION COMPLÈTE — AVANT de consommer le slot de déduplication. Une
    // frame malformée (result absent/sans messageId) ne doit PAS marquer
    // `resultKey` comme traité : ZMQ SUB est at-least-once et un retry du
    // translator réutilise le même taskId, donc stamper le slot ici ferait
    // dropper la re-livraison VALIDE par le guard `has(resultKey)` ci-dessus —
    // le destinataire resterait bloqué sur l'original non traduit (violation
    // du Prisme). Seul un événement accepté consomme le slot.
    if (!event.result) {
      logger.error(`❌ Message sans résultat`);
      return;
    }

    if (!event.result.messageId) {
      logger.error(`❌ Message sans messageId`);
      return;
    }

    // Marquer ce task comme traité (uniquement après validation réussie)
    this.processedResults.add(resultKey);

    // Nettoyer les anciens résultats (garder seulement les 1000 derniers)
    if (this.processedResults.size > 1000) {
      const firstKey = this.processedResults.values().next().value;
      this.processedResults.delete(firstKey);
    }

    this.stats.translationCompleted++;

    const payload = {
      taskId: event.taskId,
      result: event.result,
      targetLanguage: event.targetLanguage,
      metadata: event.metadata || {}
    };

    // Emit the global event for legacy listeners (message translation pipeline,
    // tests). Also emit a per-messageId scoped event so per-story listeners can
    // subscribe narrowly (`translationCompleted:${messageId}`) instead of
    // filtering every global event with O(stories × global_events) overhead.
    this.emit('translationCompleted', payload);
    if (event.result?.messageId) {
      this.emit(`translationCompleted:${event.result.messageId}`, payload);
    }
  }

  /**
   * Gère un événement d'erreur de traduction
   */
  private handleTranslationError(event: TranslationErrorEvent): void {
    this.stats.translationErrors++;

    // Les champs viennent du fil : chacun est filtré par type avant d'être
    // relayé, comme ceux de `translation_skipped` (#18063).
    const payload: TranslationErrorPayload = {
      ...(nonEmptyString(event.taskId) ? { taskId: event.taskId } : {}),
      messageId: typeof event.messageId === 'string' ? event.messageId : '',
      error: typeof event.error === 'string' ? event.error : 'unknown error',
      conversationId: typeof event.conversationId === 'string' ? event.conversationId : '',
      ...(nonEmptyString(event.errorCode) ? { errorCode: event.errorCode } : {}),
      ...(nonEmptyString(event.targetLanguage) ? { targetLanguage: event.targetLanguage } : {}),
      metadata: isPlainObject(event.metadata) ? event.metadata : {}
    };

    if (payload.errorCode === TRANSLATION_IN_PROGRESS_ERROR_CODE) {
      logger.info(`⏳ Traduction encore en cours pour ${payload.messageId}`);
    } else {
      logger.error(`❌ Erreur traduction: ${payload.error} pour ${payload.messageId}`);
    }

    this.emit('translationError', payload);
  }

  /**
   * Un texte que le translator ne traduira jamais (#17204). Ce n'est pas une
   * erreur : le lecteur garde l'original.
   */
  private handleTranslationSkipped(event: TranslationSkippedEvent): void {
    const payload: TranslationSkippedPayload = {
      ...(typeof event.taskId === 'string' && event.taskId ? { taskId: event.taskId } : {}),
      messageId: typeof event.messageId === 'string' ? event.messageId : '',
      conversationId: typeof event.conversationId === 'string' ? event.conversationId : '',
      reason: typeof event.reason === 'string' ? event.reason.slice(0, SKIP_REASON_MAX_LENGTH) : 'unknown',
      ...(typeof event.length === 'number' ? { length: event.length } : {}),
      ...(typeof event.max_length === 'number' ? { maxLength: event.max_length } : {}),
    };
    logger.info(`⏭️ Traduction ignorée (${payload.reason}) pour ${payload.messageId}`);
    this.emit('translationSkipped', payload);
  }

  /**
   * Gère un événement de processing audio terminé (MULTIPART)
   */
  private handleAudioProcessCompleted(event: AudioProcessCompletedEvent, binaryFrames: Buffer[]): void {
    // Deduplication by taskId (retries reuse the same taskId)
    const resultKey = `audio_${event.taskId}`;
    if (this.processedResults.has(resultKey)) {
      logger.info(`⏭️ Audio process déjà traité (taskId=${event.taskId}), ignoré`);
      return;
    }

    // VALIDATION COMPLÈTE — AVANT de consommer le slot de déduplication, par
    // symétrie stricte avec `handleTranslationCompleted`. Une frame sans
    // `messageId` ne peut pas être persistée en aval (la transcription et les
    // audios traduits n'ont aucun message auquel s'attacher) ; comme ZMQ SUB est
    // at-least-once et qu'un retry du translator réutilise le même taskId,
    // stamper le slot ici ferait dropper la re-livraison VALIDE par le guard
    // `has(resultKey)` ci-dessus — le message resterait sans transcription ni
    // audios. Seul un événement accepté consomme le slot.
    if (!event.messageId) {
      logger.error(`❌ Audio process sans messageId (taskId=${event.taskId})`);
      return;
    }

    this.processedResults.add(resultKey);
    if (this.processedResults.size > 1000) {
      const firstKey = this.processedResults.values().next().value;
      this.processedResults.delete(firstKey);
    }

    logger.info(`🎤 Audio process terminé: ${event.messageId}`);
    if (event.transcription?.text) {
      logger.info(`   📝 Transcription: ${event.transcription.text.length} caractères`);
    }
    logger.info(`   🌍 Traductions audio: ${event.translatedAudios?.length || 0} versions`);

    // ═══════════════════════════════════════════════════════════════
    // EXTRACTION DES BINAIRES DEPUIS FRAMES MULTIPART
    // ═══════════════════════════════════════════════════════════════
    const { audioBinaries, embeddingBinary, invalidFrameKeys } = extractAudioBinaryFrames(
      (event as any).binaryFrames,
      binaryFrames
    );
    for (const key of invalidFrameKeys) {
      logger.warn(`   ⚠️ Frame index invalide pour ${key}`);
    }

    // Enrichir translatedAudios avec les données binaires
    const enrichedTranslatedAudios = (event.translatedAudios ?? []).map(audio => {
      const audioBinary = audioBinaries.get(audio.targetLanguage);
      return {
        ...audio,
        // Ajouter le Buffer binaire pour sauvegarde directe
        _audioBinary: audioBinary || null
      };
    });

    // Enrichir newVoiceProfile avec l'embedding binaire
    let enrichedVoiceProfile = (event as any).newVoiceProfile || null;
    if (enrichedVoiceProfile && embeddingBinary) {
      enrichedVoiceProfile = {
        ...enrichedVoiceProfile,
        _embeddingBinary: embeddingBinary
      };
    }

    logger.info(`   ✅ Multipart décodé: ${audioBinaries.size} audios, embedding=${!!embeddingBinary}`);

    this.stats.audioCompleted++;

    // Émettre l'événement de succès audio avec binaires
    this.emit('audioProcessCompleted', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      transcription: event.transcription,
      translatedAudios: enrichedTranslatedAudios, // Avec _audioBinary
      voiceModelUserId: event.voiceModelUserId,
      voiceModelQuality: event.voiceModelQuality,
      processingTimeMs: event.processingTimeMs,
      newVoiceProfile: enrichedVoiceProfile, // Avec _embeddingBinary
      ...(event.postId && event.postMediaId ? { postId: event.postId, postMediaId: event.postMediaId } : {}),
    });
  }

  /**
   * Gère un événement d'erreur de processing audio
   */
  private handleAudioProcessError(event: AudioProcessErrorEvent): void {
    logger.error(`❌ Audio process erreur: ${event.messageId} - ${event.error}`);

    this.stats.audioErrors++;

    // Émettre l'événement d'erreur audio
    this.emit('audioProcessError', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      error: event.error,
      errorCode: event.errorCode
    });
  }

  /**
   * Gère un événement de succès Voice API
   */
  private handleVoiceAPISuccess(event: VoiceAPISuccessEvent): void {
    logger.info(`🎤 Voice API success: ${event.taskId} (${event.processingTimeMs}ms)`);

    this.stats.voiceEvents++;

    // Émettre l'événement de succès Voice API
    this.emit('voiceAPISuccess', {
      taskId: event.taskId,
      requestType: event.requestType,
      result: event.result,
      processingTimeMs: event.processingTimeMs,
      timestamp: event.timestamp
    });
  }

  /**
   * Gère un événement d'erreur Voice API
   */
  private handleVoiceAPIError(event: VoiceAPIErrorEvent): void {
    logger.error(`❌ Voice API error: ${event.taskId} - ${event.errorCode}: ${event.error}`);

    this.stats.voiceEvents++;

    // Émettre l'événement d'erreur Voice API
    this.emit('voiceAPIError', {
      taskId: event.taskId,
      requestType: event.requestType,
      error: event.error,
      errorCode: event.errorCode,
      timestamp: event.timestamp
    });
  }

  /**
   * Gère un événement de progression Voice Job
   */
  private handleVoiceJobProgress(event: VoiceJobProgressEvent): void {
    logger.info(`📊 Voice job progress: ${event.jobId} - ${event.progress}% (${event.currentStep})`);

    this.stats.voiceEvents++;

    // Émettre l'événement de progression
    this.emit('voiceJobProgress', {
      taskId: event.taskId,
      jobId: event.jobId,
      progress: event.progress,
      currentStep: event.currentStep,
      timestamp: event.timestamp
    });
  }

  /**
   * Gère un événement d'analyse de profil vocal
   */
  private handleVoiceProfileAnalyze(event: VoiceProfileAnalyzeResult): void {
    if (event.success) {
      logger.info(`🎤 Voice profile analyzed: ${event.request_id} - quality: ${event.quality_score}`);
    } else {
      logger.error(`❌ Voice profile analyze failed: ${event.request_id} - ${event.error}`);
    }

    this.stats.voiceEvents++;

    this.emit('voiceProfileAnalyzeResult', event);
  }

  /**
   * Gère un événement de vérification de profil vocal
   */
  private handleVoiceProfileVerify(event: VoiceProfileVerifyResult): void {
    if (event.success) {
      logger.info(`🎤 Voice profile verified: ${event.request_id} - match: ${event.is_match}, score: ${event.similarity_score}`);
    } else {
      logger.error(`❌ Voice profile verify failed: ${event.request_id} - ${event.error}`);
    }

    this.stats.voiceEvents++;

    this.emit('voiceProfileVerifyResult', event);
  }

  /**
   * Gère un événement de comparaison de profils vocaux
   */
  private handleVoiceProfileCompare(event: VoiceProfileCompareResult): void {
    if (event.success) {
      logger.info(`🎤 Voice profiles compared: ${event.request_id} - match: ${event.is_match}, score: ${event.similarity_score}`);
    } else {
      logger.error(`❌ Voice profile compare failed: ${event.request_id} - ${event.error}`);
    }

    this.stats.voiceEvents++;

    this.emit('voiceProfileCompareResult', event);
  }

  /**
   * Gère un événement d'erreur de profil vocal
   */
  private handleVoiceProfileError(event: VoiceProfileErrorEvent): void {
    logger.error(`❌ Voice profile error: ${event.request_id} - ${event.error}`);

    this.stats.voiceEvents++;

    this.emit('voiceProfileError', event);
  }

  /**
   * Gère un événement de transcription terminée
   */
  private handleTranscriptionCompleted(event: TranscriptionCompletedEvent): void {
    logger.info(`📝 Transcription terminée: ${event.messageId}`);
    if (event.transcription?.text) {
      logger.info(`   📝 Texte: ${event.transcription.text.length} caractères`);
    }
    if (event.transcription?.language) {
      logger.info(`   🌍 Langue: ${event.transcription.language}`);
    }

    this.stats.transcriptionCompleted++;

    // Émettre l'événement de succès transcription
    this.emit('transcriptionCompleted', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      transcription: event.transcription,
      processingTimeMs: event.processingTimeMs
    });
  }

  /**
   * Gère un événement de transcription prête (AVANT traduction).
   * Permet d'envoyer la transcription au client immédiatement,
   * sans attendre que la traduction soit terminée.
   */
  private handleTranscriptionReady(event: TranscriptionReadyEvent): void {
    logger.info(`📤 Transcription READY (avant traduction): ${event.messageId}`);
    if (event.transcription?.text) {
      logger.info(`   📝 Texte: ${event.transcription.text.length} caractères`);
    }
    if (event.transcription?.language) {
      logger.info(`   🌍 Langue: ${event.transcription.language}`);
    }
    if (event.transcription?.speakerCount) {
      logger.info(`   🎤 Speakers: ${event.transcription.speakerCount}`);
    }

    // Émettre l'événement de transcription prête (avant traduction)
    this.emit('transcriptionReady', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      transcription: event.transcription,
      processingTimeMs: event.processingTimeMs,
      postId: event.postId,
      postMediaId: event.postMediaId,
    });
  }

  /**
   * Gère un événement de traduction individuelle prête.
   * Permet d'envoyer chaque traduction dès qu'elle est prête,
   * sans attendre que toutes les traductions soient terminées.
   * @deprecated Utilisez handleAudioTranslationReady, handleAudioTranslationsProgressive ou handleAudioTranslationsCompleted
   */
  private handleTranslationReady(event: TranslationReadyEvent): void {
    logger.info(`🌍 Translation READY (progressive - DEPRECATED): ${event.messageId}`);
    logger.info(`   🔊 Langue: ${event.language}`);
    logger.info(`   📝 Segments: ${event.translatedAudio.segments?.length || 0}`);

    // Émettre l'événement de traduction prête (progressive)
    this.emit('translationReady', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      language: event.language,
      translatedAudio: event.translatedAudio
    });
  }

  /**
   * Gère un événement de traduction audio unique (1 seule langue demandée).
   * Événement final pour les traductions mono-langue.
   */
  private handleAudioTranslationReady(event: AudioTranslationReadyEvent & { binaryFrames?: any }): void {
    logger.info(`🎯 AUDIO_TRANSLATION_READY (langue unique): ${event.messageId}`);
    logger.info(`   🔊 Langue: ${event.language}`);
    logger.info(`   📝 Segments: ${event.translatedAudio.segments?.length || 0}`);

    // Extraire le binaire audio depuis les frames multipart
    let audioBinary: Buffer | null = null;
    const binaryFrames = (event as any).__binaryFrames;

    if (binaryFrames && binaryFrames.length > 0) {
      // binaryFrames[0] = premier binaire audio (le JSON a déjà été extrait en amont)
      audioBinary = binaryFrames[0];
      logger.info(`   📦 Audio binaire extrait: ${audioBinary.length} bytes`);
    }

    // Enrichir l'audio traduit avec le binaire
    const enrichedTranslatedAudio = {
      ...event.translatedAudio,
      _audioBinary: audioBinary
    };

    // Émettre l'événement de traduction unique prête
    // Utilise translatedAudio (singulier) comme audioTranslationsProgressive/Completed
    this.emit('audioTranslationReady', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      language: event.language,
      translatedAudio: enrichedTranslatedAudio
    });
  }

  /**
   * Gère un événement de traduction progressive (multi-langues, pas la dernière).
   * Permet d'envoyer chaque traduction au fur et à mesure.
   */
  private handleAudioTranslationsProgressive(event: AudioTranslationsProgressiveEvent & { binaryFrames?: any }): void {
    logger.info(`🔄 AUDIO_TRANSLATIONS_PROGRESSIVE: ${event.messageId}`);
    logger.info(`   🔊 Langue: ${event.language}`);
    logger.info(`   📝 Segments: ${event.translatedAudio.segments?.length || 0}`);

    // Extraire le binaire audio depuis les frames multipart
    let audioBinary: Buffer | null = null;
    const binaryFrames = (event as any).__binaryFrames;

    if (binaryFrames && binaryFrames.length > 0) {
      // binaryFrames[0] = premier binaire audio (le JSON a déjà été extrait en amont)
      audioBinary = binaryFrames[0];
      logger.info(`   📦 Audio binaire extrait: ${audioBinary.length} bytes`);
    }

    // Enrichir l'audio traduit avec le binaire
    const enrichedTranslatedAudio = {
      ...event.translatedAudio,
      _audioBinary: audioBinary
    };

    // Émettre l'événement de traduction progressive
    this.emit('audioTranslationsProgressive', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      language: event.language,
      translatedAudio: enrichedTranslatedAudio
    });
  }

  /**
   * Gère un événement de dernière traduction terminée (multi-langues).
   * Signale que toutes les traductions sont complètes.
   */
  private handleAudioTranslationsCompleted(event: AudioTranslationsCompletedEvent & { binaryFrames?: any }): void {
    logger.info(`✅ AUDIO_TRANSLATIONS_COMPLETED (dernière): ${event.messageId}`);
    logger.info(`   🔊 Langue: ${event.language}`);
    logger.info(`   📝 Segments: ${event.translatedAudio.segments?.length || 0}`);

    // Extraire le binaire audio depuis les frames multipart
    let audioBinary: Buffer | null = null;
    const binaryFrames = (event as any).__binaryFrames;

    if (binaryFrames && binaryFrames.length > 0) {
      // binaryFrames[0] = premier binaire audio (le JSON a déjà été extrait en amont)
      audioBinary = binaryFrames[0];
      logger.info(`   📦 Audio binaire extrait: ${audioBinary.length} bytes`);
    }

    // Enrichir l'audio traduit avec le binaire
    const enrichedTranslatedAudio = {
      ...event.translatedAudio,
      _audioBinary: audioBinary
    };

    // Émettre l'événement de traductions complétées
    this.emit('audioTranslationsCompleted', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      language: event.language,
      translatedAudio: enrichedTranslatedAudio
    });
  }

  /**
   * Gère un événement d'erreur de transcription
   */
  private handleTranscriptionError(event: TranscriptionErrorEvent): void {
    logger.error(`❌ Transcription error: ${event.messageId} - ${event.error}`);

    this.stats.transcriptionErrors++;

    // Émettre l'événement d'erreur transcription
    this.emit('transcriptionError', {
      taskId: event.taskId,
      messageId: event.messageId,
      attachmentId: event.attachmentId,
      error: event.error,
      errorCode: event.errorCode
    });
  }

  /**
   * Gère un événement de job de traduction audio terminé
   */
  private handleVoiceTranslationCompleted(event: VoiceTranslationCompletedEvent): void {
    logger.info(`🎤 Voice translation job completed: ${event.jobId}`);
    if (event.result) {
      const transcription = event.result.originalAudio?.transcription;
      if (transcription) {
        logger.info(`   📝 Original: ${transcription.length} caractères`);
        logger.info(`   🌍 Langue: ${event.result.originalAudio.language}`);
      }
      if (event.result.translations?.length) {
        const langs = event.result.translations.map(t => t.targetLanguage).join(', ');
        logger.info(`   🌍 Traductions: ${event.result.translations.length} versions (${langs})`);
      }
    }

    this.stats.voiceTranslationCompleted++;

    // Émettre l'événement de job terminé
    this.emit('voiceTranslationCompleted', {
      jobId: event.jobId,
      status: event.status,
      userId: event.userId,
      timestamp: event.timestamp,
      result: event.result
    });
  }

  /**
   * Gère un événement de job de traduction audio échoué
   */
  private handleVoiceTranslationFailed(event: VoiceTranslationFailedEvent): void {
    logger.error(`❌ Voice translation job failed: ${event.jobId} - ${event.error}`);

    this.stats.voiceTranslationFailed++;

    // Émettre l'événement de job échoué
    this.emit('voiceTranslationFailed', {
      jobId: event.jobId,
      status: event.status,
      userId: event.userId,
      timestamp: event.timestamp,
      error: event.error,
      errorCode: event.errorCode
    });
  }

  /**
   * Gère un événement de traduction de textObject de story terminée
   */
  private handleStoryTextObjectTranslationCompleted(event: StoryTextObjectTranslationCompletedEvent): void {
    logger.info(`📖 StoryTextObject translation completed: postId=${event.postId}, index=${event.textObjectIndex}`);

    this.stats.storyTextObjectTranslationCompleted++;

    this.emit('storyTextObjectTranslationCompleted', {
      postId: event.postId,
      textObjectIndex: event.textObjectIndex,
      translations: event.translations,
      ...(event.sourceVersion ? { sourceVersion: event.sourceVersion } : {}),
    });
  }

  /**
   * Récupère les statistiques du handler
   */
  getStats(): MessageHandlerStats {
    return { ...this.stats };
  }

  /**
   * Réinitialise les statistiques
   */
  resetStats(): void {
    this.stats = {
      messagesProcessed: 0,
      translationCompleted: 0,
      translationErrors: 0,
      audioCompleted: 0,
      audioErrors: 0,
      voiceEvents: 0,
      transcriptionCompleted: 0,
      transcriptionErrors: 0,
      multipartMessages: 0,
      voiceTranslationCompleted: 0,
      voiceTranslationFailed: 0,
      storyTextObjectTranslationCompleted: 0,
    };
  }

  /**
   * Nettoie les ressources
   */
  clear(): void {
    this.processedResults.clear();
    this.resetStats();
  }
}
