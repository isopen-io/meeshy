/**
 * UN STICKER DU CATALOGUE EST UN STICKER, JAMAIS UNE IMAGE — À CONDITION QUE
 * LE SERVEUR LE PROUVE (#23026, décision porteur du 2026-12-08, #23022).
 *
 * Un sticker voyage sous deux formes (`types/message-sticker.ts`) : l'image
 * jointe, pièce ordinaire, et le descripteur `sticker`. Le descripteur est une
 * DÉCLARATION du client : seul, il ne prouve rien — n'importe quelle photo
 * jointe sous `{ templateId: 'pack.x.y' }` se dirait sticker. La preuve est
 * l'EMPREINTE SHA-256 des octets gardés de la pièce, confrontée à celle d'un
 * élément du catalogue que le serveur connaît, ET au descripteur : l'élément
 * dont l'empreinte est celle de la pièce doit être celui que le descripteur
 * nomme.
 *
 * Un sticker prouvé est gouverné par le droit d'ÉCRIRE (`canSendMessages`),
 * comme un emoji : c'est ce qui le laisse partir dans une demande de message
 * en attente, où l'expéditeur a ses droits médias fermés (contre-audit C1,
 * #14107). Tout le reste garde le droit de son type de média.
 *
 * Ce qui n'est PAS prouvable, et reste donc une image :
 * - un descripteur à TEXTES libres (`slots`) : l'image porte un texte que
 *   l'empreinte du catalogue ne connaît pas ;
 * - un sticker de bibliothèque personnelle (`stickerId` sans gabarit) : il est
 *   fait d'une image quelconque de l'utilisateur, ce n'est pas le catalogue. Un
 *   `stickerId` posé À CÔTÉ d'un gabarit prouvé ne change rien : le rendu reste
 *   la pièce jointe, et c'est elle qui est prouvée ;
 * - toute image RE-ENCODÉE ou DESSINÉE par le client (emoji, gabarit, Mee) :
 *   ses octets ne sont ceux d'aucun élément gardé ;
 * - une pièce recopiée par un transfert ou une diffusion, ou accompagnée
 *   d'autres pièces.
 *
 * La loi est pure : les empreintes et les éléments correspondants sont lus par
 * l'appelant (la passerelle), qui seul a les octets et le catalogue.
 */
import type { MessageSticker } from '../types/message-sticker';

export const CATALOG_STICKER_SEND_RIGHT = 'canSendMessages' as const;

export const CATALOG_STICKER_MIME_TYPES: readonly string[] = ['image/png', 'image/webp', 'image/gif'];

const SHA256_HEX = /^[0-9a-f]{64}$/;

export type CatalogStickerPiece = {
  readonly mimeType: string | null | undefined;
  /** SHA-256 hexadécimal des octets GARDÉS de la pièce ; `null` quand ils n'ont pas pu être lus. */
  readonly sha256: string | null;
};

export type CatalogStickerEvidence = {
  readonly sticker: Pick<MessageSticker, 'templateId' | 'slots'> | null;
  readonly pieces: readonly CatalogStickerPiece[];
  /** L'envoi recopie les pièces d'un autre message (transfert, diffusion). */
  readonly copiesFromSource: boolean;
  /** Pour chaque empreinte du catalogue retrouvée, les gabarits des éléments qui la portent. */
  readonly catalogTemplateIdsByDigest: ReadonlyMap<string, readonly string[]>;
};

/** Le gabarit que les clients envoient pour un élément de pack (`pack.<slug>.<clé>`). */
export const catalogPackItemTemplateId = (item: { readonly packSlug: string; readonly itemKey: string }): string =>
  `pack.${item.packSlug}.${item.itemKey}`;

export const normalizedSha256 = (digest: string | null | undefined): string | null => {
  const lowered = typeof digest === 'string' ? digest.trim().toLowerCase() : '';
  return SHA256_HEX.test(lowered) ? lowered : null;
};

export function isCatalogStickerProven(evidence: CatalogStickerEvidence): boolean {
  const { sticker, pieces, copiesFromSource, catalogTemplateIdsByDigest } = evidence;
  const templateId = sticker?.templateId;
  if (!templateId || sticker?.slots !== undefined || copiesFromSource || pieces.length !== 1) return false;
  const [piece] = pieces;
  if (!piece || !CATALOG_STICKER_MIME_TYPES.includes(piece.mimeType ?? '')) return false;
  const digest = normalizedSha256(piece.sha256);
  if (digest === null) return false;
  return (catalogTemplateIdsByDigest.get(digest) ?? []).includes(templateId);
}
