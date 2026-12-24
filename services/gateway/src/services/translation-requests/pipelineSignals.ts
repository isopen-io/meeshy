/**
 * CE QUE LE PIPELINE ANNONCE, ramené à la seule question qu'une demande pose :
 * « ce contenu, dans cette langue, a-t-il avancé ? » (#26312).
 *
 * Un signal ne porte ni texte ni résultat : il dit d'aller relire le contenu
 * rangé. Il peut partir AVANT que la traduction soit écrite, l'appelant relit donc
 * plusieurs fois.
 */
import type { EventEmitter } from 'node:events';
import type { TranslationFailureCode } from '@meeshy/shared/types/translation-request';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { TRANSLATION_REJECTED_ERROR_CODE, UNSUPPORTED_LANGUAGE_ERROR_CODE } from '../zmq-translation/types';

export type PipelineSignal = {
  readonly targetId: string;
  /** Absente : l'événement ne dit pas laquelle, toutes les langues attendues sont concernées. */
  readonly language?: string;
  readonly outcome: 'progressed' | 'finished' | 'failed';
  /** Vrai pour toutes les langues : le texte lui-même ne se traduit pas. */
  readonly isForEveryLanguage?: true;
  readonly failure?: TranslationFailureCode;
};

const NAMESPACED = /^(?:post|story|comment|media-caption):(.+)$/;

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** `post:<id>` désigne la publication `<id>` ; un message n'a pas d'espace de nom ; le reste n'est pas à nous. */
const targetIdOf = (messageId: unknown): string | null => {
  const id = text(messageId);
  if (!id) return null;
  return id.includes(':') ? (NAMESPACED.exec(id)?.[1] ?? null) : id;
};

type ReadSignal = (event: Readonly<Record<string, unknown>>) => PipelineSignal | null;

const signal = (
  targetId: string | null,
  language: unknown,
  outcome: PipelineSignal['outcome'],
  failure?: TranslationFailureCode,
): PipelineSignal | null => {
  if (!targetId) return null;
  const code = text(language);
  return {
    targetId,
    outcome,
    ...(code ? { language: normalizeLanguageForDedup(code) } : {}),
    ...(failure ? { failure } : {}),
  };
};

const UNSUPPORTED_FAILURES: Readonly<Record<string, TranslationFailureCode>> = {
  [UNSUPPORTED_LANGUAGE_ERROR_CODE]: 'unsupported-pair',
  [TRANSLATION_REJECTED_ERROR_CODE]: 'rejected',
};

const CLIENT_EVENTS: Readonly<Record<string, ReadSignal>> = {
  translationCompleted: (event) => {
    const result = record(event.result);
    return signal(targetIdOf(result.messageId), result.targetLanguage ?? event.targetLanguage, 'finished');
  },
  translationError: (event) => signal(targetIdOf(event.messageId), event.targetLanguage, 'failed', 'unavailable'),
  translationUnsupported: (event) =>
    signal(
      targetIdOf(event.messageId),
      event.targetLanguage,
      'failed',
      UNSUPPORTED_FAILURES[text(event.errorCode) ?? ''] ?? 'unavailable',
    ),
  translationSkipped: (event) => {
    const skipped = signal(targetIdOf(event.messageId), undefined, 'failed', 'rejected');
    return skipped && { ...skipped, isForEveryLanguage: true };
  },
};

const SERVICE_EVENTS: Readonly<Record<string, ReadSignal>> = {
  storyTextObjectTranslationCompleted: (event) => signal(targetIdOf(event.postId), undefined, 'progressed'),
  transcriptionReady: (event) => signal(targetIdOf(event.attachmentId), undefined, 'progressed'),
  transcriptionError: (event) => signal(targetIdOf(event.attachmentId), undefined, 'failed', 'unavailable'),
  audioTranslationReady: (event) => signal(targetIdOf(event.attachmentId), event.language, 'finished'),
  audioTranslationError: (event) => signal(targetIdOf(event.attachmentId), undefined, 'failed', 'unavailable'),
};

export type PipelineEmitter = Pick<EventEmitter, 'on' | 'removeListener'>;

/** Branche l'écoute et rend de quoi la débrancher. */
export function listenToPipeline(
  sources: { readonly service: PipelineEmitter; readonly client: PipelineEmitter | null },
  onSignal: (signal: PipelineSignal) => Promise<void>,
  onError: (error: unknown) => void,
): () => void {
  const attach = (emitter: PipelineEmitter, events: Readonly<Record<string, ReadSignal>>) =>
    Object.entries(events).map(([name, read]) => {
      const listener = (event: unknown) => {
        const seen = read(record(event));
        if (seen) onSignal(seen).catch(onError);
      };
      emitter.on(name, listener);
      return () => void emitter.removeListener(name, listener);
    });
  const detach = [
    ...attach(sources.service, SERVICE_EVENTS),
    ...(sources.client ? attach(sources.client, CLIENT_EVENTS) : []),
  ];
  return () => detach.forEach((stop) => stop());
}
