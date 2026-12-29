import { normalizeLanguageCode } from './language-normalize.js';
import { isSupportedLanguage } from './languages.js';

/**
 * LA LANGUE QU'UNE CONVERSATION RETIENT (#26727) — on écrit à quelqu'un dans la
 * langue qu'on lui écrivait déjà. Quatre rangs : la décision de l'auteur pour ce
 * brouillon (pastille, ou réponse à la question d'envoi), le brouillon repris, la
 * dernière langue écrite dans la conversation, la langue de l'interface.
 *
 * La question d'envoi (`composeLanguageQuestion`) compare le texte à la langue
 * rendue ici : écrire dans la langue de la conversation ne demande donc rien,
 * même si elle diffère de l'interface. Hors d'une conversation, `remembered`
 * reste `null` et l'interface garde son rang.
 */
export type ComposeLanguageSource = 'chosen' | 'draft' | 'conversation' | 'interface';

export type ComposeLanguageInput = {
  readonly chosen: string | null;
  readonly draft: string | null;
  readonly remembered: string | null;
  readonly interfaceLanguage: string | null;
};

export type ComposeLanguage = { readonly language: string; readonly source: ComposeLanguageSource };

export const COMPOSE_LANGUAGE_FALLBACK = 'fr';

const known = (code: string | null): string | null => {
  const language = normalizeLanguageCode(code);
  return language !== undefined && isSupportedLanguage(language) ? language : null;
};

export function resolveComposeLanguage(input: ComposeLanguageInput): ComposeLanguage {
  const ranks: readonly (readonly [ComposeLanguageSource, string | null])[] = [
    ['chosen', input.chosen],
    ['draft', input.draft],
    ['conversation', input.remembered],
  ];
  const held = ranks.flatMap(([source, code]) => {
    const language = known(code);
    return language === null ? [] : [{ language, source }];
  })[0];
  return held ?? { language: known(input.interfaceLanguage) ?? COMPOSE_LANGUAGE_FALLBACK, source: 'interface' };
}

/** Ce que la conversation retient une fois ce texte parti. Un envoi sans texte ne dit rien d'une langue. */
export function rememberComposeLanguage(input: {
  readonly text: string;
  readonly sent: string | null;
  readonly remembered: string | null;
}): string | null {
  const before = known(input.remembered);
  return input.text.trim() === '' ? before : (known(input.sent) ?? before);
}
