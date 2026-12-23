/**
 * La phrase d'un message ou d'une réponse de Bring (#26042), dans la langue de qui la LIT. L'identifiant voyage, la
 * phrase se compose à l'arrivée : aucun texte libre, aucun passage par le traducteur.
 */
import type { BringMessage, BringStopReply } from '../types/bring.js';
import { normalizeLanguageCode } from './language-normalize.js';
import { NOTIFICATION_LANGUAGES, normalizeNotificationLanguage, notificationString } from './notification-strings.js';

export type BringPhraseId = BringMessage | BringStopReply;

export const bringMessagePhrase = (language: string | null | undefined, id: BringMessage): string =>
  notificationString(language, `bring.message.${id}`);

export const bringReplyPhrase = (language: string | null | undefined, id: BringStopReply): string =>
  notificationString(language, `bring.reply.${id}`);

export type BringWrittenPhrase = {
  readonly content: string;
  /** La langue où `content` est VRAIMENT écrit : celle de l'auteur, ou le repli de la table. */
  readonly language: string;
  /** Les autres langues de la table, sous les codes que `Message.translations` emploie (`zh`, jamais `zh-Hans`). */
  readonly translations: Readonly<Record<string, string>>;
};

const storedCode = (language: string): string => normalizeLanguageCode(language) ?? language;

/** Une phrase telle qu'elle s'écrit en conversation : dans la langue de son auteur, les autres déjà prêtes. */
export function writtenBringPhrase(authorLanguage: string | null | undefined, phraseIn: (language: string) => string): BringWrittenPhrase {
  const written = normalizeNotificationLanguage(authorLanguage);
  return {
    content: phraseIn(written),
    language: storedCode(written),
    translations: Object.fromEntries(
      NOTIFICATION_LANGUAGES.filter((language) => language !== written).map((language) => [storedCode(language), phraseIn(language)]),
    ),
  };
}
