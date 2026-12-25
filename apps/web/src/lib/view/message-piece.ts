import type { MessageActionVerdicts } from '@meeshy/shared/utils/message-action-policy';

import type { Attachment, Message } from '@/lib/api/types';
import type { MessagePiecesCatalogKey } from '@/lib/i18n-message-pieces-catalog';

import { contentExitOf, exitOffers, pieceIsOpen, type ExitMessage } from './content-exit';
import { partitionAttachments } from './media-grid-layout';
import { mediaPageOffers, type MediaPageOffers, type ProtectableMessage } from './viewer-page-offers';

/**
 * CHAQUE PIÈCE D'UN MESSAGE SE VISE SEULE (#9907, #9908, directive porteur du
 * 2026-10-10) — l'appui long, le clic droit ou la touche Menu sur une tuile
 * d'un message à plusieurs pièces ouvre CETTE pièce, avec un défilement vers
 * les autres, et le menu agit sur la pièce visée. iOS est la référence de
 * comportement (`MessageOverlayMenu`, même milestone).
 *
 * Ce module est la LOI : quelles pièces le défilement parcourt, quelle tuile
 * l'appui a touchée, quelles actions une pièce offre. Il ne rend rien.
 */

/** L'attribut que chaque case de la grille porte (`media-grid.tsx`) : l'identifiant de SA pièce. */
export const PIECE_ATTRIBUTE = 'data-piece';

/**
 * LES PIÈCES QUE L'APERÇU PARCOURT — les pièces VISUELLES (photo, vidéo), dans
 * l'ordre de la grille, et seulement quand il y en a au moins deux : une pièce
 * seule EST le message, son aperçu reste celui du message.
 */
export function menuPiecesOf(message: Pick<Message, 'attachments'>): readonly Attachment[] {
  const { visual } = partitionAttachments(message.attachments ?? []);
  return visual.length >= 2 ? visual : [];
}

/**
 * LA TUILE QUE L'APPUI A TOUCHÉE — la case `[data-piece]` la plus proche de
 * l'origine du geste, à condition qu'elle vive dans la rangée pressée. Hors
 * tuile (texte, citation, pied), rien : le menu vise le message entier.
 */
export function pieceIdAt(origin: EventTarget | null | undefined, row: Element): string | undefined {
  if (origin === null || origin === undefined || !(origin instanceof Element)) return undefined;
  const cell = origin.closest(`[${PIECE_ATTRIBUTE}]`);
  if (cell === null || !row.contains(cell)) return undefined;
  const id = cell.getAttribute(PIECE_ATTRIBUTE);
  return id === null || id === '' ? undefined : id;
}

/**
 * L'APERÇU PAR PIÈCE N'EXISTE QUE POUR UN CONTENU QUI A LE DROIT D'ÊTRE MONTRÉ
 * ET DE SORTIR (fail-closed, revue de sécurité du lot #9907) — il pose le
 * FICHIER de la pièce au premier plan et offre de l'enregistrer et de le
 * transférer. Un message flouté, à vue unique, éphémère, chiffré, supprimé ou
 * échu ne l'ouvre donc jamais, et un message dont UNE pièce est protégée non
 * plus : l'appui long y retombe sur le menu du message.
 *
 * La protection se lit aux DEUX niveaux qui la déclarent, par les lois qui
 * existent déjà : celle du MESSAGE (`contentExitOf`, qui porte `protectionOf`
 * et le masque du message) et celle de chaque PIÈCE (`pieceIsOpen`). Lire les
 * seuls drapeaux des pièces ne suffisait pas : une charge peut arriver sans
 * eux (cache ancien, envoi optimiste — la raison d'être de `veiledAttachment`).
 */
export function piecesMayOpen(message: ExitMessage, now: number): boolean {
  if (!exitOffers(contentExitOf(message, now), 'save')) return false;
  return (message.attachments ?? []).every((piece) => piece === null || piece === undefined || pieceIsOpen(piece));
}

