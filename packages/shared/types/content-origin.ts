/**
 * Origine d'un contenu et nature d'un audio (#21177, #21184) — source de
 * vérité UNIQUE, lue par la passerelle à l'envoi et recopiée par les trois
 * clients pour l'affichage (`originFamily` est la seule loi d'affichage).
 *
 * `forwarded` n'est JAMAIS déclarable : seule la passerelle l'écrit, quand
 * elle a elle-même admis un transfert. `null` = origine inconnue (message
 * historique ou ancien client) ⇒ aucun marqueur.
 *
 * Métadonnée EN CLAIR hors E2EE. `suggested` (D8, #22890) : un texte né d'une
 * réponse suggérée locale porte cette provenance (AI Act, art. 50(2)), sans
 * marqueur (D14, #22896). En conversation chiffrée de bout en bout, l'origine
 * déclarée voyage DANS la charge chiffrée (`E2EEContentV1.origin`) et les
 * clients n'en écrivent AUCUNE en clair : retirer `suggested` seul ferait de son
 * absence le signe d'une suggestion. La passerelle garde le `typed`/`pasted` en
 * clair d'un ancien client iOS (#21240), jamais `suggested` (`originInClear`).
 * @see docs/product/planche-origine-et-audios.html
 * @see docs/product/reponses-suggerees-locales.md
 */
import type { AttachmentType } from './attachment-type.js';

export const CONTENT_ORIGINS = ['captured', 'typed', 'pasted', 'imported', 'forwarded', 'suggested'] as const;
export type ContentOrigin = (typeof CONTENT_ORIGINS)[number];

export const DECLARABLE_ORIGINS = ['captured', 'typed', 'pasted', 'imported', 'suggested'] as const;
export type DeclarableOrigin = (typeof DECLARABLE_ORIGINS)[number];

export type OriginFamily = 'live' | 'external';

export const AUDIO_KINDS = ['voice', 'file', 'talkie', 'voicemail'] as const;
export type AudioKind = (typeof AUDIO_KINDS)[number];

const isOneOf = <T extends string>(values: readonly T[], raw: unknown): raw is T =>
  typeof raw === 'string' && (values as readonly string[]).includes(raw);

export const parseDeclaredOrigin = (raw: unknown): DeclarableOrigin | null =>
  isOneOf(DECLARABLE_ORIGINS, raw) ? raw : null;

/** Les origines d'un TEXTE seulement : une pièce jointe ne naît jamais d'une suggestion. */
const TEXT_ONLY_ORIGINS: readonly DeclarableOrigin[] = ['suggested'];

export type DeclarableAttachmentOrigin = Exclude<DeclarableOrigin, 'suggested'>;

export const parseDeclaredAttachmentOrigin = (raw: unknown): DeclarableAttachmentOrigin | null => {
  const origin = parseDeclaredOrigin(raw);
  return origin === null || TEXT_ONLY_ORIGINS.includes(origin) ? null : (origin as DeclarableAttachmentOrigin);
};

/** Les origines qui ne partent jamais en clair à côté d'un contenu chiffré de bout en bout. */
const SEALED_ONLY_ORIGINS: readonly ContentOrigin[] = ['suggested'];

/**
 * L'origine qu'un message peut porter EN CLAIR. En conversation chiffrée de bout
 * en bout, `suggested` voyage dans la charge chiffrée ou ne part pas (D8, #22890) :
 * le client ne l'écrit pas à côté, et la passerelle ne la garde pas si un client
 * l'y écrit quand même.
 */
export const originInClear = <T extends ContentOrigin>(
  origin: T | null,
  context: { readonly endToEnd: boolean },
): T | null => (origin !== null && context.endToEnd && SEALED_ONLY_ORIGINS.includes(origin) ? null : origin);

export const isContentOrigin = (raw: unknown): raw is ContentOrigin => isOneOf(CONTENT_ORIGINS, raw);

/** `suggested` est écrit par l'auteur dans l'app : direct, sans marqueur (D14, #22896). */
const LIVE_ORIGINS: readonly ContentOrigin[] = ['captured', 'typed', 'suggested'];

export const originFamily = (origin: ContentOrigin | null | undefined): OriginFamily | null => {
  if (origin == null) return null;
  return LIVE_ORIGINS.includes(origin) ? 'live' : 'external';
};

export const capturedInAppOf = (input: {
  readonly origin: string | null | undefined;
  readonly legacyCapturedInApp: boolean | null | undefined;
}): boolean =>
  input.origin === 'captured' || (input.origin == null && input.legacyCapturedInApp === true);

export const parseDeclaredAudioKind = (
  raw: unknown,
  attachmentType: AttachmentType | string | null | undefined,
): AudioKind | null => (attachmentType === 'audio' && isOneOf(AUDIO_KINDS, raw) ? raw : null);
