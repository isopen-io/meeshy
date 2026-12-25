/**
 * ZMQ Translation Types
 * Définitions de types pour la communication ZMQ avec le service Translator
 */

// ═══════════════════════════════════════════════════════════════
// TRANSLATION TYPES
// ═══════════════════════════════════════════════════════════════

export interface TranslationRequest {
  messageId: string;
  text: string;
  sourceLanguage: string;
  targetLanguages: string[];
  conversationId: string;
  modelType?: string;
  /** #12822 — texte chiffré au repos : le translator ne le met pas en cache et ne le journalise pas. */
  atRest?: boolean;
}

export interface TranslationResult {
  messageId: string;
  translatedText: string;
  sourceLanguage: string;
  targetLanguage: string;
  confidenceScore: number;
  processingTime: number;
  modelType: string;
  workerName?: string;
  error?: string;
  // Technical information
  translatorModel?: string;
  workerId?: string;
  poolType?: string;
  translationTime?: number;
  queueTime?: number;
  memoryUsage?: number;
  cpuUsage?: number;
  version?: string;
  // Structure preservation metrics
  segmentsCount?: number;
  emojisCount?: number;
}

export interface TranslationCompletedEvent {
  type: 'translation_completed';
  taskId: string;
  result: TranslationResult;
  targetLanguage: string;
  timestamp: number;
  metadata?: any;
  /** Le texte envoyé, posé par la passerelle depuis sa propre demande : le traducteur ne le rend pas. */
  sourceText?: string;
}

/**
 * Code d'un refus TERMINAL du translator : la paire n'a pas de code NLLB-200
 * (#3659). Il vise UNE langue (`targetLanguage`) et ne se relance jamais.
 */
export const UNSUPPORTED_LANGUAGE_ERROR_CODE = 'UNSUPPORTED_LANGUAGE';

/**
 * Code d'un refus TRANSITOIRE du translator : pool saturé ou arrêt en cours
 * (#17189). La requête reste armée, le disjoncteur ne compte rien (#17004).
 * Additif, donc non négocié par `acceptsErrorCodes` : le translator émet aussi
 * le libellé historique, seul lu par les passerelles plus anciennes.
 */
export const TRANSLATION_POOL_FULL_ERROR_CODE = 'TRANSLATION_POOL_FULL';

/** Libellé historique du même refus, seul émis par un translator plus ancien. */
export const LEGACY_POOL_FULL_ERROR = 'translation pool full';

/**
 * Refus TERMINAL d'UNE langue : la sortie du modèle est inutilisable (#26284).
 * Relancer rendrait la même ; le lecteur garde l'original.
 */
export const TRANSLATION_REJECTED_ERROR_CODE = 'TRANSLATION_REJECTED';

/** Échec PASSAGER d'UNE langue (délai d'inférence, modèle indisponible) : à redemander (#26284). */
export const TRANSLATION_FAILED_ERROR_CODE = 'TRANSLATION_FAILED';

/** Réponse à un renvoi : le translator tient toujours la tâche, en file ou en cours (#26284). */
export const TRANSLATION_IN_PROGRESS_ERROR_CODE = 'TRANSLATION_IN_PROGRESS';

/**
 * Les codes que cette passerelle ANNONCE savoir lire. Le translator n'émet
 * chacun que vers qui l'annonce : une passerelle plus ancienne le compterait à
 * son disjoncteur.
 */
export const ACCEPTED_ERROR_CODES: readonly string[] = [
  UNSUPPORTED_LANGUAGE_ERROR_CODE,
  TRANSLATION_REJECTED_ERROR_CODE,
  TRANSLATION_FAILED_ERROR_CODE,
  TRANSLATION_IN_PROGRESS_ERROR_CODE,
];

export interface TranslationErrorEvent {
  type: 'translation_error';
  taskId: string;
  messageId: string;
  error: string;
  conversationId: string;
  errorCode?: string;
  targetLanguage?: string;
  metadata?: any;
}

/**
 * Ce que `ZmqMessageHandler` puis `ZmqTranslationClient` émettent sous
 * `translationError`. Chaque champ venu du fil est filtré par type (#18063) :
 * `taskId`, `errorCode` et `targetLanguage` ne sont posés que s'ils sont des
 * chaînes non vides, et `metadata` n'est jamais qu'un objet simple.
 */
