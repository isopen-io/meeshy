import { E2EE_PLAINTEXT_REFUSED } from '../messaging/e2eePlaintextAdmission';

/**
 * POURQUOI un fond est refusé — le mien (#10631) comme celui de tous (#26356) : un
 * statut, un code stable que les clients traduisent, un message court. Aucun ne dit
 * ce que le serveur garde, ni ce qu'il fait d'un fichier (#26346).
 */
export type BackgroundRefusal = {
  readonly status: 400 | 403 | 404 | 413 | 415;
  readonly code: string;
  readonly message: string;
};

export const BACKGROUND_REFUSALS = {
  invalid: { status: 400, code: 'INVALID_APPEARANCE', message: 'Invalid appearance' },
  'not-owned': { status: 403, code: 'PACK_NOT_OWNED', message: 'Pack not owned' },
  'attachment-unavailable': { status: 404, code: 'ATTACHMENT_NOT_AVAILABLE', message: 'Attachment not available' },
  /** Les limites d'un fichier de fond, jugées sur ce que la passerelle a mesuré. */
  'media-too-large': { status: 413, code: 'BACKGROUND_MEDIA_TOO_LARGE', message: 'Ce fichier est trop lourd pour un fond' },
  'video-too-long': { status: 413, code: 'BACKGROUND_VIDEO_TOO_LONG', message: 'Cette vidéo est trop longue pour un fond' },
  'media-unsupported': { status: 415, code: 'BACKGROUND_MEDIA_UNSUPPORTED', message: 'Ce format ne convient pas à un fond' },
  /** Une image imposée à quelqu'un qui n'est pas un Ami. */
  'needs-friendship': {
    status: 403,
    code: 'SHARED_BACKGROUND_NEEDS_FRIENDSHIP',
    message: 'Une photo ou une vidéo comme fond commun demande d’être Amis',
  },
  'end-to-end': {
    status: 400,
    code: E2EE_PLAINTEXT_REFUSED,
    message: 'Cette conversation est chiffrée de bout en bout : son fond commun est un modèle ou une couleur',
  },
  /** Un administrateur de la plateforme, absent de la conversation, n'y impose pas de fichier. */
  'members-only': {
    status: 403,
    code: 'SHARED_BACKGROUND_FORBIDDEN',
    message: 'Seul un membre de la conversation y choisit une photo ou une vidéo comme fond commun',
  },
} as const satisfies Readonly<Record<string, BackgroundRefusal>>;
