import {
  capturedInAppOf,
  parseDeclaredAudioKind,
  parseDeclaredOrigin,
  type AudioKind,
  type DeclarableOrigin,
} from '@meeshy/shared/types/content-origin';
import type { AttachmentType } from '@meeshy/shared/types/attachment-type';

export type DeclaredProvenanceInput = {
  readonly declaredOrigin: unknown;
  readonly legacyCapturedInApp: boolean;
  readonly declaredAudioKind: unknown;
  readonly attachmentType: AttachmentType | string;
};

export type DeclaredProvenanceFields = {
  readonly capturedInApp: boolean;
  readonly origin?: DeclarableOrigin;
  readonly audioKind?: AudioKind;
};

/**
 * Ce que le client DÉCLARE de la naissance d'une pièce (#21177, #21184), lu
 * par les deux portes d'upload (multipart et TUS), chiffrées comprises.
 *
 * Une déclaration invalide est IGNORÉE, jamais refusée : l'upload passe sans
 * origine. `forwarded` n'est pas déclarable. L'ancien `capturedInApp` vrai
 * seul vaut `captured`, et `capturedInApp` stocké vaut vrai exactement quand
 * l'origine est `captured`. Les clés absentes ne sont pas écrites : la ligne
 * d'un ancien client reste identique à celle d'hier.
 */
export const declaredProvenanceFields = (input: DeclaredProvenanceInput): DeclaredProvenanceFields => {
  const origin = parseDeclaredOrigin(input.declaredOrigin) ?? (input.legacyCapturedInApp ? 'captured' : null);
  const audioKind = parseDeclaredAudioKind(input.declaredAudioKind, input.attachmentType);
  return {
    capturedInApp: capturedInAppOf({ origin, legacyCapturedInApp: input.legacyCapturedInApp }),
    ...(origin ? { origin } : {}),
    ...(audioKind ? { audioKind } : {}),
  };
};
