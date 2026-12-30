import type { GameAttention } from '@meeshy/shared/utils/game/attention';
import type { GlyphName } from '@/components/glyphs';
import type { FloatingGlyphName } from '@/components/glyphs-floating';
import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { ROUTES } from '@/routes/route-table';

/**
 * **LA TABLE DES DESTINATIONS FLOTTANTES** (#6104, #6214) — miroir de
 * `apps/ios/Meeshy/Features/Main/Views/RootMenuLadderEntry.swift`.
 *
 * iOS porte ces entrées dans un `enum` dont `allCases` donne l'ordre, et dont
 * `RootMenuLadderEntryTests.swift:15-19` verrouille cet ordre. Ici c'est un
 * tableau gelé, gardé par le même témoin : **l'ordre est un fait de produit**,
 * pas une conséquence de l'écriture.
 *
 * **Pourquoi une table plutôt que du JSX dans le composant.** Deux
 * consommateurs en ont besoin et ils ne se chargent pas ensemble : l'échelle
 * (le chunk des menus) et le témoin qui prouve qu'aucune destination ne ment.
 * Écrite dans le composant, la liste aurait été recopiée ailleurs — et ce
 * dépôt sait où cela mène : trois pastilles de non-lus, trois ronds de
 * chrome, trois dessins pour un rôle.
 *
 * **Le Flux et le profil ne sont PAS des barreaux**, et les distinguer est la
 * moitié du relevé d'iOS. Le Flux est le bouton de GAUCHE en entier ; le profil
 * s'ouvre au second tap sur l'avatar du bouton de droite
 * (`RootView.swift:1570-1579`). Une table qui les rangerait avec les six
 * inventerait deux portes que le produit n'a pas.
 */

/**
 * D'où vient le tracé. Les deux jeux ne se chargent pas de la même façon : le
 * SOCLE est toujours là, le jeu FLOTTANT voyage avec le chunk des menus. Un
 * simple `name: string` aurait laissé passer une faute de frappe jusqu'au
 * rendu ; l'union discriminée la fait rougir à la compilation.
 */
export type MenuGlyph =
  | { readonly set: 'socle'; readonly name: GlyphName }
  | { readonly set: 'flottant'; readonly name: FloatingGlyphName }
  /** Les trois traits de Meeshy (`BrandMark`) — le glyphe du disque de gauche posé sur le Flux (#6456). */
  | { readonly set: 'marque' };

export type FloatingDestination = {
  /** L'identité de l'entrée — miroir du `case` iOS. */
  readonly key: string;
  /** La clé de `ROUTES`. Elle peut diverger de `key` : iOS ouvre les appels sur l'onglet d'un hub partagé. */
  readonly route: keyof typeof ROUTES;
  /**
   * Le NOM, par sa clé de catalogue d'interface (#6206) — jamais un texte : la
   * table est une donnée pure, chaque consommateur le traduit au rendu. Le
   * type n'admet que la famille `root.menu.*`, celle d'iOS — et `admin.title`,
   * le nom que l'écran d'administration et la rangée des Réglages portent déjà
   * (#6458) : une clé `root.menu.admin` aurait été une seconde écriture du
   * même mot, libre de diverger dans l'une des sept langues.
   */
  readonly labelKey: Extract<InterfaceCatalogKey, `root.menu.${string}` | 'admin.title'>;
  /** La teinte du barreau, reprise d'iOS à l'hexadécimal près — ou un jeton de sa palette dérivée. */
  readonly tint: string;
  readonly glyph: MenuGlyph;
  /**
   * Le compteur VIVANT que le barreau porte en pastille — miroir de
   * `RootMenuLadderEntry.badge` (`RootMenuLadderEntry.swift:78-84`), et comme
   * `unreadNotifications` sur « Notifications » (#6219). Le compte des demandes
   * d'amitié reçues a quitté l'échelle avec le barreau « Découvrir » (#21315) :
   * il est porté par la porte « Amis » des en-têtes (`friends-door.tsx`). La
   * table reste pure : c'est l'échelle qui résout la valeur au rendu.
   */
  readonly badge?: 'unreadNotifications';
  /**
   * Le SIGNAL sans chiffre que le barreau porte en point — miroir de `RootMenuLadderEntry.signalsGameAttention`
   * (iOS) et `RootMenuLadderEntry.signalsGameAttention` (Android) : seul « Ma Légende » le porte, quand l'Offrande
   * est prête ou la Flamme en danger (#18165). La table reste pure : l'échelle lit le signal au rendu.
   */
  readonly signal?: 'gameAttention';
};

