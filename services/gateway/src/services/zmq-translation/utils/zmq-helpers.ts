/**
 * ZMQ Helpers
 * Fonctions utilitaires pour le client ZMQ
 */

import { readStoredFile } from '../../attachments/atRest/atRestFiles';
import { existsSync, statSync } from 'fs';
import path from 'path';
import { AUDIO_BASE64_SIZE_THRESHOLD, LEGACY_POOL_FULL_ERROR, TRANSLATION_POOL_FULL_ERROR_CODE } from '../types';
import { enhancedLogger } from '../../../utils/logger-enhanced.js';

const logger = enhancedLogger.child({ module: 'ZmqHelpers' });

/**
 * Résultat du chargement d'un fichier audio en binaire
 */
export interface AudioBinaryData {
  buffer: Buffer;
  mimeType: string;
  size: number;
  /** #13102 — l'audio venait d'un fichier scellé au repos : sa tâche part `atRest`. */
  sealed?: boolean;
}

/**
 * Charge un fichier audio en binaire si:
 * - Le fichier existe localement
 * - La taille est inférieure au seuil (5MB par défaut)
 *
 * @param audioPath Chemin du fichier audio
 * @returns { buffer, mimeType, size } ou null si trop gros ou inaccessible
 */
export async function loadAudioAsBinary(audioPath?: string): Promise<AudioBinaryData | null> {
  if (!audioPath) return null;

  try {
    // Vérifier si le fichier existe
    if (!existsSync(audioPath)) {
      logger.debug('Fichier audio non accessible localement', { audioPath });
      return null;
    }

    // Vérifier la taille
    const stats = statSync(audioPath);
    if (stats.size > AUDIO_BASE64_SIZE_THRESHOLD) {
      logger.debug('Fichier trop gros pour transfert ZMQ', { sizeMB: (stats.size / 1024 / 1024).toFixed(2), thresholdMB: AUDIO_BASE64_SIZE_THRESHOLD / 1024 / 1024 });
      return null;
    }

    // Lire le buffer brut (pas d'encodage base64!) — #13100 : le CLAIR d'un
    // fichier scellé au repos, déchiffré en mémoire pour les trames binaires.
    const { bytes: buffer, sealed } = await readStoredFile(audioPath, { uploadRoot: process.env.UPLOAD_PATH || '/app/uploads' });

    // Déterminer le mime type
    const ext = path.extname(audioPath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.wav': 'audio/wav',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.ogg': 'audio/ogg',
      '.webm': 'audio/webm',
      '.aac': 'audio/aac',
      '.flac': 'audio/flac'
    };
    const mimeType = mimeTypes[ext] || 'audio/wav';

    logger.debug('Audio chargé en binaire', { sizeKB: (buffer.length / 1024).toFixed(1), mimeType });

    return { buffer, mimeType, size: buffer.length, ...(sealed ? { sealed: true } : {}) };
  } catch (error) {
    logger.warn('Erreur lecture fichier audio', error as Error);
    return null;
  }
}

/**
 * Convertit un format audio en mime type
 *
 * @param format Format audio (wav, mp3, m4a, etc.)
 * @returns Mime type correspondant
 */
export function audioFormatToMimeType(format: string): string {
  const formatMimeTypes: Record<string, string> = {
    'wav': 'audio/wav',
    'mp3': 'audio/mpeg',
    'm4a': 'audio/mp4',
    'ogg': 'audio/ogg',
    'webm': 'audio/webm',
    'aac': 'audio/aac',
    'flac': 'audio/flac'
  };
  return formatMimeTypes[format] || 'audio/wav';
}

/**
 * Convertit un mime type en format audio
 *
 * @param mimeType Mime type (audio/wav, audio/mpeg, etc.)
 * @returns Format audio (wav, mp3, m4a, etc.)
 */
export function mimeTypeToAudioFormat(mimeType: string): string {
  return mimeType.replace('audio/', '');
}

