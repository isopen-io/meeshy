/**
 * Ce qu'est « un message qui contient un lien » pour le compteur de liens du
 * tableau de bord (#19574) — la définition UNIQUE, partagée par le pli
 * (recalcul et fenêtre planchéisée) et par les chemins incrémentaux : une
 * définition par chemin ferait sauter le compteur au premier recalcul.
 *
 * Deux formes comptent : une adresse `http(s)://…` (y compris dans un lien
 * markdown ou entre chevrons), et le lien court `m+<jeton>` que la passerelle
 * écrit à la place d'une URL qu'elle rend traçable — sans lui, un message dont
 * l'URL a été réécrite ne compterait plus comme un lien. Une adresse e-mail n'en
 * est pas une, et `am+abc` non plus (le `m` ne se colle à aucun mot).
 *
 * Un message de LOCALISATION n'en est jamais un, quel que soit son contenu : il
 * a son propre compteur, et c'est la confusion des deux que corrige ce lot.
 */

const RAW_URL = /(?<![@\w])https?:\/\/\S+/u;
const SHORT_LINK = /(?<![\p{L}\p{N}_+])m\+[A-Za-z0-9_-]{1,49}[A-Za-z0-9](?![A-Za-z0-9_])/u;

export function messageHasLink(content: string | null | undefined): boolean {
  if (!content) return false;
  return RAW_URL.test(content) || SHORT_LINK.test(content);
}

/** Le prédicat du compteur : un message de localisation ne compte jamais comme un lien. */
export function isLinkMessageStat(content: string | null | undefined, messageType?: string | null): boolean {
  return messageType !== 'location' && messageHasLink(content);
}
