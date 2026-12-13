/**
 * Les blocs de `Message.metadata` que le CLIENT déclare — par des champs DÉDIÉS.
 *
 * Le client n'envoie JAMAIS de `metadata` brut : l'enveloppe porte des champs à
 * autorité serveur (`postReplyTo`, `trackingLinks`, résumés d'appel) qu'un
 * passthrough permettrait de forger. Ce qu'il a le droit d'y déposer voyage
 * dans un champ racine de la requête (`location`, `sticker`), passe par SON
 * parseur — qui rend une copie blanchie ou `null` — et c'est le serveur seul
 * qui range le résultat sous `metadata`.
 *
 * Site UNIQUE de cette composition : ajouter un bloc déclaré par le client se
 * fait ici, jamais en posant une clé de plus dans `saveMessage` — c'est ainsi
 * que chaque bloc passe par un parseur, sans exception qu'on oublie.
 *
 * Chiffrement : hors bout en bout, ces blocs se stockent EN CLAIR, au même
 * régime que `postReplyTo` / `trackingLinks`. En `e2ee`, le LIEU en clair est
 * retenu (#12526, `admitSharedPlace`) et `onWithheld` le signale à l'appelant,
 * qui en mesure l'usage. Le régime est un paramètre REQUIS : un appelant ne
 * peut pas l'oublier et écrire un lieu en clair à côté d'un chiffré.
 */
import { admitSharedPlace, type SharedPlace } from '../location/sharedPlace';
import { writableMessageSticker } from '../stickers/messageSticker';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { parseAttachmentReplyTo, type AttachmentReplyTo } from './attachmentReplySnapshot';

export type ClientDeclaredMetadataInput = {
  readonly location?: unknown;
  readonly sticker?: unknown;
  readonly attachmentReplyTo?: unknown;
};

export type ClientDeclaredMetadata = {
  readonly location?: SharedPlace;
  readonly sticker?: MessageSticker;
  readonly attachmentReplyTo?: AttachmentReplyTo;
};

export type ClientDeclaredRegime = {
  readonly endToEnd: boolean;
  readonly onWithheld?: (field: 'location') => void;
};

/** Ne pose une clé que pour un bloc VALIDE : un bloc refusé n'existe pas. */
export function clientDeclaredMetadata(input: ClientDeclaredMetadataInput, regime: ClientDeclaredRegime): ClientDeclaredMetadata {
  const { place: location, withheld } = admitSharedPlace(input.location, regime);
  if (withheld) regime.onWithheld?.('location');
  // #23142 — une référence de pack, de bibliothèque ou de fournisseur n'entre que PROUVÉE
  // (`stickerRefAdmission.ts`, marque d'identité) ; toute autre entrée suit la loi du client.
  const sticker = writableMessageSticker(input.sticker);
  // #6164 — la pièce NOMMÉE d'une réponse. Le transport ne dépose ici que ce
  // qu'`admitAttachmentReply` a déjà ADMIS : l'appartenance au message cité se
  // vérifie en base, ce que ce site (pur) ne peut pas faire. Le parseur reste
  // posé quand même — il est la frontière de la FORME, et c'est lui qui
  // garantit qu'aucun champ révocable (vignette, nom, taille, durée) ne se fige
  // sous `metadata`, quel que soit ce que l'appelant a bien voulu passer.
  const attachmentReplyTo = parseAttachmentReplyTo(input.attachmentReplyTo);
  return {
    ...(location ? { location } : {}),
    ...(sticker ? { sticker } : {}),
    ...(attachmentReplyTo ? { attachmentReplyTo } : {}),
  };
}