/** La pièce visée, si elle est encore l'une des pièces que l'aperçu parcourt — jamais dans un contenu protégé (`piecesMayOpen`). */
export function targetedPieceOf(
  message: ExitMessage & Pick<Message, 'attachments'>,
  pieceId: string | undefined,
  now: number,
): { readonly pieces: readonly Attachment[]; readonly index: number } | null {
  if (pieceId === undefined || !piecesMayOpen(message, now)) return null;
  const pieces = menuPiecesOf(message);
  const index = pieces.findIndex((piece) => piece.id === pieceId);
  return index === -1 ? null : { pieces, index };
}

/**
 * « ENREGISTRER » AU MENU DU MESSAGE (#10599) — la pièce qu'il enregistre, ou
 * `null`. Miroir de `MessageActionResolver.primaryActions` (iOS,
 * `saveableAttachmentCount == 1`) : EXACTEMENT une pièce — un lot s'enregistre
 * pièce par pièce, depuis le menu de la tuile (`pieceSave`) ou la visionneuse.
 * La loi est celle de la visionneuse (`mediaPageOffers`), jamais une seconde :
 * ni vue unique, ni flou (même révélé — la pièce ORIGINALE fait foi), ni
 * chiffré, ni contenu qui disparaît, ni envoi encore local, ni pièce sans
 * fichier ; la protection se lit sur le message ET sur la pièce.
 */
const SAVE_ONLY: MediaPageOffers = { save: true, react: false, reply: false, compose: false, share: false };

export function soleSaveablePieceOf(message: ProtectableMessage & Pick<Message, 'attachments'>, now: number): Attachment | null {
  const pieces = (message.attachments ?? []).filter((piece): piece is Attachment => piece !== null && piece !== undefined);
  const sole = pieces.length === 1 ? pieces[0] : undefined;
  if (sole === undefined) return null;
  return mediaPageOffers({ attachment: sole, message, capabilities: SAVE_ONLY, now }).save ? sole : null;
}

export type PieceActionId = 'pieceReply' | 'pieceSave' | 'pieceKeep' | 'pieceForward' | 'pieceDelete' | 'wholeMessage';

export type PieceMenuGlyph = 'arrowUUpLeft' | 'downloadSimple' | 'lockSimple' | 'arrowBendUpRight' | 'trash' | 'chatText';

const PIECE_LABEL_KEYS = {
  pieceReply: 'message.piece.reply',
  pieceSave: 'message.piece.save',
  pieceKeep: 'message.menu.keep',
  pieceForward: 'message.piece.forward',
  pieceDelete: 'message.piece.delete',
  wholeMessage: 'message.piece.whole',
} as const satisfies Readonly<Record<PieceActionId, MessagePiecesCatalogKey>>;

export type PieceMenuItem = {
  readonly id: PieceActionId;
  readonly labelKey: (typeof PIECE_LABEL_KEYS)[PieceActionId];
  readonly glyph: PieceMenuGlyph;
};

const item = (id: PieceActionId, glyph: PieceMenuGlyph): PieceMenuItem => ({ id, labelKey: PIECE_LABEL_KEYS[id], glyph });

/**
 * LE MENU D'UNE PIÈCE (#9908) — répondre à elle, l'enregistrer, la
 * transférer, la supprimer, puis « Tout le message », qui rend le menu du
 * message entier. Réagir passe par le rail, au-dessus.
 *
 * Les offres sont celles de la visionneuse (`mediaPageOffers`) : une pièce
 * protégée n'offre ni enregistrement ni transfert, et le bouton n'existe pas
 * plutôt que de refuser après le geste (loi 4). La suppression n'est offerte
 * qu'à l'auteur (`pieceDeletable`, sur le verdict de la loi partagée), seule
 * personne que la passerelle autorise hors administration.
 */
