import type { QueryClient } from '@tanstack/react-query';
import * as messagesEndpoints from '@meeshy/shared/api/endpoints/messages';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import type { HttpTransport } from './http';
import { patchThreadMessages } from './messages';
import type { Message } from './types';

/**
 * **TOUTES LES TRADUCTIONS D'UN MESSAGE** (#26651) — une page du fil ne porte que les langues du lecteur
 * (`thread-languages.ts`) ; la feuille de traduction lit le reste ici, à son ouverture. C'est la seule voie d'un message
 * qu'aucun moteur ne retraduira : éphémère, flouté, d'avant le bout en bout.
 *
 * La route ne rend que le TEXTE : les pistes et transcriptions d'un vocal n'y sont pas. Un refus, une panne ou une réponse
 * illisible ne retirent rien : la feuille montre ce que le fil tient.
 */
type ServedTranslation = Message['translations'][number];

const isServedTranslation = (entry: unknown): entry is ServedTranslation => {
  if (typeof entry !== 'object' || entry === null) return false;
  const { targetLanguage, translatedContent } = entry as { readonly targetLanguage?: unknown; readonly translatedContent?: unknown };
  return typeof targetLanguage === 'string' && targetLanguage !== '' && typeof translatedContent === 'string' && translatedContent !== '';
};

const withMissingLanguages = (message: Message, served: readonly ServedTranslation[]): Message => {
  const held = message.translations ?? [];
  const missing = served.filter(({ targetLanguage }) => !held.some((known) => isSameLanguage(known.targetLanguage, targetLanguage)));
  return missing.length === 0 ? message : { ...message, translations: [...held, ...missing] };
};

export async function readMessageLanguages(params: {
  readonly queryClient: QueryClient;
  readonly transport: HttpTransport;
  readonly conversationId: string;
  readonly messageId: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const { queryClient, transport, conversationId, messageId, signal } = params;
  const result = await transport.request<{ readonly originalContent?: unknown; readonly translations?: unknown } | null>({
    method: 'GET',
    path: messagesEndpoints.byMessageIdTranslations(messageId),
    signal,
  });
  if (!result.ok || !Array.isArray(result.data?.translations)) return;
  const { originalContent, translations } = result.data;
  const served = translations.filter(isServedTranslation);
  /* Le texte lu et le texte tenu peuvent différer d'une modification : les versions de l'un ne se posent pas sous l'autre. */
  patchThreadMessages(queryClient, conversationId, (messages) =>
    messages.map((message) => (message.id === messageId && message.content === originalContent ? withMissingLanguages(message, served) : message)),
  );
}
