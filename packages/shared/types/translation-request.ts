import { z } from 'zod';
import { TRANSLATION_ENGINES } from '../utils/translation-display.js';

/**
 * LE CONTRAT D'UNE DEMANDE (#26311) — une personne demande un contenu dans une
 * langue. Transcription, texte traduit et voix traduite sont les ÉTAPES d'une
 * seule demande, jamais trois demandes.
 *
 * La clé (`translationRequestKey`) rend la demande idempotente : même contenu,
 * même version, même langue, une seule tâche. Aucun champ ne porte de texte.
 */
export const TRANSLATION_TARGET_KINDS = [
  'message',
  /** Le vocal ou la vidéo d'un message. */
  'attachment',
  'post',
  /** Le son d'un post, d'un réel, d'une story ou d'un commentaire. */
  'post-media',
  /** La légende d'un média publié. */
  'media-caption',
  'comment',
  /** Tous les textes posés sur une story, sa légende comprise. */
  'story-text',
] as const;
export const TRANSLATION_STAGE_KINDS = ['transcription', 'text', 'voice'] as const;
export const TRANSLATION_STAGE_STATES = ['pending', 'running', 'ready', 'failed', 'skipped'] as const;
export const TRANSLATION_REQUEST_STATES = ['pending', 'running', 'partial', 'ready', 'failed', 'cancelled'] as const;
export const TRANSLATION_FAILURE_CODES = [
  'unavailable',
  'rejected',
  'unsupported-pair',
  'timeout',
  'offline',
  'consent-required',
  'not-allowed',
  'content-gone',
] as const;

export type TranslationTargetKind = (typeof TRANSLATION_TARGET_KINDS)[number];
export type TranslationStageKind = (typeof TRANSLATION_STAGE_KINDS)[number];
export type TranslationStageState = (typeof TRANSLATION_STAGE_STATES)[number];
export type TranslationRequestState = (typeof TRANSLATION_REQUEST_STATES)[number];
export type TranslationFailureCode = (typeof TRANSLATION_FAILURE_CODES)[number];

const language = z.string().min(2).max(16);
const identifier = z.string().min(1).max(128);

export const TranslationTargetSchema = z
  .object({
    kind: z.enum(TRANSLATION_TARGET_KINDS),
    id: identifier,
    /** Une partie que `id` ne suffit pas à nommer. Aucun contenu ne s'en sert encore : le serveur l'ignore. */
    part: identifier.optional(),
  })
  .strict();
export type TranslationTarget = z.infer<typeof TranslationTargetSchema>;

export const TranslationStageSchema = z
  .object({
    kind: z.enum(TRANSLATION_STAGE_KINDS),
    state: z.enum(TRANSLATION_STAGE_STATES),
    /** 0..1, seulement quand le moteur le MESURE. Absent = indéterminé, jamais estimé. */
    progress: z.number().min(0).max(1).optional(),
    failure: z.enum(TRANSLATION_FAILURE_CODES).optional(),
  })
  .strict();
export type TranslationStage = z.infer<typeof TranslationStageSchema>;

export const TranslationRequestSchema = z
  .object({
    target: TranslationTargetSchema,
    sourceLanguage: language.nullable(),
    targetLanguage: language,
    contentVersion: z.string().min(1).max(64),
    engine: z.enum(TRANSLATION_ENGINES),
    stages: z.array(TranslationStageSchema).min(1).max(TRANSLATION_STAGE_KINDS.length),
    state: z.enum(TRANSLATION_REQUEST_STATES),
    failure: z.enum(TRANSLATION_FAILURE_CODES).nullable(),
    requestedAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type TranslationRequest = z.infer<typeof TranslationRequestSchema>;

/** Ce qu'envoie `POST /translation-requests`. La version et la langue d'origine se lisent côté serveur. */
export const TranslationRequestInputSchema = z
  .object({ target: TranslationTargetSchema, targetLanguage: language })
  .strict();
export type TranslationRequestInput = z.infer<typeof TranslationRequestInputSchema>;

/** Au plus autant de contenus par lot (#26658) : le plafond d'une minute de demandes, compté par contenu. */
export const TRANSLATION_REQUEST_BATCH_MAX = 20;

/** Plusieurs contenus dans une même langue, en un seul appel. Une passerelle plus ancienne rend 400. */
export const TranslationRequestBatchInputSchema = z
  .object({ targets: z.array(TranslationTargetSchema).min(1).max(TRANSLATION_REQUEST_BATCH_MAX), targetLanguage: language })
  .strict();
export type TranslationRequestBatchInput = z.infer<typeof TranslationRequestBatchInputSchema>;

/** Ce que rend un lot, dans l'ordre demandé : pour chaque contenu, sa demande OU son refus. */
export type TranslationRequestBatchEntry = {
  readonly target: TranslationTarget;
  readonly request?: TranslationRequest;
  /** Le statut et le code qu'aurait rendus l'appel unitaire. */
  readonly refusal?: { readonly status: number; readonly code: string };
};