/**
 * Chaque destination est une constante NOMMÉE, jamais une case de tableau —
 * un accès par index aurait fallu écrire `MENU_LADDER[3]!` : un couplage à
 * l'ordre, que le témoin d'ordre a justement pour rôle de pouvoir changer, et
 * un `!` que `noUncheckedIndexedAccess` réclame sans rien garantir.
 */
export const LINKS_DESTINATION: FloatingDestination = {
  key: 'links',
  route: 'links',
  labelKey: 'root.menu.links',
  // harmony-exempt: miroir de RootView.swift (catégorie du menu flottant), à remonter dans le SDK (#8879)
  tint: '#F8B500',
  glyph: { set: 'socle', name: 'linkSimple' },
};

export const NOTIFICATIONS_DESTINATION: FloatingDestination = {
  key: 'notifications',
  route: 'notifications',
  labelKey: 'root.menu.notifications',
  // harmony-exempt: miroir de RootView.swift (catégorie du menu flottant), à remonter dans le SDK (#8879)
  tint: '#FF6B6B',
  glyph: { set: 'socle', name: 'bell' },
  badge: 'unreadNotifications',
};

export const CALLS_DESTINATION: FloatingDestination = {
  key: 'calls',
  route: 'calls',
  labelKey: 'root.menu.calls',
  tint: 'var(--color-ios-brand)',
  glyph: { set: 'socle', name: 'phone' },
};

export const COMMUNITIES_DESTINATION: FloatingDestination = {
  key: 'communities',
  route: 'communities',
  labelKey: 'root.menu.communities',
  // harmony-exempt: miroir de RootView.swift (catégorie du menu flottant), à remonter dans le SDK (#8879)
  tint: '#2ECC71',
  glyph: { set: 'flottant', name: 'usersThree' },
};

export const SETTINGS_DESTINATION: FloatingDestination = {
  key: 'settings',
  route: 'settings',
  labelKey: 'root.menu.settings',
  // harmony-exempt: miroir de RootView.swift (catégorie du menu flottant), à remonter dans le SDK (#8879)
  tint: '#64748B',
  glyph: { set: 'flottant', name: 'gear' },
};

/**
 * **LE JEU** (#17769) — en tête de l'échelle, au plus près du bouton : le jeu
 * s'ouvre en deux touchers depuis tout écran racine. Nommé « Ma Légende », l'objectif
 * visé et pas l'outil (décision porteur du 2026-11-12), sous le trophée de la rangée des Réglages ; teinte orange de la Flamme,
 * distincte de l'ambre de « Mes liens » au coin de l'œil. Retiré quand le
 * joueur a masqué le jeu (`menuLadderFor`).
 */
export const GAME_DESTINATION: FloatingDestination = {
  key: 'game',
  route: 'progression',
  labelKey: 'root.menu.game',
  // harmony-exempt: miroir de RootMenuLadderEntry.swift (.game), à remonter dans le SDK (#8879)
  tint: '#F97316',
  glyph: { set: 'socle', name: 'trophy' },
  signal: 'gameAttention',
};

/**
 * Les SIX barreaux, dans l'ordre d'iOS. « Découvrir » en est sorti (#21315) :
 * la vue Amis s'ouvre depuis la porte « Amis » des en-têtes, et son adresse
 * `/discover` reste servie.
 */
export const MENU_LADDER: readonly FloatingDestination[] = [
  GAME_DESTINATION,
  LINKS_DESTINATION,
  NOTIFICATIONS_DESTINATION,
  CALLS_DESTINATION,
  COMMUNITIES_DESTINATION,
  SETTINGS_DESTINATION,
];

