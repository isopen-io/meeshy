import { isSameLanguage, normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';

import { mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { resolveReaderLanguages } from '@/lib/reader';
import { translationChoiceStore } from '@/lib/translation/choices';

import { currentDeviceLocale, httpTransport } from './client';
import type { HttpTransport } from './http';
import type { MessagesInfiniteData } from './messages-pages';
import { sessionStore } from './session';
import type { Message } from './types';

/**
 * **UN FIL NE TÉLÉCHARGE QUE LES TRADUCTIONS QU'IL PEUT MONTRER** (#26684, contrat C17) — les langues du lecteur, celle
 * de l'interface, et toute langue choisie sur un message du fil. Les autres se disent par leur code
 * (`availableLanguages`) et se lisent au geste (`held-translations.ts`).
 *
 * Un fil chiffré n'a pas de traduction serveur : son adresse ne change pas, ni la copie hors ligne rangée sous elle.
 */
export type ThreadLanguagesDeps = { readonly transport: HttpTransport; readonly threadLanguages?: (() => readonly string[]) | undefined };

function readerThreadLanguages(): readonly string[] {
  const { session } = sessionStore.getState();
  return [currentInterfaceLanguage(), ...resolveReaderLanguages({ source: 'gateway', session: session as Parameters<typeof resolveReaderLanguages>[0]['session'], deviceLocale: currentDeviceLocale() })];
}

const rowsOf = (cached: MessagesInfiniteData | undefined): readonly Message[] =>
  Array.isArray(cached?.pages) ? cached.pages.flatMap((page) => page.messages) : [];

export function threadLanguagesFor(deps: ThreadLanguagesDeps, conversationId: string, cached?: MessagesInfiniteData): readonly string[] {
  const reader = deps.threadLanguages ?? (deps.transport === httpTransport ? readerThreadLanguages : undefined);
  if (reader === undefined || !mayPersistConversationContent(conversationId)) return [];
  const chosen = translationChoiceStore.getState().byContent;
  const picked = chosen.size === 0 ? [] : rowsOf(cached).flatMap((row) => {
    const language = chosen.get(row.id);
    return language === undefined || isSameLanguage(language, row.originalLanguage) ? [] : [language];
  });
  return [...new Set([...reader(), ...picked].map(normalizeLanguageForDedup))].sort();
}

/** Une passerelle d'avant filtre les textes sans dire ce qu'elle a tu : ses pages se lisent sans filtre, pour la session. */
const silentGateways = new WeakSet<HttpTransport>();

export const mayFilterLanguages = (transport: HttpTransport): boolean => !silentGateways.has(transport);

/** `true` quand cette page filtrée ne dit pas les langues retirées : elle est à relire entière. */
export function hidesLanguages(transport: HttpTransport, rows: readonly Message[]): boolean {
  if (rows.length === 0 || rows.some((row) => row.availableLanguages !== undefined)) return false;
  silentGateways.add(transport);
  return true;
}

/**
 * Les langues du lecteur ont changé depuis que ces pages ont été lues : un texte existe, dans une langue demandée, que
 * la rangée ne tient pas. Les pages anciennes ne se reprennent alors pas du cache.
 */
export function missesRequestedText(cached: MessagesInfiniteData | undefined, languages: readonly string[]): boolean {
  const lacks = (available: readonly string[] | undefined, held: readonly string[]): boolean =>
    (available ?? []).some((code) => languages.some((language) => isSameLanguage(language, code)) && !held.some((one) => isSameLanguage(one, code)));
  return rowsOf(cached).some(
    (row) =>
      lacks(row.availableLanguages, (row.translations ?? []).map(({ targetLanguage }) => targetLanguage)) ||
      (row.attachments ?? []).some((piece) => lacks(piece.availableLanguages, Object.keys(piece.translations ?? {}))),
  );
}
