import { contentWebUrl, type ContentKind } from '@meeshy/shared/utils/content-link';

/**
 * L'ADRESSE QU'ON PARTAGE D'UNE PUBLICATION (#6278, D-48 ; #22422) — la forme
 * CANONIQUE de `contentWebUrl` (`@meeshy/shared/utils/content-link`), une par
 * nature. L'ancienne `/feeds/post/<id>` reste lue partout (liens déjà
 * partagés, lien universel d'iOS) ; elle n'est plus émise.
 *
 * Pourquoi pas le lien SUIVI (`POST /posts/:id/share {generateLink:true}` →
 * `shortUrl`) qu'iOS demande d'abord : il faut l'ATTENDRE avant d'ouvrir la
 * feuille de partage, et le navigateur n'ouvre `navigator.share` que pendant
 * l'activation du geste — une requête réseau entre le tap et la feuille la
 * consomme (Safari rend `NotAllowedError`). Le lien part donc TOUT DE SUITE,
 * et le partage est COMPTÉ après coup (`recordPostShare`). L'attribution par
 * lien suivi reste à iOS ; l'écart est écrit dans D-48.
 */
const CANONICAL_ORIGIN = 'https://meeshy.me';

/** L'adresse canonique d'un PROFIL (D15) — la route `/u/<pseudo>` que les trois clients ouvrent. */
export function profileShareUrl(username: string): string {
  return `${CANONICAL_ORIGIN}/u/${encodeURIComponent(username)}`;
}

/**
 * L'adresse COURTE d'un profil, `meeshy.me/@pseudo` (#19340) — celle qu'on lit, copie et scanne sur un billet, comme
 * iOS (`ProfileCardQR.swift`). La même vitrine que `/u/<pseudo>` (#18878), qui reste celle des liens envoyés.
 */
export function profileShortUrl(username: string): string {
  return `${CANONICAL_ORIGIN}/@${encodeURIComponent(username)}`;
}

/**
 * L'adresse canonique d'un CONTENU, par nature (#22422) : `/post`, `/reel`,
 * `/story`, `/mood` — la table de `contentWebUrl`, celle que la passerelle et
 * les trois clients relisent. Une nature inconnue (`null`) garde `/post/<id>` :
 * la passerelle la lit alors sur le contenu.
 */
export function publicationShareUrl(postId: string, type: ContentKind | null): string {
  return contentWebUrl(CANONICAL_ORIGIN, type ?? 'POST', encodeURIComponent(postId));
}
