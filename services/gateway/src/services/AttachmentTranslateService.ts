/**
 * AttachmentTranslateService - Dispatcher for attachment translation
 *
 * Routes translation requests to the appropriate service based on attachment type:
 * - audio/* → AudioTranslateService
 * - image/* → ImageTranslateService (stub)
 * - video/* → VideoTranslateService (stub)
 * - application/pdf, text/* → DocumentTranslateService (stub)
 */

import { readStoredFileBytes } from './attachments/atRest/atRestFiles';
import { gatedVoiceClone, reusableVoiceTracks, userIdOfParticipant, voiceOwnerOfAttachment } from './voice-cloning-gate';
import { PrismaClient, type Prisma } from '@meeshy/shared/prisma/client';
import { randomUUID } from 'crypto';
import path from 'path';
import { AudioTranslateService } from './AudioTranslateService';
import { ZmqTranslationClient } from './zmq-translation';
import { MultiLevelJobMappingCache } from './MultiLevelJobMappingCache';
import type { VoiceTranslationResult, ServiceResult } from '@meeshy/shared/types';
import type { AttachmentTranscription, AttachmentTranslations } from '@meeshy/shared/types/attachment-audio';
import {
  attachmentTranslateSelect,
  type AttachmentTranslateRowPayload,
} from './attachments/attachmentIncludes';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { diffTranslationTargets } from '../utils/translation-targets';
import { callerMayUseAttachment } from './attachments/attachmentUseAdmission';

const logger = enhancedLogger.child({ module: 'AttachmentTranslateService' });

// Alias pour compatibilité
type AudioTranslationResult = VoiceTranslationResult;

// ═══════════════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════════════

export interface TranslateOptions {
  targetLanguages: string[];
  sourceLanguage?: string;
  generateVoiceClone?: boolean;
  async?: boolean;
  webhookUrl?: string;
  priority?: number;

  /**
   * Pour les transferts: utiliser la voix de l'émetteur ORIGINAL (pas le forwarder)
   * Par défaut: true (utilise toujours la voix originale)
   */
  useOriginalVoice?: boolean;
}

export interface AsyncJobSubmitResult {
  jobId: string;
  status: string;
}

export interface TranslationResult {
  type: 'audio' | 'image' | 'video' | 'document';
  attachmentId: string;
  result: AudioTranslationResult | AsyncJobSubmitResult | ImageTranslationResult | VideoTranslationResult | DocumentTranslationResult;
}

export interface ImageTranslationResult {
  translationId: string;
  originalText: string;
  translations: Array<{
    targetLanguage: string;
    translatedText: string;
    overlayImageUrl?: string;
  }>;
}

export interface VideoTranslationResult {
  translationId: string;
  jobId?: string;
  status: string;
}

export interface DocumentTranslationResult {
  translationId: string;
  originalText: string;
  translations: Array<{
    targetLanguage: string;
    translatedText: string;
    translatedDocumentUrl?: string;
  }>;
}

// ServiceResult importé depuis shared

// ═══════════════════════════════════════════════════════════════════════════
// SERVICE
// ═══════════════════════════════════════════════════════════════════════════

export class AttachmentTranslateService {
  private prisma: PrismaClient;
  private audioTranslateService: AudioTranslateService;
  private uploadBasePath: string;
  private jobMappingService: MultiLevelJobMappingCache | null;

  constructor(
    prisma: PrismaClient,
    zmqClient: ZmqTranslationClient,
    jobMappingService?: MultiLevelJobMappingCache
  ) {
    this.prisma = prisma;
    this.audioTranslateService = new AudioTranslateService(prisma, zmqClient);
    // UPLOAD_PATH doit être défini dans Docker, fallback sécurisé vers /app/uploads
    this.uploadBasePath = process.env.UPLOAD_PATH || '/app/uploads';
    this.jobMappingService = jobMappingService || null;
  }