export interface TranslationErrorPayload {
  taskId?: string;
  messageId: string;
  error: string;
  conversationId: string;
  errorCode?: string;
  targetLanguage?: string;
  metadata: Record<string, unknown>;
}

/**
 * Le translator n'a pas traduit, et ne le fera jamais : le texte dépasse
 * `MAX_TRANSLATION_LENGTH` (#17204). `taskId` n'est porté que par un translator
 * qui le connaît ; sans lui, rien ne se solde.
 */
export interface TranslationSkippedEvent {
  type: 'translation_skipped';
  taskId?: string;
  messageId: string;
  conversationId: string;
  reason: string;
  length?: number;
  max_length?: number;
}

/** Ce que `ZmqMessageHandler` puis `ZmqTranslationClient` émettent sous `translationSkipped`. */
export interface TranslationSkippedPayload {
  taskId?: string;
  messageId: string;
  conversationId: string;
  reason: string;
  length?: number;
  maxLength?: number;
}

export interface PongEvent {
  type: 'pong';
  timestamp: number;
  translator_status: string;
  translator_port_pub?: number;
  translator_port_pull?: number;
  audio_pipeline_available?: boolean;
}

export type TranslationEvent =
  | TranslationCompletedEvent
  | TranslationErrorEvent
  | TranslationSkippedEvent
  | TranslationReadyEvent
  | AudioTranslationReadyEvent
  | AudioTranslationsProgressiveEvent
  | AudioTranslationsCompletedEvent
  | PongEvent;

// ═══════════════════════════════════════════════════════════════
// AUDIO PROCESSING TYPES
// ═══════════════════════════════════════════════════════════════

export const AUDIO_BASE64_SIZE_THRESHOLD = 10 * 1024 * 1024; // 10 MB

export interface BinaryFrameInfo {
  audio?: number;
  embedding?: number;
  voiceProfile?: number;  // Index du frame contenant le voice profile embedding
  audioMimeType?: string;
  audioSize?: number;
  embeddingSize?: number;
  voiceProfileSize?: number;  // Taille du voice profile embedding en bytes
}

export interface AudioProcessRequest {
  type: 'audio_process';
  /** Recopié dans chaque réponse : sans lui, rien ne solde la requête et son échec part 15 min après (#26330). */
  taskId?: string;
  messageId: string;
  attachmentId: string;
  conversationId: string;
  senderId: string;
  postId?: string;
  postMediaId?: string;
  audioPath?: string;
  audioUrl?: string;
  audioBase64?: string;
  audioMimeType?: string;
  binaryFrames?: BinaryFrameInfo;
  audioDurationMs: number;
  userLanguage?: string;  // Langue définie par l'utilisateur pour le fallback de détection
  mobileTranscription?: {
    text: string;
    language: string;
    confidence: number;
    source: string;
    segments?: Array<{ text: string; startMs: number; endMs: number }>;
  };
  targetLanguages: string[];
  generateVoiceClone: boolean;
  modelType: string;
  /** #13102 — rien de cette tâche ne se range au translator (cache, journaux). */
  atRest?: boolean;
  originalSenderId?: string;
  existingVoiceProfile?: {
    profileId: string;
    userId: string;
    embedding: string;
    qualityScore: number;
    fingerprint?: Record<string, any>;
    voiceCharacteristics?: Record<string, any>;
    version: number;
    audioCount: number;
    totalDurationMs: number;
  };
  useOriginalVoice?: boolean;
  /**
   * Paramètres Chatterbox TTS, à PLAT — pas nichés sous `chatterbox` (#3735).
   *
   * `zmq_audio_handler.py` (`services/translator`) lit
   * `request_data.get('cloningParams') or request_data.get('voiceCloneParams')`
   * puis `raw_cloning.get('exaggeration')` / `.get('cfgWeight')` etc.
   * DIRECTEMENT sur cet objet — jamais sous une clé `chatterbox` imbriquée.
   * `translation.types.ts` (`VoiceCloneParameters`, ce même service) porte une
   * forme imbriquée `{chatterbox, performance, quality}` : c'est la forme
   * INTERNE au calcul des presets (`applyPreset`/`mergeVoiceCloneParams`),
   * jamais la forme du fil — `performance`/`quality` n'ont d'ailleurs aucun
   * lecteur côté translator. Aplatir `.chatterbox` au site d'appel avant
   * d'assigner ce champ.
   */
  voiceCloneParams?: {
    exaggeration?: number;
    cfgWeight?: number;
    temperature?: number;
    topP?: number;
    minP?: number;
    repetitionPenalty?: number;
    autoOptimize?: boolean;
    qualityPreset?: string;
  };
}

