import { originInClear, parseDeclaredOrigin, type ContentOrigin } from '@meeshy/shared/types/content-origin';

export type MessageOriginInput = {
  readonly declared: unknown;
  /** Un transfert ADMIS par `admitMessageForward`, `forwardedFromId` écrit sur la ligne. */
  readonly forwarded: boolean;
  readonly messageSource: string | undefined;
  /** Le message porte un texte : clair non vide, ou chiffré (E2EE). */
  readonly hasText: boolean;
  /** La conversation est chiffrée de bout en bout : certaines origines n'y vivent que scellées. */
  readonly endToEnd: boolean;
};

/**
 * L'origine du TEXTE d'un message (#21177), résolue à l'écriture par les trois
 * transports d'envoi (REST, socket texte, socket pièces jointes) qui
 * convergent sur `MessageProcessor.saveMessage`.
 *
 * La passerelle ne croit jamais un client pour `forwarded` : elle l'écrit
 * elle-même quand le transfert est admis, quelle que soit la déclaration.
 * Une déclaration invalide vaut `null` — jamais un refus. En E2EE, `suggested`
 * ne s'écrit pas : elle voyage dans la charge chiffrée (D8, #22890), et un client
 * qui l'écrirait en clair ne la verrait pas gardée.
 */
export const resolveMessageOrigin = (input: MessageOriginInput): ContentOrigin | null => {
  if ((input.messageSource ?? 'user') !== 'user' || !input.hasText) return null;
  if (input.forwarded) return 'forwarded';
  return originInClear(parseDeclaredOrigin(input.declared), { endToEnd: input.endToEnd });
};

/** La clé n'est écrite que résolue : la ligne d'un ancien client reste identique à celle d'hier. */
export const originField = (origin: ContentOrigin | null): { readonly origin?: ContentOrigin } =>
  origin ? { origin } : {};
