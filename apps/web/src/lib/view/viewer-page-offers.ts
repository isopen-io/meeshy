import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment, Message } from '@/lib/api/types';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';

import { loosePieceLeaves, mediaLeaves, type ExitMessage } from './content-exit';
import { forwardRefusalOf, sharePieceOf } from './forward';
import { kindOf } from './message';
import { pieceProtectionIsKnown } from './piece-protection';
import { quotedIsProtected } from './quoted-protection';

/**
 * CE QUE LA VISIONNEUSE OFFRE SUR UNE PAGE (#6303) — miroir de la colonne
 * d'actions d'iOS (`ConversationMediaGalleryView.mediaActions`, `+Menu.swift`) :
 * Enregistrer, Réagir, Répondre, Post it — et, depuis #8884,
 * PARTAGER : la pièce part vers une personne, plusieurs, un groupe, ou se
 * publie (feuille d'envoi commune, `openSendSheet`).
 *
 * TROIS QUESTIONS, DANS CET ORDRE.
 *  1. **La pièce est-elle voilée ?** Une vue unique, un flou ou un
 *     chiffrement — au niveau du MESSAGE comme de la PIÈCE — ferme les cinq
 *     portes d'un coup. La garde vit au rang de l'EXISTENCE du bouton, jamais
 *     d'un bouton qui refuserait après le tap. Elle se lit sur la pièce
 *     ORIGINALE : une pièce floutée que l'on vient de révéler
 *     (`revealedAttachment`) reste une pièce floutée pour ce qu'elle a le
 *     droit de quitter.
 *  2. **A-t-elle le droit de SORTIR ?** (#9573) Enregistrer, Partager et
 *     Créer font quitter Meeshy à la pièce : la loi de sortie les retire à
 *     tout contenu qui disparaît (`mediaLeaves`, `content-exit.ts`), jugée sur
 *     le message ENTIER — la pièce ordinaire d'un message dont une autre pièce
 *     est à vue unique ne sort pas. De bout en bout, la protection servie ne
 *     fait pas foi (`pieceProtectionIsKnown`). Réagir et Répondre ne sortent
 *     rien : ils restent.
 *  3. **L'hôte sait-il faire l'action ?** Loi 4 — un contrôle existe s'il a un
 *     effet : chaque capacité est déclarée par l'hôte (le fil sait répondre,
 *     l'écran des médias non ; un hôte sans porte de fichier ne sait pas
 *     enregistrer).
 *
 * Un envoi encore LOCAL (`cid_…`, `client-message-id.ts`) n'offre rien : la
 * passerelle n'en connaît pas l'identifiant (Réagir, Répondre), et ses pièces
 * ne sont encore que des aperçus `blob:` de l'appareil (Enregistrer, Créer).
 */
export type MediaViewerCapabilities = {
  readonly save: boolean;
  readonly react: boolean;
  readonly reply: boolean;
  readonly compose: boolean;
  /** Partager (#8884) — l'hôte sait ouvrir la feuille d'envoi avec cette pièce. */
  readonly share: boolean;
};

export type MediaPageOffers = MediaViewerCapabilities;

export const NO_MEDIA_OFFERS: MediaPageOffers = { save: false, react: false, reply: false, compose: false, share: false };

const isLocalSend = (id: string): boolean => id.startsWith('cid_');

export type ProtectableMessage = ExitMessage & Pick<Message, 'id'> & { readonly conversationId?: string };

export function mediaPageOffers(params: {
  readonly attachment: Attachment;
  readonly message: ProtectableMessage;
  readonly capabilities: MediaViewerCapabilities;
  readonly now: number;
  /** Le porteur est une CITATION : sa nature doit être déclarée pour que la pièce sorte. */
  readonly quoted?: boolean;
}): MediaPageOffers {
  const { attachment, message, capabilities, now } = params;
  if (quotedIsProtected(message) || quotedIsProtected(attachment) || isLocalSend(message.id)) return NO_MEDIA_OFFERS;
  const kind = kindOf(attachment);
  const visual = kind === 'image' || kind === 'video';
  const leaves = attachment.fileUrl !== '' && pieceProtectionIsKnown(message) && mediaLeaves({ message, piece: attachment, now, source: params.quoted === true ? 'quote' : 'message' });
  return {
    save: capabilities.save && leaves,
    react: capabilities.react,
    reply: capabilities.reply,
    compose: capabilities.compose && visual && leaves,
    share: capabilities.share && leaves,
  };
}

/**
 * UNE PAGE TELLE QUE LA VISIONNEUSE LA REMET À SES ACTIONS — la pièce
 * ORIGINALE (jamais sa copie révélée), le message qui la porte, ce qu'elle
 * offre, et le geste « Répondre » que seul l'hôte sait câbler (il referme la
 * visionneuse et arme la citation de la pièce dans le composeur du fil).
 */
export type MediaViewerPage = {
  readonly attachment: Attachment;
  readonly messageId: string;
  readonly conversationId: string;
  readonly offers: MediaPageOffers;
  /** « Transcrire » d'un vocal (#10700) — faux quand le serveur ne lit pas le message ou que l'envoi est local ; absent ⇒ offert. */
  readonly transcribe?: boolean;
  readonly onReply?: () => void;
  /** Ce que « Partager » remet à la feuille d'envoi — posé par l'hôte qui sait de quoi la pièce est la pièce (message, publication, média nu). */
  readonly share?: SendSheetRequest;
  /** « Imager » (#13881) — la pièce composée par le moteur des stories ; posé par l'hôte qui sait la composer (média nu d'un commentaire). */
  readonly imager?: () => void;
  /** Ce que « Ajouter au Kernel » garde d'une page de publication : son lien, jamais ses médias (#26059). */
  readonly keepsLink?: PublicationLink;
};