// Import unified types from shared
import type { TranslatedAudioData } from '@meeshy/shared/types';
import type {
  TranscriptionSegment,
  SpeakerAnalysis
} from '@meeshy/shared/types/attachment-transcription';

export interface TranscriptionData {
  text: string;
  language: string;
  confidence: number;
  durationMs: number;
  source: 'mobile' | 'whisper';
  model?: string;
  segments?: TranscriptionSegment[];  // ✅ Utiliser le type partagé
  // Diarization fields
  speakerCount?: number;
  primarySpeakerId?: string;
  senderVoiceIdentified?: boolean;
  senderSpeakerId?: string | null;
  speakerAnalysis?: SpeakerAnalysis;  // ✅ Utiliser le type partagé
}

// Re-export for convenience
export type { TranslatedAudioData };

export interface AudioProcessCompletedEvent {
  type: 'audio_process_completed';
  taskId: string;
  messageId: string;
  attachmentId: string;
  transcription: TranscriptionData;
  translatedAudios: TranslatedAudioData[];
  voiceModelUserId: string;
  voiceModelQuality: number;
  processingTimeMs: number;
  timestamp: number;
  postId?: string;
  postMediaId?: string;
}

export interface AudioProcessErrorEvent {
  type: 'audio_process_error';
  taskId: string;
  messageId: string;
  attachmentId: string;
  error: string;
  errorCode: string;
  timestamp: number;
}

export type AudioEvent = AudioProcessCompletedEvent | AudioProcessErrorEvent;

// ═══════════════════════════════════════════════════════════════
// TRANSCRIPTION ONLY TYPES
// ═══════════════════════════════════════════════════════════════

export interface TranscriptionOnlyRequest {
  type: 'transcription_only';
  taskId: string;
  messageId: string;
  attachmentId?: string;
  audioPath?: string;
  audioUrl?: string;
  audioData?: string;
  audioFormat?: string;
  binaryFrames?: BinaryFrameInfo;
  /** #13102 — rien de cette tâche ne se range au translator (cache, journaux). */
  atRest?: boolean;
  mobileTranscription?: {
    text: string;
    language: string;
    confidence: number;
    source: string;
    segments?: Array<{ text: string; startMs: number; endMs: number }>;
  };
}

export interface TranscriptionCompletedEvent {
  type: 'transcription_completed';
  taskId: string;
  messageId: string;
  attachmentId: string;
  transcription: {
    text: string;
    language: string;
    confidence: number;
    durationMs: number;
    source: string;
    model?: string;
    segments?: Array<{ text: string; startMs: number; endMs: number }>;
  };
  processingTimeMs: number;
  timestamp: number;
}

export interface TranscriptionErrorEvent {
  type: 'transcription_error';
  taskId: string;
  messageId: string;
  attachmentId: string;
  error: string;
  errorCode: string;
  timestamp: number;
}

/**
 * Événement envoyé dès que la transcription est prête (AVANT la traduction).
 * Permet d'afficher la transcription immédiatement sans attendre la traduction.
 */
export interface TranscriptionReadyEvent {
  type: 'transcription_ready';
  taskId: string;
  messageId: string;
  attachmentId: string;
  transcription: TranscriptionData;
  processingTimeMs: number;
  timestamp: number;
  postId?: string;
  postMediaId?: string;
}

export interface TranslationReadyEvent {
  type: 'translation_ready';
  taskId: string;
  messageId: string;
  attachmentId: string;
  language: string;
  translatedAudio: {
    targetLanguage: string;
    translatedText: string;
    audioUrl: string | null;  // #19648 — null sans piste (TTS en échec)
    audioPath: string;
    durationMs: number;
    voiceCloned: boolean;
    voiceQuality: number;
    audioMimeType: string;
    segments?: TranscriptionSegment[];
    /** #16340 — la TTS a échoué : le texte traduit voyage seul, sans piste. */
    textOnly?: boolean;
  };
  timestamp: number;
}