  /**
   * Translate an attachment based on its type.
   *
   * #4166, critère 4 — `POST /attachments/:attachmentId/translate` already
   * reads this row for its own consent gate before calling here. Without
   * `preloadedAttachment`, this method re-read the SAME row via a bare
   * `include` (every scalar column) — two round-trips for one row. A caller
   * that already holds the row (read via `attachmentTranslateSelect`) passes
   * it and this method skips its own fetch entirely. Omitting the parameter
   * keeps the old behaviour — every other caller (this service's own tests
   * included) is unaffected.
   */
  async translate(
    userId: string,
    attachmentId: string,
    options: TranslateOptions,
    preloadedAttachment?: AttachmentTranslateRowPayload
  ): Promise<ServiceResult<TranslationResult>> {
    try {
      // 1. Get attachment from database (unless the caller already has it)
      const attachment = preloadedAttachment ?? await this.prisma.messageAttachment.findUnique({
        where: { id: attachmentId },
        select: attachmentTranslateSelect
      });

      if (!attachment) {
        return {
          success: false,
          error: 'Attachment not found',
          errorCode: 'ATTACHMENT_NOT_FOUND'
        };
      }

      // 2. Verify user has access to this attachment
      const hasAccess = await this.verifyUserAccess(userId, attachment);
      if (!hasAccess) {
        return {
          success: false,
          error: 'Access denied to this attachment',
          errorCode: 'ACCESS_DENIED'
        };
      }

      // 3. Determine attachment type and route to appropriate service
      const attachmentType = this.getAttachmentType(attachment.mimeType);

      switch (attachmentType) {
        case 'audio':
          return await this.translateAudio(userId, attachment, options);

        case 'image':
          return await this.translateImage(userId, attachment, options);

        case 'video':
          return await this.translateVideo(userId, attachment, options);

        case 'document':
          return await this.translateDocument(userId, attachment, options);

        default:
          return {
            success: false,
            error: `Unsupported attachment type: ${attachment.mimeType}`,
            errorCode: 'UNSUPPORTED_TYPE'
          };
      }
    } catch (error) {
      logger.error('Translation error', error as Error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Translation failed',
        errorCode: 'TRANSLATION_FAILED'
      };
    }
  }

