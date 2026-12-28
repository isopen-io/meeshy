import type { QueryClient } from '@tanstack/react-query';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import type { ConversationsDeps } from './conversations';
import { patchThreadMessages, requestMessageRows } from './messages';
import type { Attachment, Message } from './types';

/**
 * **LIRE UNE TRADUCTION QUI EXISTE ET QUE LE FIL NE TIENT PAS** (#26684) — la fenêtre d'un seul message, dans les langues
 * demandées : son texte, sa transcription et sa piste audio, sous la même loi de lecture que le fil (un invité y a
 * droit). Ce qui arrive rejoint la rangée ; un message modifié entre-temps garde son nouveau texte, sans l'ancienne
 * traduction. Rend `false` quand rien n'a pu être lu.
 */
export async function readHeldTranslations(params: {
  readonly deps: ConversationsDeps;
  readonly queryClient: QueryClient;
  readonly conversationId: string;
  readonly messageId: string;
  readonly languages: readonly string[];
}): Promise<boolean> {
  const { deps, queryClient, conversationId, messageId, languages } = params;
  if (languages.length === 0) return false;
  const served = await requestMessageRows({ ...deps, conversationId, query: { around: messageId, limit: '1' }, threadLanguages: () => languages });
  const row = served.ok ? served.data.rows.find(({ id }) => id === messageId) : undefined;
  if (row === undefined) return false;
  patchThreadMessages(queryClient, conversationId, (messages) => messages.map((held) => (held.id === messageId && held.content === row.content ? withTranslationsOf(held, row) : held)));
  return true;
}

function withTranslationsOf(held: Message, served: Message): Message {
  const incoming = served.translations ?? [];
  const kept = (held.translations ?? []).filter((entry) => !incoming.some((next) => isSameLanguage(next.targetLanguage, entry.targetLanguage)));
  return {
    ...held,
    translations: [...kept, ...incoming],
    ...(served.availableLanguages === undefined ? {} : { availableLanguages: served.availableLanguages }),
    ...(held.attachments === undefined ? {} : { attachments: held.attachments.map((piece) => withTracksOf(piece, served.attachments?.find(({ id }) => id === piece.id))) }),
  };
}

const withTracksOf = (held: Attachment, served: Attachment | undefined): Attachment =>
  served?.translations == null ? held : { ...held, translations: { ...held.translations, ...served.translations } };