/**
 * Structure commune pour tous les événements de traduction audio
 */
interface BaseTranslationEvent {
  taskId: string;
  messageId: string;
  attachmentId: string;
  language: string;
  translatedAudio: {
    targetLanguage: string;
    translatedText: string;
    audioUrl: string | null;  // #19648 — null sans piste (TTS en échec)
    audioPath: string;
    durationMs: number;
    voiceCloned: boolean;
    voiceQuality: number;
    audioMimeType: string;
    segments?: TranscriptionSegment[];
    /** #16340 — la TTS a échoué : le texte traduit voyage seul, sans piste. */
    textOnly?: boolean;
  };
  timestamp: number;
}

/**
 * Événement: traduction audio unique (1 seule langue demandée)
 */
export interface AudioTranslationReadyEvent extends BaseTranslationEvent {
  type: 'audio_translation_ready';
}

/**
 * Événement: traduction progressive (multi-langues, pas la dernière)
 */
export interface AudioTranslationsProgressiveEvent extends BaseTranslationEvent {
  type: 'audio_translations_progressive';
}

/**
 * Événement: dernière traduction terminée (multi-langues)
 */
export interface AudioTranslationsCompletedEvent extends BaseTranslationEvent {
  type: 'audio_translations_completed';
}

export type TranscriptionEvent = TranscriptionCompletedEvent | TranscriptionErrorEvent | TranscriptionReadyEvent;

// ═══════════════════════════════════════════════════════════════
// VOICE API TYPES
// ═══════════════════════════════════════════════════════════════

export interface VoiceAPIRequest {
  type: string;
  taskId: string;
  userId?: string;
  [key: string]: any;
}

export interface VoiceAPISuccessEvent {
  type: 'voice_api_success';
  taskId: string;
  requestType: string;
  result: any;
  processingTimeMs: number;
  timestamp: number;
}

export interface VoiceAPIErrorEvent {
  type: 'voice_api_error';
  taskId: string;
  requestType: string;
  error: string;
  errorCode: string;
  timestamp: number;
}

export interface VoiceJobProgressEvent {
  type: 'voice_job_progress';
  taskId: string;
  jobId: string;
  progress: number;
  currentStep: string;
  timestamp: number;
}

// ═══════════════════════════════════════════════════════════════
// VOICE PROFILE TYPES
// ═══════════════════════════════════════════════════════════════

export interface VoiceProfileAnalyzeRequest {
  type: 'voice_profile_analyze';
  request_id: string;
  user_id: string;
  audio_data: string;
  audio_format: string;
  is_update?: boolean;
  existing_fingerprint?: Record<string, any>;
  include_transcription?: boolean;
  generate_previews?: boolean;
  preview_languages?: string[];
  preview_text?: string;
}

export interface VoiceProfileVerifyRequest {
  type: 'voice_profile_verify';
  request_id: string;
  user_id: string;
  audio_data: string;
  audio_format: string;
  existing_fingerprint: Record<string, any>;
}

export interface VoiceProfileCompareRequest {
  type: 'voice_profile_compare';
  request_id: string;
  fingerprint_a: Record<string, any>;
  fingerprint_b: Record<string, any>;
}

export type VoiceProfileRequest = VoiceProfileAnalyzeRequest | VoiceProfileVerifyRequest | VoiceProfileCompareRequest;

export interface VoiceProfileTranscription {
  text: string;
  language: string;
  confidence: number;
  duration_ms: number;
  source: string;
  model?: string;
  segments?: Array<{
    text: string;
    start_ms: number;
    end_ms: number;
    confidence: number;
  }>;
  processing_time_ms: number;
}

export interface VoicePreviewSampleZMQ {
  language: string;
  original_text: string;
  translated_text: string;
  audio_base64: string;
  audio_format: string;
  duration_ms: number;
  generated_at: string;
}