/**
 * **L'ESPACE D'ADMINISTRATION** (#6458) — une EXTENSION WEB assumée : iOS n'a
 * pas d'administration, et `RootMenuLadderEntry.swift` n'a donc pas ce `case`.
 *
 * - **Le nom** est `admin.title`, celui de l'écran et de la rangée des
 *   Réglages ; **le glyphe** est `key`, celui de la même rangée — « même mot,
 *   même icône » (dimension 6), et zéro octet de plus : `key` vit au socle.
 * - **La teinte** est un jeton de la palette dérivée d'iOS, l'indigo profond de
 *   la marque : la famille de la rangée des Réglages (`--color-ios-brand`),
 *   assez sombre pour ne pas se confondre avec « Appels » (indigo 500) au coin
 *   de l'œil.
 * - **La place** est la DERNIÈRE, et c'est une décision écrite dans
 *   `decisions.md` : les six barreaux d'iOS gardent leur rang, donc leur place
 *   sous le doigt, et la destination la plus rare est la plus lointaine.
 */
export const ADMIN_DESTINATION: FloatingDestination = {
  key: 'admin',
  route: 'admin',
  labelKey: 'admin.title',
  tint: 'var(--ios-indigo-800)',
  glyph: { set: 'socle', name: 'key' },
};

/**
 * **L'échelle que CE lecteur voit.** Sans le droit, `MENU_LADDER` lui-même —
 * la même référence, les six d'iOS ; avec le droit servi, les six puis
 * l'administration. Le barreau n'est jamais monté puis masqué : un lien caché
 * resterait dans le parcours de tabulation.
 */
export function menuLadderFor({
  canAccessAdmin,
  calls = true,
  gameHidden = false,
}: {
  readonly canAccessAdmin: boolean;
  /** Faux dans la coque Android tant que ses appels sont coupés (`calls-availability.ts`). */
  readonly calls?: boolean;
  /** « Jeu masqué » (`useGamePrefs().hidden`) : le barreau du jeu n'est pas monté. */
  readonly gameHidden?: boolean;
}): readonly FloatingDestination[] {
  const ladder =
    calls && !gameHidden
      ? MENU_LADDER
      : MENU_LADDER.filter((entry) => (calls || entry !== CALLS_DESTINATION) && (!gameHidden || entry !== GAME_DESTINATION));
  return canAccessAdmin ? [...ladder, ADMIN_DESTINATION] : ladder;
}

/** Le bouton de GAUCHE, hors du Flux. */
export const FEED_DESTINATION: FloatingDestination = {
  key: 'feed',
  route: 'feed',
  labelKey: 'root.menu.feed',
  tint: 'var(--ios-error)',
  glyph: { set: 'flottant', name: 'stack' },
};

/**
 * **Le bouton de GAUCHE, sur le Flux** (#6456) — il ramène aux conversations.
 * Le glyphe est la marque : iOS peint `AnimatedLogoView` dans ce disque quand
 * `showFeed` est vrai (`RootView.swift:1620-1625`) ; le nom reprend les
 * valeurs de `tab.conversations` d'iOS dans les sept langues.
 */
export const CONVERSATIONS_DESTINATION: FloatingDestination = {
  key: 'conversations',
  route: 'list',
  labelKey: 'root.menu.conversations',
  tint: 'var(--ios-error)',
  glyph: { set: 'marque' },
};

/**
 * **OÙ LE TAP DU DISQUE DE GAUCHE MÈNE** — `showFeed.toggle()`
 * (`RootView.swift:1557-1565`). Sur le Flux, aux conversations ; partout
 * ailleurs où les disques paraissent, au Flux. Le nom et le glyphe se lisent
 * sur la destination rendue : ils disent où l'on va, jamais où l'on est.
 */
export function feedDiscDestination(routeKey: string): FloatingDestination {
  return routeKey === FEED_DESTINATION.route ? CONVERSATIONS_DESTINATION : FEED_DESTINATION;
}