export function pieceMenuItems(input: { readonly offers: MediaPageOffers; readonly deletable: boolean; /** Le Kernel est servi à ce lecteur (#22603) : ce qui s'enregistre s'y garde. */ readonly keeps?: boolean }): readonly PieceMenuItem[] {
  const { offers, deletable, keeps = false } = input;
  return [
    ...(offers.reply ? [item('pieceReply', 'arrowUUpLeft')] : []),
    ...(offers.save ? [item('pieceSave', 'downloadSimple')] : []),
    ...(offers.save && keeps ? [item('pieceKeep', 'lockSimple')] : []),
    ...(offers.share ? [item('pieceForward', 'arrowBendUpRight')] : []),
    ...(deletable ? [item('pieceDelete', 'trash')] : []),
    item('wholeMessage', 'chatText'),
  ];
}

/**
 * QUI PEUT SUPPRIMER UNE PIÈCE APRÈS L'ENVOI (#9906, #11210) — l'auteur, tel
 * que la loi partagée le juge (`verdicts.deleteForEveryone` de
 * `messageActionsFor` : un inscrit, un message vivant que la passerelle
 * connaît), ET celui qui a déposé la pièce : la passerelle juge sur
 * `uploadedBy` (ou un rôle d'administration de plateforme, que le client
 * n'offre pas — en deçà, fail-closed). Ni un modérateur de la conversation ni
 * un retrait : la route d'une pièce ne les admet pas.
 */
export function pieceDeletable(params: {
  readonly verdicts: Pick<MessageActionVerdicts, 'deleteForEveryone'>;
  readonly piece: Pick<Attachment, 'uploadedBy'>;
  readonly viewerId: string;
}): boolean {
  const { verdicts, piece, viewerId } = params;
  return verdicts.deleteForEveryone && viewerId !== '' && piece.uploadedBy === viewerId;
}

/** Le message SANS la pièce — la mise à jour optimiste de la suppression. */
export function withoutPiece(message: Message, attachmentId: string): Message {
  const attachments = message.attachments ?? [];
  if (!attachments.some((piece) => piece.id === attachmentId)) return message;
  return { ...message, attachments: attachments.filter((piece) => piece.id !== attachmentId) };
}

/** Le message AVEC la pièce, remise à son rang — le retour arrière d'une suppression refusée. */
export function withPieceRestored(message: Message, piece: Attachment, index: number): Message {
  const attachments = message.attachments ?? [];
  if (attachments.some((existing) => existing.id === piece.id)) return message;
  const at = Math.max(0, Math.min(index, attachments.length));
  return { ...message, attachments: [...attachments.slice(0, at), piece, ...attachments.slice(at)] };
}

/** La largeur la plus grande de l'aperçu d'une pièce, et la part de l'écran qu'il peut prendre en hauteur. */
export const PIECE_PREVIEW_MAX_WIDTH = 420;
export const PIECE_PREVIEW_MAX_HEIGHT_RATIO = 0.55;
const PIECE_PREVIEW_MIN_HEIGHT = 160;

/**
 * LA BOÎTE DE L'APERÇU D'UNE PIÈCE (#9907) — une seule boîte pour tout le
 * défilement, taillée sur la pièce la plus HAUTE du lot à la largeur offerte,
 * plafonnée à une part de l'écran : chaque pièce s'y pose à son rapport
 * d'aspect (`contain`), et la boîte ne change pas de taille pendant le
 * glissé — la liste d'actions dessous ne bouge pas d'un pixel. Une pièce sans
 * dimensions compte comme un carré.
 */
export function piecePreviewBox(params: {
  readonly pieces: readonly Pick<Attachment, 'width' | 'height'>[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly sidePadding: number;
}): { readonly width: number; readonly height: number } {
  const { pieces, viewport, sidePadding } = params;
  const width = Math.max(0, Math.min(PIECE_PREVIEW_MAX_WIDTH, viewport.width - 2 * sidePadding));
  const tallest = pieces.reduce((max, piece) => {
    const ratio = piece.width !== undefined && piece.height !== undefined && piece.width > 0 && piece.height > 0 ? piece.width / piece.height : 1;
    return Math.max(max, width / ratio);
  }, 0);
  const height = Math.min(viewport.height * PIECE_PREVIEW_MAX_HEIGHT_RATIO, Math.max(PIECE_PREVIEW_MIN_HEIGHT, tallest));
  return { width, height: Math.round(height) };
}