export interface VoiceProfileAnalyzeResult {
  type: 'voice_profile_analyze_result';
  request_id: string;
  success: boolean;
  user_id: string;
  profile_id?: string;
  quality_score?: number;
  audio_duration_ms?: number;
  voice_characteristics?: Record<string, any>;
  fingerprint?: Record<string, any>;
  fingerprint_id?: string;
  signature_short?: string;
  embedding_path?: string;
  embedding_data?: string;
  embedding_dimension?: number;
  transcription?: VoiceProfileTranscription;
  voice_previews?: VoicePreviewSampleZMQ[];
  error?: string;
}

export interface VoiceProfileVerifyResult {
  type: 'voice_profile_verify_result';
  request_id: string;
  success: boolean;
  user_id: string;
  is_match?: boolean;
  similarity_score?: number;
  threshold?: number;
  error?: string;
}

export interface VoiceProfileCompareResult {
  type: 'voice_profile_compare_result';
  request_id: string;
  success: boolean;
  similarity_score?: number;
  is_match?: boolean;
  threshold?: number;
  error?: string;
}

export interface VoiceProfileErrorEvent {
  type: 'voice_profile_error';
  request_id: string;
  user_id?: string;
  error: string;
  success: false;
  timestamp: number;
}

export type VoiceProfileEvent =
  | VoiceProfileAnalyzeResult
  | VoiceProfileVerifyResult
  | VoiceProfileCompareResult
  | VoiceProfileErrorEvent;

// ═══════════════════════════════════════════════════════════════
// VOICE TRANSLATION JOB TYPES
// ═══════════════════════════════════════════════════════════════

// Import du format unifié depuis shared
import type { VoiceTranslationResult as SharedVoiceTranslationResult } from '@meeshy/shared/types/voice-api';

export interface VoiceTranslationCompletedEvent {
  type: 'voice_translation_completed';
  jobId: string;
  status: string;
  userId: string;
  timestamp: number;
  result?: SharedVoiceTranslationResult;
}

export interface VoiceTranslationFailedEvent {
  type: 'voice_translation_failed';
  jobId: string;
  status: string;
  userId: string;
  timestamp: number;
  error?: string;
  errorCode?: string;
}

// ═══════════════════════════════════════════════════════════════
// UNIFIED VOICE EVENT TYPE
// ═══════════════════════════════════════════════════════════════

export type VoiceEvent =
  | VoiceAPISuccessEvent
  | VoiceAPIErrorEvent
  | VoiceJobProgressEvent
  | VoiceProfileAnalyzeResult
  | VoiceProfileVerifyResult
  | VoiceProfileCompareResult
  | VoiceProfileErrorEvent
  | VoiceTranslationCompletedEvent
  | VoiceTranslationFailedEvent;

// ═══════════════════════════════════════════════════════════════
// STORY TEXT OBJECT TRANSLATION TYPES
// ═══════════════════════════════════════════════════════════════

/**
 * Événement retourné par le translator quand la traduction d'un textObject de story est terminée.
 */
export interface StoryTextObjectTranslationCompletedEvent {
  type: 'story_text_object_translation_completed';
  postId: string;
  textObjectIndex: number;
  translations: Record<string, string>;
  /** Empreinte du texte envoyé, rendue telle quelle ; absente d'un traducteur plus ancien. */
  sourceVersion?: string;
  timestamp: number;
}

export type StoryEvent = StoryTextObjectTranslationCompletedEvent;

// ═══════════════════════════════════════════════════════════════
// CACHE FORGET (#13102)
// ═══════════════════════════════════════════════════════════════

/**
 * L'oubli : la passerelle demande au translator d'effacer ce qu'il a rangé
 * pour des pièces ou des messages effacés. Des IDENTIFIANTS seulement.
 */
export interface CacheForgetRequest {
  readonly requestId: string;
  readonly attachmentIds: readonly string[];
  readonly messageIds: readonly string[];
}

/** L'acquittement d'un oubli, même `requestId`. */
export interface CacheForgetDoneEvent {
  type: 'cache_forget_done';
  requestId: string;
  deleted: number;
}

// ═══════════════════════════════════════════════════════════════
// COMBINED EVENT TYPE
// ═══════════════════════════════════════════════════════════════

export type ZMQEvent = TranslationEvent | AudioEvent | VoiceEvent | TranscriptionEvent | StoryEvent | CacheForgetDoneEvent;