/** Ce que le second tap sur l'avatar ouvre. */
export const PROFILE_DESTINATION: FloatingDestination = {
  key: 'profile',
  route: 'profile',
  labelKey: 'root.menu.profile',
  tint: 'var(--ios-indigo-600)',
  glyph: { set: 'socle', name: 'user' },
};

/**
 * Les DIX. C'est cette fonction que le témoin de la loi 4 interroge — et elle
 * existe précisément parce qu'une énumération centrée sur l'échelle oublie les
 * destinations qui n'en font pas partie : les deux faces du disque de gauche,
 * le profil, et celle qui n'y paraît que pour qui administre.
 */
export function allFloatingDestinations(): readonly FloatingDestination[] {
  return [FEED_DESTINATION, CONVERSATIONS_DESTINATION, ...MENU_LADDER, ADMIN_DESTINATION, PROFILE_DESTINATION];
}

/**
 * **LE NOM DU BARREAU QUI SIGNALE** (#18165) — « Ma Légende, Offrande prête », « Ma Légende, Flamme en danger », ou les
 * deux. Une phrase entière par cas, jamais une concaténation : l'arabe et l'allemand ne joignent pas comme le français.
 * `null` : rien à signaler, le barreau garde son nom.
 */
export function gameRungLabelKey(attention: GameAttention): GameRungLabelKey | null {
  if (attention.chestReady && attention.flameAtRisk) return 'a11y.floating.rung.game.both';
  if (attention.chestReady) return 'a11y.floating.rung.game.chest-ready';
  if (attention.flameAtRisk) return 'a11y.floating.rung.game.flame-at-risk';
  return null;
}

export type GameRungLabelKey =
  | 'a11y.floating.rung.game.both'
  | 'a11y.floating.rung.game.chest-ready'
  | 'a11y.floating.rung.game.flame-at-risk';

/**
 * **LA CASCADE DE L'ÉCHELLE** (#18460) — `menuAnimation` d'iOS
 * (`RootView.swift:1756-1767`) : 0,32 s par barreau, 0,04 s de retard par rang.
 * Posées en variables CSS sur l'échelle (`floating-menus.css`), elles règlent
 * l'entrée et la sortie, qui la rejoue à l'envers, cascade inversée.
 */
export const FLOATING_RUNG_EXIT_MS = 160;

export const FLOATING_RUNG_STAGGER_MS = 40;

/** Le temps que l'échelle reste montée après sa fermeture : le dernier barreau, retard compris. */
export function floatingLadderExitMs(rungs: number): number {
  return rungs <= 0 ? 0 : FLOATING_RUNG_EXIT_MS + (rungs - 1) * FLOATING_RUNG_STAGGER_MS;
}

/**
 * **L'ÉCHELLE SUIT LE DISQUE EN ACCORDÉON** (#18202, jumelle de `FloatingMenuLadderFollow` d'iOS, #18201) :
 * pendant le glisser, chaque barreau rejoint le disque en `durée + rang × pas`, et grossit un peu moins que
 * le précédent. Le retard est une DURÉE et non un `transition-delay` : une transition relancée à chaque image
 * repart avec son délai, et un barreau retardé resterait figé tant que le doigt bouge. 90 ms puis 22 ms par rang
 * donnent en régime établi la traîne des ressorts d'iOS (0,24 s + 0,065 s par rang, amorti 0,62) : 24 à 56 px à 500 px/s.
 * Sous « Réduire les animations », le suivi reste, en bloc : ni retard, ni échelle.
 */
export const FLOATING_DRAG_SCALE = 1.15;
export const FLOATING_RUNG_DRAG_SCALE_STEP = 0.03;
export const FLOATING_RUNG_DRAG_DURATION_MS = 90;
export const FLOATING_RUNG_DRAG_STEP_MS = 22;

export function floatingRungDragScale(rung: number, decorated: boolean): number {
  return decorated ? Math.max(1, FLOATING_DRAG_SCALE - Math.max(0, rung) * FLOATING_RUNG_DRAG_SCALE_STEP) : 1;
}
