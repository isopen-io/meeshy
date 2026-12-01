import { parseDeclaredOrigin, type ContentOrigin } from '@meeshy/shared/types/content-origin';

export type MessageOriginInput = {
  readonly declared: unknown;
  /** Un transfert ADMIS par `admitMessageForward`, `forwardedFromId` écrit sur la ligne. */
  readonly forwarded: boolean;
  readonly messageSource: string | undefined;
  /** Le message porte un texte : clair non vide, ou chiffré (E2EE). */
  readonly hasText: boolean;
};

/**
 * L'origine du TEXTE d'un message (#21177), résolue à l'écriture par les trois
 * transports d'envoi (REST, socket texte, socket pièces jointes) qui
 * convergent sur `MessageProcessor.saveMessage`.
 *
 * La passerelle ne croit jamais un client pour `forwarded` : elle l'écrit
 * elle-même quand le transfert est admis, quelle que soit la déclaration.
 * Une déclaration invalide vaut `null` — jamais un refus.
 */
export const resolveMessageOrigin = (input: MessageOriginInput): ContentOrigin | null => {
  if ((input.messageSource ?? 'user') !== 'user' || !input.hasText) return null;
  if (input.forwarded) return 'forwarded';
  return parseDeclaredOrigin(input.declared);
};

/** La clé n'est écrite que résolue : la ligne d'un ancien client reste identique à celle d'hier. */
export const originField = (origin: ContentOrigin | null): { readonly origin?: ContentOrigin } =>
  origin ? { origin } : {};