  /**
   * Get translation status for async jobs
   */
  async getTranslationStatus(
    userId: string,
    jobId: string
  ): Promise<ServiceResult<{ status: string; progress?: number; result?: VoiceTranslationResult }>> {
    try {
      // Delegate to audio service for now (only audio supports async)
      const job = await this.audioTranslateService.getJobStatus(userId, jobId);
      return {
        success: true,
        data: {
          status: job.status,
          progress: job.progress,
          result: job.result
        }
      };
    } catch (error: unknown) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to get job status',
        errorCode: 'JOB_STATUS_ERROR'
      };
    }
  }

  /**
   * Cancel a translation job
   */
  async cancelTranslation(
    userId: string,
    jobId: string
  ): Promise<ServiceResult<{ cancelled: boolean }>> {
    try {
      const result = await this.audioTranslateService.cancelJob(userId, jobId);
      return {
        success: true,
        data: { cancelled: result.success }
      };
    } catch (error: unknown) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to cancel job',
        errorCode: 'JOB_CANCEL_ERROR'
      };
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PRIVATE METHODS
  // ═══════════════════════════════════════════════════════════════════════════

  private getAttachmentType(mimeType: string): 'audio' | 'image' | 'video' | 'document' | 'unknown' {
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType === 'application/pdf' || mimeType.startsWith('text/')) return 'document';
    return 'unknown';
  }

  /**
   * #20113 F5 — porte PARTAGÉE : `callerMayUseAttachment`.
   *
   * Ce fichier en portait un exemplaire, jumeau ligne pour ligne de celui de
   * l'autre service, et tous deux demandaient « l'ai-je déposée ? » AVANT
   * l'appartenance — un court-circuit qui survivait au départ de la
   * conversation et à un bannissement. La règle, son ordre et sa raison vivent
   * désormais à un seul endroit.
   */
  private async verifyUserAccess(userId: string, attachment: AttachmentTranslateRowPayload): Promise<boolean> {
    return callerMayUseAttachment(this.prisma, userId, attachment);
  }

  /** #13100 — le clair, que le fichier soit scellé au repos ou non. */
  private async readAttachmentFile(filePath: string): Promise<Buffer> {
    const fullPath = path.join(this.uploadBasePath, filePath);
    return readStoredFileBytes(fullPath, { uploadRoot: this.uploadBasePath });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TYPE-SPECIFIC TRANSLATION METHODS
  // ═══════════════════════════════════════════════════════════════════════════

  private async translateAudio(
    userId: string,
    attachment: AttachmentTranslateRowPayload,
    options: TranslateOptions
  ): Promise<ServiceResult<TranslationResult>> {
    // =========================================================================
    // 1. TROUVER L'ATTACHEMENT ORIGINAL ET L'ÉMETTEUR ORIGINAL
    // =========================================================================

    // Trouver l'attachement original en cas de transferts multiples (A → B → C → D)
    const { originalAttachmentId, originalSenderId } = await this._findOriginalAttachmentAndSender(attachment.id);

    // L'utilisateur dont la voix sera utilisée (par défaut: émetteur original)
    const useOriginalVoice = options.useOriginalVoice !== false; // true par défaut
    // `originalSenderId` est un `Participant` ; un profil vocal se range par COMPTE (#26323).
    const voice = await voiceOwnerOfAttachment(this.prisma, attachment.id);
    const originalSenderUserId = voice.forwarded ? voice.userId : await userIdOfParticipant(this.prisma, originalSenderId);
    const voiceUserId = useOriginalVoice ? originalSenderUserId : userId;

    // =========================================================================
    // 2. RÉCUPÉRER LE PROFIL VOCAL DE L'ÉMETTEUR ORIGINAL (si disponible)
    // =========================================================================

    const voiceProfile = voiceUserId ? await this._getVoiceProfile(voiceUserId) : null;

    // =========================================================================
    // 3. VÉRIFIER LA TRANSCRIPTION EXISTANTE
    // =========================================================================

    // Récupérer la transcription existante de l'attachement ORIGINAL
    const originalAttachment = await this.prisma.messageAttachment.findUnique({
      where: { id: originalAttachmentId },
      select: { transcription: true }
    });

    const existingTranscription = originalAttachment?.transcription ? {
      transcribedText: (originalAttachment.transcription as unknown as AttachmentTranscription).text,
      language: (originalAttachment.transcription as unknown as AttachmentTranscription).language,
      confidence: (originalAttachment.transcription as unknown as AttachmentTranscription).confidence,
      audioDurationMs: (originalAttachment.transcription as unknown as AttachmentTranscription).durationMs,
      source: (originalAttachment.transcription as unknown as AttachmentTranscription).source,
      segments: (originalAttachment.transcription as unknown as AttachmentTranscription).segments
    } : null;

    // =========================================================================
    // 4. VÉRIFIER LES TRADUCTIONS EXISTANTES (cache/réutilisation)
    // =========================================================================

    // Récupérer les traductions existantes de l'attachement ORIGINAL
    const originalAttachmentWithTranslations = await this.prisma.messageAttachment.findUnique({
      where: { id: originalAttachmentId },
      select: { translations: true }
    });

    const translationsData = originalAttachmentWithTranslations?.translations as unknown as AttachmentTranslations | undefined;
    const existingTranslations = await reusableVoiceTracks(this.prisma, attachment.id, translationsData ? Object.entries(translationsData).map(([lang, t]) => ({
      targetLanguage: lang,
      translatedText: t.transcription,
      audioUrl: t.url || null,
      audioPath: t.path || null,
      durationMs: t.durationMs || 0,
      voiceCloned: t.cloned || false,
      voiceQuality: t.quality || 0
    })) : []);

    // Canonicaliser cibles demandées et clés stockées via la SSOT partagée : une
    // cible région-taguée (`'en-US'`) ou en casse mixte (`'FR'`) doit matcher la
    // clé canonique du store (`'en'`, `'fr'`), et deux variantes d'une même langue
    // ne comptent que pour une cible NLLB.
    const targetDiff = diffTranslationTargets(
      options.targetLanguages,
      existingTranslations.map(t => t.targetLanguage)
    );

    // Filtrer les langues qui ne sont pas encore traduites
    const languagesToTranslate = targetDiff.missing;

    const isForwarded = attachment.isForwarded || attachment.forwardedFromAttachmentId;

    logger.debug('Processing audio attachment', { attachmentId: attachment.id });

    // =========================================================================
    // 2. SI TOUTES LES LANGUES SONT DÉJÀ TRADUITES, RETOURNER LE CACHE
    // =========================================================================

    if (languagesToTranslate.length === 0) {
      logger.debug('Cache HIT — toutes langues traduites');

      // Si c'est un transfert, copier les traductions de l'original vers le nouvel attachement
      if (isForwarded && attachment.id !== originalAttachmentId) {
        await this._copyTranslationsForForward(originalAttachmentId, attachment.id, new Set(existingTranslations.map(t => t.targetLanguage)));
      }

      // Construire la réponse à partir du cache
      const cachedResult: AudioTranslationResult = {
        translationId: `cached_${attachment.id}`,
        originalAudio: {
          transcription: '', // Sera rempli si on a la transcription
          language: options.sourceLanguage || 'auto',
          durationMs: attachment.duration || 0,
          confidence: 1.0
        },
        translations: existingTranslations
          .filter(t => targetDiff.wasRequested(t.targetLanguage))
          .map(t => ({
            targetLanguage: t.targetLanguage,
            translatedText: t.translatedText,
            audioUrl: t.audioUrl,
            durationMs: t.durationMs,
            voiceCloned: t.voiceCloned,
            voiceQuality: t.voiceQuality
          })),
        processingTimeMs: 0
      };

      return {
        success: true,
        data: {
          type: 'audio',
          attachmentId: attachment.id,
          result: cachedResult
        }
      };
    }

    // =========================================================================
    // 3. TRADUIRE LES LANGUES MANQUANTES
    // =========================================================================

    logger.debug('Envoi au Translator', { languageCount: languagesToTranslate.length });

    // #17309 — la voix de l'audio est celle de l'émetteur ORIGINAL (un `Participant`) ;
    // elle n'est clonée qu'avec l'accord de cette personne, et rangée sous elle (#26323). Sans voix
    // originale, rien ne se clone : le modèle se fait sur CET audio, qui n'est pas la voix du demandeur.
    const mayReproduceVoice = useOriginalVoice || originalSenderUserId === userId;
    const generateVoiceClone = mayReproduceVoice && await gatedVoiceClone(this.prisma, {
      requested: options.generateVoiceClone,
      voiceOwnerUserIds: [originalSenderUserId],
    });

    // Read audio file
    const audioBuffer = await this.readAttachmentFile(attachment.filePath);
    const audioBase64 = audioBuffer.toString('base64');

    // Translate via AudioTranslateService (seulement les langues manquantes)
    // Transmettre le profil vocal de l'émetteur original pour le clonage vocal
    // ET la transcription existante si disponible (évite de refaire la transcription)
    try {
      if (options.async) {
        // La tâche s'inscrit AVANT de partir : sa fin peut arriver avant son accusé, ou l'accusé ne jamais venir (#26330).
        const jobId = randomUUID();
        const jobMapping = attachment.message ? {
          messageId: attachment.messageId,
          attachmentId: attachment.id,
          conversationId: attachment.message.conversationId,
          userId,
          jobType: 'voice' as const,
          timestamp: Date.now()
        } : null;
        if (this.jobMappingService && jobMapping) await this.jobMappingService.saveJobMapping(jobId, jobMapping);

        // Async mode - returns job info
        const asyncResult = await this.audioTranslateService.translateAsync(userId, {
          jobId,
          ...(jobMapping ? { announcesTo: { messageId: jobMapping.messageId, attachmentId: jobMapping.attachmentId } } : {}),
          audioBase64,
          targetLanguages: languagesToTranslate,
          sourceLanguage: options.sourceLanguage,
          generateVoiceClone,
          webhookUrl: options.webhookUrl,
          priority: options.priority,
          originalSenderId: originalSenderUserId || undefined,
          existingVoiceProfile: voiceProfile || undefined,
          useOriginalVoice,
          existingTranscription: existingTranscription ? {
            text: existingTranscription.transcribedText,
            language: existingTranscription.language,
            confidence: existingTranscription.confidence,
            source: existingTranscription.source,
            segments: existingTranscription.segments
          } : undefined
        });

        // Un translator d'avant #26330 numérote la tâche lui-même.
        if (this.jobMappingService && jobMapping && asyncResult.jobId !== jobId) {
          await this.jobMappingService.saveJobMapping(asyncResult.jobId, jobMapping);
        }

        return {
          success: true,
          data: {
            type: 'audio',
            attachmentId: attachment.id,
            result: asyncResult as AsyncJobSubmitResult
          }
        };
      }

      // Sync mode - returns full translation result
      const syncResult = await this.audioTranslateService.translateSync(userId, {
        audioBase64,
        targetLanguages: languagesToTranslate,
        sourceLanguage: options.sourceLanguage,
        generateVoiceClone,
        originalSenderId: originalSenderUserId || undefined,
        existingVoiceProfile: voiceProfile || undefined,
        useOriginalVoice,
        existingTranscription: existingTranscription ? {
          text: existingTranscription.transcribedText,
          language: existingTranscription.language,
          confidence: existingTranscription.confidence,
          source: existingTranscription.source,
          segments: existingTranscription.segments
        } : undefined
      });

      // =========================================================================
      // 4. MERGER LE CACHE + NOUVELLES TRADUCTIONS
      // =========================================================================

      // Si on a aussi des traductions en cache, les ajouter au résultat
      let fullResult = syncResult as AudioTranslationResult;
      if (existingTranslations.length > 0 && fullResult.translations) {
        const cachedForRequest = existingTranslations
          .filter(t => targetDiff.wasRequested(t.targetLanguage))
          .map(t => ({
            targetLanguage: t.targetLanguage,
            translatedText: t.translatedText,
            audioUrl: t.audioUrl,
            durationMs: t.durationMs,
            voiceCloned: t.voiceCloned,
            voiceQuality: t.voiceQuality
          }));

        fullResult.translations = [...fullResult.translations, ...cachedForRequest];
      }

      return {
        success: true,
        data: {
          type: 'audio',
          attachmentId: attachment.id,
          result: fullResult
        }
      };
    } catch (error: unknown) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Translation failed',
        errorCode: 'TRANSLATION_ERROR'
      };
    }
  }

  /**
   * Trouve l'attachement ORIGINAL et son ÉMETTEUR en traversant la chaîne de transferts.
   *
   * Exemple: Si A → B → C → D (D est transféré de C, qui est transféré de B, qui est transféré de A)
   * Cette méthode retourne { originalAttachmentId: A.id, originalSenderId: sender_of_A }
   *
   * @param attachmentId - ID de l'attachement courant
   * @returns { originalAttachmentId, originalSenderId }
   */
  private async _findOriginalAttachmentAndSender(attachmentId: string): Promise<{
    originalAttachmentId: string;
    originalSenderId: string | null;
  }> {
    const MAX_CHAIN_DEPTH = 10; // Protection contre les boucles infinies
    let currentId = attachmentId;
    let depth = 0;

    while (depth < MAX_CHAIN_DEPTH) {
      const attachment = await this.prisma.messageAttachment.findUnique({
        where: { id: currentId },
        select: {
          forwardedFromAttachmentId: true,
          message: {
            select: { senderId: true }
          }
        }
      });

      // Si pas d'attachement ou pas de parent → on a trouvé l'original
      if (!attachment || !attachment.forwardedFromAttachmentId) {
        return {
          originalAttachmentId: currentId,
          originalSenderId: attachment?.message?.senderId || null
        };
      }

      // Remonter au parent
      currentId = attachment.forwardedFromAttachmentId;
      depth++;
    }

    logger.warn('Chaîne de transferts trop longue');

    // L'auteur n'est pas prouvé : aucune voix ne se clone (#26323).
    return { originalAttachmentId: currentId, originalSenderId: null };
  }

  /**
   * Récupère le profil vocal d'un utilisateur depuis MongoDB.
   * Ce profil sera envoyé à Translator pour éviter de le recréer.
   *
   * @param userId - ID de l'utilisateur
   * @returns Profil vocal ou null si inexistant
   */
  private async _getVoiceProfile(userId: string): Promise<{
    profileId: string;
    userId: string;
    embedding: string;
    qualityScore: number;
    fingerprint?: Record<string, any>;
    voiceCharacteristics?: Record<string, any>;
    version: number;
    audioCount: number;
    totalDurationMs: number;
  } | null> {
    try {
      const voiceModel = await this.prisma.userVoiceModel.findUnique({
        where: { userId },
        select: {
          profileId: true,
          embedding: true,
          qualityScore: true,
          fingerprint: true,
          voiceCharacteristics: true,
          version: true,
          audioCount: true,
          totalDurationMs: true
        }
      });

      if (!voiceModel || !voiceModel.embedding) {
        return null;
      }

      return {
        profileId: voiceModel.profileId || `vfp_${userId}`,
        userId,
        embedding: Buffer.from(voiceModel.embedding).toString('base64'), // Bytes → Base64
        qualityScore: voiceModel.qualityScore,
        fingerprint: voiceModel.fingerprint as Record<string, any> | undefined,
        voiceCharacteristics: voiceModel.voiceCharacteristics as Record<string, any> | undefined,
        version: voiceModel.version,
        audioCount: voiceModel.audioCount,
        totalDurationMs: voiceModel.totalDurationMs
      };
    } catch (error) {
      logger.error('Error fetching voice profile', error as Error);
      return null;
    }
  }

  /**
   * Copie les traductions ET la transcription d'un attachement source vers un transféré.
   * Les fichiers audio ne sont PAS dupliqués - on référence les mêmes URLs.
   *
   * IMPORTANT: Ceci préserve les traductions existantes sans retraduire.
   * Les langues déjà portées par la copie y restent ; la voix est toujours celle de
   * l'AUTEUR du vocal (#26323), jamais celle de qui le transfère.
   */
  private async _copyTranslationsForForward(
    originalAttachmentId: string,
    targetAttachmentId: string,
    reusableLanguages: ReadonlySet<string>
  ): Promise<void> {
    try {
      // 1. Récupérer l'attachement source avec transcription et traductions
      const sourceAttachment = await this.prisma.messageAttachment.findUnique({
        where: { id: originalAttachmentId },
        select: { transcription: true, translations: true }
      });

      if (!sourceAttachment) {
        logger.warn('Source attachment not found', { originalAttachmentId });
        return;
      }

      // 2. Copier la transcription
      const sourceTranscription = sourceAttachment.transcription as unknown as AttachmentTranscription | null;
      if (sourceTranscription) {
        const transcriptionData: AttachmentTranscription = {
          text: sourceTranscription.text,
          language: sourceTranscription.language,
          confidence: sourceTranscription.confidence,
          source: 'whisper',
          model: sourceTranscription.model,
          segments: sourceTranscription.segments,
          speakerCount: sourceTranscription.speakerCount,
          primarySpeakerId: sourceTranscription.primarySpeakerId,
          durationMs: sourceTranscription.durationMs,
          speakerAnalysis: sourceTranscription.speakerAnalysis,
          senderVoiceIdentified: sourceTranscription.senderVoiceIdentified,
          senderSpeakerId: sourceTranscription.senderSpeakerId,
          voiceQualityAnalysis: sourceTranscription.voiceQualityAnalysis
        };

        await this.prisma.messageAttachment.update({
          where: { id: targetAttachmentId },
          data: { transcription: transcriptionData as unknown as Prisma.InputJsonValue }
        });

        logger.debug('Transcription copiée depuis original');
      }

      // 3. Copier les traductions
      const allTranslations = sourceAttachment.translations as unknown as AttachmentTranslations | undefined;
      const sourceTranslations = allTranslations
        ? Object.fromEntries(Object.entries(allTranslations).filter(([language]) => reusableLanguages.has(language)))
        : undefined;
      if (sourceTranslations) {
        const target = await this.prisma.messageAttachment.findUnique({ where: { id: targetAttachmentId }, select: { translations: true } });
        const kept = (target?.translations as unknown as AttachmentTranslations | null) ?? {};
        await this.prisma.messageAttachment.update({
          where: { id: targetAttachmentId },
          data: { translations: { ...kept, ...sourceTranslations } as unknown as Prisma.InputJsonValue }
        });

        const translationCount = Object.keys(sourceTranslations).length;
        logger.debug('Audio translations copied', { translationCount });
      }
    } catch (error) {
      logger.error('Error copying translations', error as Error);
    }
  }

  private async translateImage(
    _userId: string,
    _attachment: AttachmentTranslateRowPayload,
    _options: TranslateOptions
  ): Promise<ServiceResult<TranslationResult>> {
    // STUB: Image translation not yet implemented
    return {
      success: false,
      error: 'Image translation not yet implemented',
      errorCode: 'NOT_IMPLEMENTED'
    };
  }

  private async translateVideo(
    _userId: string,
    _attachment: AttachmentTranslateRowPayload,
    _options: TranslateOptions
  ): Promise<ServiceResult<TranslationResult>> {
    // STUB: Video translation not yet implemented
    return {
      success: false,
      error: 'Video translation not yet implemented',
      errorCode: 'NOT_IMPLEMENTED'
    };
  }

  private async translateDocument(
    _userId: string,
    _attachment: AttachmentTranslateRowPayload,
    _options: TranslateOptions
  ): Promise<ServiceResult<TranslationResult>> {
    // STUB: Document translation not yet implemented
    return {
      success: false,
      error: 'Document translation not yet implemented',
      errorCode: 'NOT_IMPLEMENTED'
    };
  }
}