/**
 * Identité de la CIBLE d'une traduction sur le bus ZMQ.
 *
 * Le champ `messageId` des requêtes/réponses de traduction est MULTIPLEXÉ : il
 * transporte aussi bien un message de conversation (`Message._id`, un ObjectId
 * nu) que des objets sociaux qui empruntent le même pipeline sous un préfixe de
 * namespace — `post:<id>`, `comment:<id>`, `story:<id>`.
 *
 * Chaque famille a son propre propriétaire côté gateway (PostTranslationService,
 * PostService, MessageTranslationService) et chacun persiste dans SA collection.
 * Sans discrimination explicite, le pipeline des messages traitait les cibles
 * sociales comme des `Message` et envoyait `post:<24-hex>` à Prisma en guise
 * d'ObjectId : P2023 « Malformed ObjectID » à chaque lookup (deletedAt, exigence
 * de chiffrement, stats), traduction sociale correctement persistée par son
 * propre service mais accompagnée d'une pluie d'erreurs, plus un broadcast
 * fantôme cherchant une conversation qui n'existe pas.
 *
 * Un seul endroit décrit donc la convention : producteurs ET consommateurs.
 */

/**
 * `direct-text` : un texte traduit à la volée, sans ligne à persister
 * (`translateTextDirectly`, servi par `POST /translate-blocking` sans
 * `message_id`). Son unique consommateur est l'écouteur que la requête pose
 * elle-même, apparié par `taskId`.
 *
 * `friend-request` : le mot d'une demande de connexion (`<friendRequestId>`),
 * rangé par `FriendRequestMessageTranslationService` sur sa ligne (#19361).
 *
 * `user-bio` : la bio d'une fiche (`<userId>:<hachage de la bio>`), rangée par
 * `BioTranslationService` sur `User.bioTranslations` (#19395).
 *
 * `call-caption` : un sous-titre d'appel en direct (`<callId>:<startMs>`),
 * persisté par le relais lui-même (`call-transcription-relay.ts`) qui écoute
 * `translationCompleted:<id>` — jamais une ligne `Message` (#16625).
 */
export const TRANSLATION_TARGET_NAMESPACES = ['post', 'comment', 'story', 'media-caption', 'media-alt', 'message-attachment-caption', 'message-attachment-alt', 'direct-text', 'call-caption', 'friend-request', 'user-bio'] as const;

export type TranslationTargetNamespace = (typeof TRANSLATION_TARGET_NAMESPACES)[number];

/**
 * Volontairement générique : TOUT identifiant namespacé est étranger au pipeline
 * des messages, y compris un namespace ajouté demain sans que ce fichier bouge.
 * Un `Message._id` est un ObjectId — il ne contient jamais de deux-points.
 */
const NAMESPACED_TARGET_PATTERN = /^([a-z][a-z0-9-]*):/;

export function translationTargetId(namespace: TranslationTargetNamespace, id: string): string {
  return `${namespace}:${id}`;
}

export function translationTargetNamespace(messageId: string): string | null {
  return NAMESPACED_TARGET_PATTERN.exec(messageId)?.[1] ?? null;
}

/**
 * `true` quand la cible est un message de conversation — donc quand le pipeline
 * des messages (persistance, chiffrement, stats, broadcast) doit s'en saisir.
 */
export function isMessageTranslationTarget(messageId: string): boolean {
  return translationTargetNamespace(messageId) === null;
}

/**
 * Le seul site qui reconnaît le refus transitoire : par son code, ou par son
 * libellé tant qu'un translator ancien peut encore ne porter que lui.
 * Confronté à la source Python par `transientPoolRefusal.contract.test.ts`.
 */
export const isTransientPoolRefusal = (event: { readonly error?: string; readonly errorCode?: string }): boolean =>
  event.errorCode === TRANSLATION_POOL_FULL_ERROR_CODE || event.error === LEGACY_POOL_FULL_ERROR;