export type PublicationLink = { readonly link: KernelLinkTarget; readonly title: string };

const isVideo = (attachment: Attachment): boolean => kindOf(attachment) === 'video';

/** La feuille peint une vidéo par SA lecture (`<video preload="metadata">`) : lui remettre une vignette image la casserait. L'image prend sa vignette, sinon son fichier. */
const previewUrlOf = (attachment: Attachment): string =>
  !isVideo(attachment) && attachment.thumbnailUrl !== undefined && attachment.thumbnailUrl !== ''
    ? attachmentSrc(attachment.thumbnailUrl)
    : attachmentSrc(attachment.fileUrl);

/**
 * LA PIÈCE D'UN MESSAGE, TELLE QUE L'ÉCRAN DE PARTAGE LA REÇOIT (#8884, #9914)
 * — elle voyage par ses IDENTIFIANTS, jamais par son fichier : la passerelle
 * ne recopie QUE cette pièce (`forwardedAttachmentIds`), mêmes blobs, aucun
 * ré-upload. `exit` est ce que la loi du partage lit : le message, et cette
 * pièce. Une citation dont la nature n'est pas déclarée est jugée fermée
 * (`quotedExitOf`) : la charge le dit à la loi par le bit d'une flamme après
 * lecture, le verdict le plus fermé.
 */
export function attachmentSendRequest(params: {
  readonly attachment: Attachment;
  readonly message: Pick<Message, 'id' | 'conversationId'> & Partial<ExitMessage>;
  readonly now: number;
  readonly quoted?: boolean;
  /** La conversation source est chiffrée (D7). */
  readonly sourceEncrypted?: boolean;
}): SendSheetRequest {
  const { attachment, message, now } = params;
  /* Une source supprimée ou échue n'a plus rien à copier. */
  const gone = forwardRefusalOf({ isViewOnce: false, isBlurred: false, ...message }, now) === 'unavailable';
  const undeclared = params.quoted === true && typeof message.effectFlags !== 'number';
  const sealed = MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ;
  const effectFlags = undeclared ? sealed : message.effectFlags;
  return {
    intent: 'forward',
    payload: {
      kind: 'attachment',
      conversationId: message.conversationId,
      messageId: message.id,
      attachmentId: attachment.id,
      mime: attachment.mimeType,
      previewUrl: previewUrlOf(attachment),
      exit: {
        id: message.id,
        isViewOnce: message.isViewOnce === true,
        isBlurred: message.isBlurred === true,
        ...(effectFlags === undefined ? {} : { effectFlags }),
        ...(message.ephemeralDuration === undefined ? {} : { ephemeralDuration: message.ephemeralDuration }),
        ...(message.expiresAt === undefined ? {} : { expiresAt: message.expiresAt }),
        encrypted: params.sourceEncrypted === true || message.isEncrypted === true || attachment.isEncrypted,
        pieces: [sharePieceOf(attachment)],
      },
      ...(gone ? { unsendable: true } : {}),
    },
  };
}

/**
 * UNE PAGE QUI NE PORTE QUE « PARTAGER » (#8884) — l'hôte qui ne connaît pas de
 * message (scène d'une publication, pièce citée hors du fil) remet sa propre
 * demande. Aucun message ⇒ ni Réagir, ni Répondre : la passerelle n'en connaît
 * pas l'identifiant, et les identifiants vides ne sont lus par aucune des
 * deux actions (`offers` les retire).
 */
export function sharePage(attachment: Attachment, share: SendSheetRequest, keepsLink?: PublicationLink): MediaViewerPage {
  return { attachment, messageId: '', conversationId: '', offers: { ...NO_MEDIA_OFFERS, share: true }, share, ...(keepsLink === undefined ? {} : { keepsLink }) };
}

/**
 * UN MÉDIA NU — l'image d'un commentaire, le média d'une publication : aucun
 * message ne le porte, la feuille le traite comme un fichier (téléchargé une
 * fois, envoyé ou publié). `null` quand il ne peut pas sortir : la loi de
 * sortie lue sur la pièce seule (`loosePieceLeaves` — vue unique, bit
 * éphémère, flou, chiffré), sans fichier, ou encore un aperçu `blob:` de
 * l'appareil.
 */
export function standaloneSharePage(attachment: Attachment): MediaViewerPage | null {
  if (!loosePieceLeaves(attachment) || attachment.fileUrl === '' || attachment.fileUrl.startsWith('blob:')) return null;
  const video = isVideo(attachment);
  return sharePage(attachment, {
    intent: 'share',
    payload: {
      kind: 'media',
      url: attachmentSrc(attachment.fileUrl),
      mime: attachment.mimeType,
      name: attachment.originalName !== '' ? attachment.originalName : attachment.fileName,
      preview: { kind: video ? 'video' : 'image', thumbUrl: previewUrlOf(attachment) },
    },
  });
}
