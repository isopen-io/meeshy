import {
  capturedInAppOf,
  parseDeclaredAttachmentOrigin,
  parseDeclaredAudioKind,
  type AudioKind,
  type DeclarableAttachmentOrigin,
} from '@meeshy/shared/types/content-origin';
import { parseDeclaredVoicemailCallId } from '@meeshy/shared/utils/voicemail';
import type { AttachmentType } from '@meeshy/shared/types/attachment-type';

export type DeclaredProvenanceInput = {
  readonly declaredOrigin: unknown;
  readonly legacyCapturedInApp: boolean;
  readonly declaredAudioKind: unknown;
  readonly declaredVoicemailCallId?: unknown;
  readonly attachmentType: AttachmentType | string;
};

export type DeclaredProvenanceFields = {
  readonly capturedInApp: boolean;
  readonly origin?: DeclarableAttachmentOrigin;
  readonly audioKind?: AudioKind;
  readonly voicemailCallId?: string;
};

/**
 * Ce que le client DÉCLARE de la naissance d'une pièce (#21177, #21184), lu
 * par les deux portes d'upload (multipart et TUS), chiffrées comprises.
 *
 * Une déclaration invalide est IGNORÉE, jamais refusée : l'upload passe sans
 * origine. `forwarded` n'est pas déclarable, ni `suggested` (un texte
 * seulement, D8 #22890). L'ancien `capturedInApp` vrai seul vaut `captured`, et `capturedInApp` stocké vaut vrai exactement quand
 * l'origine est `captured`. Les clés absentes ne sont pas écrites : la ligne
 * d'un ancien client reste identique à celle d'hier.
 *
 * Une messagerie (#21180) nomme l'appel qu'elle suit ; sans appel lisible elle
 * redevient un vocal ordinaire. Le rattachement n'est qu'une DEMANDE ici :
 * `voicemailAdmission.ts` le juge quand la pièce rejoint son message.
 */
export const declaredProvenanceFields = (input: DeclaredProvenanceInput): DeclaredProvenanceFields => {
  const origin = parseDeclaredAttachmentOrigin(input.declaredOrigin) ?? (input.legacyCapturedInApp ? 'captured' : null);
  const declaredKind = parseDeclaredAudioKind(input.declaredAudioKind, input.attachmentType);
  const voicemailCallId = declaredKind === 'voicemail' ? parseDeclaredVoicemailCallId(input.declaredVoicemailCallId) : null;
  const audioKind = declaredKind === 'voicemail' && !voicemailCallId ? 'voice' : declaredKind;
  return {
    capturedInApp: capturedInAppOf({ origin, legacyCapturedInApp: input.legacyCapturedInApp }),
    ...(origin ? { origin } : {}),
    ...(audioKind ? { audioKind } : {}),
    ...(voicemailCallId ? { voicemailCallId } : {}),
  };
};
