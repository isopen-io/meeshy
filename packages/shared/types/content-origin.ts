/**
 * Origine d'un contenu et nature d'un audio (#21177, #21184) — source de
 * vérité UNIQUE, lue par la passerelle à l'envoi et recopiée par les trois
 * clients pour l'affichage (`originFamily` est la seule loi d'affichage).
 *
 * `forwarded` n'est JAMAIS déclarable : seule la passerelle l'écrit, quand
 * elle a elle-même admis un transfert. `null` = origine inconnue (message
 * historique ou ancien client) ⇒ aucun marqueur.
 *
 * Métadonnée EN CLAIR, conversations E2EE comprises, comme `lensSlug`.
 * @see docs/product/planche-origine-et-audios.html
 */
import type { AttachmentType } from './attachment-type.js';

export const CONTENT_ORIGINS = ['captured', 'typed', 'pasted', 'imported', 'forwarded'] as const;
export type ContentOrigin = (typeof CONTENT_ORIGINS)[number];

export const DECLARABLE_ORIGINS = ['captured', 'typed', 'pasted', 'imported'] as const;
export type DeclarableOrigin = (typeof DECLARABLE_ORIGINS)[number];

export type OriginFamily = 'live' | 'external';

export const AUDIO_KINDS = ['voice', 'file', 'talkie', 'voicemail'] as const;
export type AudioKind = (typeof AUDIO_KINDS)[number];

const isOneOf = <T extends string>(values: readonly T[], raw: unknown): raw is T =>
  typeof raw === 'string' && (values as readonly string[]).includes(raw);

export const parseDeclaredOrigin = (raw: unknown): DeclarableOrigin | null =>
  isOneOf(DECLARABLE_ORIGINS, raw) ? raw : null;

export const isContentOrigin = (raw: unknown): raw is ContentOrigin => isOneOf(CONTENT_ORIGINS, raw);

const LIVE_ORIGINS: readonly ContentOrigin[] = ['captured', 'typed'];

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
