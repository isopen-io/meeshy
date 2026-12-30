/**
 * LA LOI DE LA BANDE ÉPINGLÉE (#6103, retournée par #24573) — quand le rail
 * compact se révèle sous la rangée d'en-tête, quand il se retire, et combien
 * de place il prend dans le chrome collant.
 *
 * **CE QUE LA BANDE N'EST PLUS** (directive porteur du 2026-12-18) : « la barre
 * header où on lit Chats et Feeds avec les boutons à droite doit toujours
 * rester visible. C'est la barre des stories qui doit se réduire. » Jusque-là
 * la bande prenait la place du TITRE (D-36) ; elle a désormais sa rangée, sous
 * celle du titre et collée avec elle (`components/pinned-rail-band.tsx`,
 * D-260). Les deux seuils, eux, n'ont pas bougé.
 *
 * `PINNED_RAIL_REVEAL_RATIO = 0` : la bande ne se révèle que lorsque le
 * grand rail est ENTIÈREMENT sorti du scrollport — miroir du commentaire iOS
 * sur `pinnedBandRevealEnd` : le grand plateau, posé sous l'en-tête étendu de
 * 64 pt, est entièrement caché derrière la barre repliée après ~148 pt de
 * course (`CollapsibleHeader.swift`). Un seuil non nul révélerait la bande
 * alors qu'un fragment du grand rail est encore visible — les DEUX rails à
 * l'écran à la fois, jamais ce qu'iOS montre.
 *
 * `PINNED_RAIL_RELEASE_RATIO = 0,25` : un choix WEB, faute de rampe de
 * défilement à faire correspondre. Il vaut environ un quart du grand rail
 * (≈ 30 px sur les ≈ 118 px du rail + son padding vertical, l'ordre de
 * grandeur de la course de relâchement qu'iOS étale sur ses 70 derniers
 * points de la rampe `pinnedBandRevealStart → pinnedBandRevealEnd`)
 * — assez pour ne jamais clignoter à un pixel de défilement près (la raison
 * qui avait déjà fait doubler le seuil de l'ancienne compaction sur place,
 * 48 px pour compacter contre 24 pour rouvrir, #5946), jamais nul (ce qui
 * rouvrirait exactement au même point que la fermeture). Ces ≈ 30 px restent
 * sous la bande (48) : elle se retire AVANT que le grand rail n'en dépasse,
 * donc jamais deux rails lisibles à la fois.
 *
 * La loi qui consomme ces deux seuils (`resolveOutOfView`) reste générique,
 * voir `view/out-of-view.ts`.
 */
export const PINNED_RAIL_REVEAL_RATIO = 0;
export const PINNED_RAIL_RELEASE_RATIO = 0.25;

/**
 * **UNE BANDE SANS ANNEAU NE SE RÉVÈLE PAS** (#24573). La bande compacte ne
 * porte pas ma cellule (#6150, `components/story-rail.tsx`) : quand personne
 * n'a publié, elle n'a rien à peindre, alors que le grand rail existe encore
 * (ma cellule) et finit par sortir du scrollport. Mesuré avant cette loi : une
 * rangée opaque VIDE de 48 px sous l'en-tête, et les en-têtes de section comme
 * les disques flottants repoussés d'autant.
 *
 * `ringCount` est le nombre d'anneaux que la bande peindrait. Les écrans ne
 * l'appellent pas : ils passent par `usePinnedRail`
 * (`lib/view/use-pinned-rail.ts`), qui tient ensemble l'observation, cette loi
 * et la publication du retrait.
 */
export const pinnedBandReveals = ({
  railOutOfView,
  ringCount,
}: {
  readonly railOutOfView: boolean;
  readonly ringCount: number;
}): boolean => railOutOfView && ringCount > 0;

/**
 * **LA HAUTEUR DE LA BANDE** — `CollapsibleHeaderMetrics.pinnedBandHeight` :
 * un avatar de 36, son anneau de 42, une cible tactile de 44, et l'air qui
 * reste. La bande ne pousse rien : elle se pose PAR-DESSUS le haut du
 * scrollport, et ce qui s'y colle descend d'autant (ci-dessous).
 */
export const PINNED_BAND_HEIGHT = 48;

/**
 * **UN CADRE GRANDIT LA BANDE** (#20532, iso `PinnedStoryTrailBand`) — ses badges se posent hors de lui : 48 les
 * couperait. Plus haute seulement quand un anneau décoré s'y montre ; ce qui se colle dessous descend d'autant. Le
 * nombre est écrit, cette loi n'important rien : le témoin le tient égal à `framedSpill` autour de l'avatar de la bande.
 */
const DECORATED_BAND_HEIGHT = 62;
export const pinnedBandHeight = (decorated: boolean): number => (decorated ? DECORATED_BAND_HEIGHT : PINNED_BAND_HEIGHT);

/**
 * **CE QUI SE COLLE SOUS L'EN-TÊTE COMPTE LA BANDE PAR UNE VARIABLE, JAMAIS
 * PAR UN 48 RECOPIÉ.** L'écran la PUBLIE à la racine du document
 * (`usePinnedRail`, qui appelle `usePinnedBandInset`) ; les en-têtes
 * de section collants (`top`), le scrollport (`scroll-padding-top`), la
 * bannière flottante du fil (`translate`) et le couloir des disques flottants
 * (`--float-top`) la LISENT par `PINNED_BAND_INSET`. Elle vaut zéro tant que la bande n'est pas révélée :
 * le chrome collant grandit AVEC elle, et seulement avec elle.
 *
 * La lecture porte son repli (`0px`) : un `calc` dont la variable manque sans
 * repli est invalide et fait tomber la propriété entière en silence — un
 * sticker monté hors d'un écran qui pose la variable reste collé au bord.
 */
export const PINNED_BAND_INSET_VAR = '--pinned-band-inset';
export const PINNED_BAND_INSET = `var(${PINNED_BAND_INSET_VAR}, 0px)`;

export const pinnedBandInset = (pinned: boolean, decorated = false): Readonly<Record<string, string>> => ({
  [PINNED_BAND_INSET_VAR]: `${pinned ? pinnedBandHeight(decorated) : 0}px`,
});

