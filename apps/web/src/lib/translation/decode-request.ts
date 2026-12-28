import type { TranslationRequest } from '@meeshy/shared/types/translation-request';

/**
 * LIRE UNE DEMANDE venue du serveur ou du stockage (#26314). Un garde de forme
 * écrit ici : le schéma partagé amènerait `zod` dans la page. Une charge que
 * l'on ne lit pas entièrement ne vaut rien (`null`).
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isNullableText = (value: unknown): boolean => value === null || typeof value === 'string';
const isDate = (value: unknown): boolean => isText(value) && !Number.isNaN(Date.parse(value));

const STATES: readonly unknown[] = ['pending', 'running', 'partial', 'ready', 'failed', 'cancelled'];
const STAGE_KINDS: readonly unknown[] = ['transcription', 'text', 'voice'];
const STAGE_STATES: readonly unknown[] = ['pending', 'running', 'ready', 'failed', 'skipped'];

const isStage = (value: unknown): boolean =>
  isRecord(value) &&
  STAGE_KINDS.includes(value.kind) &&
  STAGE_STATES.includes(value.state) &&
  (value.progress === undefined || (typeof value.progress === 'number' && value.progress >= 0 && value.progress <= 1));

const isRequest = (value: unknown): value is TranslationRequest =>
  isRecord(value) &&
  isRecord(value.target) &&
  isText(value.target.kind) &&
  isText(value.target.id) &&
  (value.target.part === undefined || isText(value.target.part)) &&
  isNullableText(value.sourceLanguage) &&
  isText(value.targetLanguage) &&
  isText(value.contentVersion) &&
  (value.engine === 'device' || value.engine === 'meeshy') &&
  Array.isArray(value.stages) &&
  value.stages.length > 0 &&
  value.stages.every(isStage) &&
  STATES.includes(value.state) &&
  isNullableText(value.failure) &&
  isDate(value.requestedAt) &&
  isDate(value.updatedAt);

export const decodeTranslationRequest = (value: unknown): TranslationRequest | null => (isRequest(value) ? value : null);
