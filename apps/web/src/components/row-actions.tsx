import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';

import type { Conversation } from '@/lib/api/types';
import { navigate } from '@/lib/router';
import { impact } from '@/lib/view/haptics';
import { isContextMenuKey } from '@/lib/view/long-press';
import { initialDetent, peekSheetFrame, type PeekDetent, type PeekOrigin, type PeekSheetFrame } from '@/lib/view/peek-sheet';
import { placePopover, placePopoverVertical } from '@/lib/view/popover';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { layerMotion, LAYER_MOTION_MS } from '@/lib/view/dialog-exit';
import { useRovingMenu } from '@/lib/view/roving-menu';
import { safeAreaInsets } from '@/lib/view/safe-area';
import {
  rowMenuItems,
  rowSubmenuItems,
  type RowActionGlyph as RowActionGlyphName,
  type RowActionId,
  type RowConversationActions,
  type RowMenuDoors,
  type RowMenuItem,
  type RowMenuMore,
  type RowReadingModeMenu,
  type RowSubmenu,
  type RowSubmenuChoice,
} from '@/lib/view/row-actions';
import { rowMenuSections, type RowMenuSectionId } from '@/lib/view/row-menu-sections';
import { swallowNextClick } from '@/lib/view/swallow-next-click';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import type { ConversationFlags } from '@/lib/api/preferences';
import { translate } from '@/lib/i18n-catalog';
import { rowMenuText } from '@/lib/i18n-row-menu-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { href } from '@/routes/route-table';

import { ConversationPeekCluster } from './conversation-peek-cluster';
import { Glyph, GlyphSvg } from './glyph';
import { CALLS_GLYPHS } from './glyphs-calls';
import { ROW_MENU_GLYPHS, type RowMenuGlyphName } from './glyphs-row-menu';

import '@/styles/conversation-peek.css';

/**
 * LES ACTIONS DE RANGÉE — bouton + popover (#5559 §5.6), l'ADAPTATION web du
 * couple swipe leading/trailing d'iOS (`ConversationListView.swift:945-1040`,
 * §1.5 de la spécification) : iOS sert déjà ces actions par MENU CONTEXTUEL
 * (`ConversationListView+Rows.swift:113-216`), un véhicule aussi conforme
 * que le swipe. Depuis #10580 la ligne se balaie AUSSI au doigt
 * (`conversation-row-swipe.tsx`, mêmes actions) ; ce menu reste le véhicule
 * de la souris, du clavier et du lecteur d'écran.
 *
 * Loi de PLACEMENT reprise de `ReadingModeChip` (`popover.ts`, le site
 * unique, y compris VERTICALEMENT — `placePopoverVertical`, #5559 défaut 7) ;
 * les LIBELLÉS et l'ID de chaque action viennent de `rowMenuItems`
 * (`lib/view/row-actions.ts`) — ce composant ne décide rien, il ROUTE le clic
 * vers `onAction`. La mécanique clavier/focus/fermeture (roving tabindex,
 * Échap, clic hors-menu) vient de `useRovingMenu` (`lib/view/roving-menu.ts`),
 * PARTAGÉE avec `ReadingModeChip` depuis #5559 défaut 4 — les deux menus du
 * dépôt écrivaient la même mécanique deux fois.
 *
 * POSITION DU BOUTON : SECOND enfant du `<li data-row>`, FRÈRE du `Link` —
 * jamais dedans (un élément interactif dans un lien est invalide, et la
 * scène de la Lentille n'anime QUE le `firstElementChild` de la rangée —
 * `scene.ts:104` — donc ce bouton échappe à la perspective par
 * construction). `position: absolute` retire le bouton du FLUX : aucune
 * propriété de mise en page n'est engagée, `check-lens.mjs` reste vert par
 * construction.
 *
 * LE MENU, LUI, EST UN PORTAIL (`createPortal`) — pas un enfant positionné du
 * bouton. Mesuré à la première version : une centaine de `<li>` SIBLINGS,
 * chacun `position: relative`, empilent leurs descendants absolus dans
 * l'ORDRE DU DOM — le menu ouvert sur une rangée du HAUT de la liste se
 * peignait donc SOUS le contenu des rangées qui la suivent (`z-index` ne
 * compare que dans le MÊME contexte d'empilement, et chaque `<li>` en ouvre
 * un). Le portail rend le menu enfant direct de `document.body`, en
 * `position: fixed`, aux coordonnées VIEWPORT du bouton
 * (`getBoundingClientRect()`) — indépendant de tout ancêtre, y compris de
 * l'opacité de sourdine (`opacity < 1` sur le `<li>` créerait sinon son
 * propre référentiel pour un `position: fixed` descendant).
 */
const MENU_WIDTH = 220;
const MENU_MARGIN = 8;
const MENU_GAP = 4;
/**
 * LA HAUTEUR ESTIMÉE DU PANNEAU, sans mesure DOM — #5559 défaut 7 : `measure()`
 * s'exécute AVANT le montage du portail (elle décide où le monter), donc
 * aucune vraie hauteur n'est disponible à cet instant. Chaque ligne fait 44
 * (le plancher tactile, posé en `minHeight` sur les boutons) et le panneau
 * porte `py-1` (4 + 4 = 8) de rembourrage vertical.
 */
const MENU_ITEM_HEIGHT = 44;
const MENU_PADDING = 8;
/** Le filet de 1 px en haut et en bas (`border`) : sans lui, la hauteur
 * plafonnée (#10593) laissait 2 px à défiler dans un panneau qui tient. */
const MENU_BORDER = 2;

/**
 * LA TAILLE DESSINÉE, et pourquoi c'est 34 et non 32 : `tap-target-34`
 * (`app.css`) étend la zone tactile de 5 px sur chaque bord — 34 + 10 = 44,
 * le plancher du dépôt. Mesuré à 32 px de dessin, la cible réelle tombait à
 * 42×42, sous ce plancher, exactement comme le bouton de `message-blocks.tsx`
 * qui porte déjà `size-[34px]` pour la même raison.
 *
 * La RÉSERVE du `Link` voisin (`pe-12`, 48 px dans `lens-row.tsx`) est
 * dimensionnée sur ce débord : 8 (droite) + 34 (bouton) + 5 (débord) = 47 < 48
 * — le `::after` ne mord donc jamais sur le badge de non-lus, dont il volerait
 * sinon le clic (même défaut que le débord de `tap-target-22` corrigé en #5566).
 */
const BUTTON_SIZE = 34;

/**
 * LE GLYPHE D'UNE ACTION DE LIGNE — un site pour le menu et pour les actions
 * balayées (`conversation-row-swipe.tsx`, #10580) : la caméra et la corbeille
 * vivent dans la planche des appels, les autres dans la planche commune.
 */
const isRowMenuGlyph = (glyph: RowActionGlyphName): glyph is RowActionGlyphName & RowMenuGlyphName => glyph in ROW_MENU_GLYPHS;

const ENVELOPE_BADGE = {
  viewBox: ROW_MENU_GLYPHS.envelopeSimple.viewBox,
  body: `${ROW_MENU_GLYPHS.envelopeSimple.body}<circle cx="212" cy="56" r="36"/>`,
} as const;

export function RowActionGlyph({ glyph, size }: { readonly glyph: RowActionGlyphName; readonly size: number }) {
  if (glyph === 'envelopeBadge') return <GlyphSvg glyph={ENVELOPE_BADGE} size={size} />;
  if (glyph === 'videoCamera' || glyph === 'trash') return <GlyphSvg glyph={CALLS_GLYPHS[glyph]} size={size} />;
  if (isRowMenuGlyph(glyph)) return <GlyphSvg glyph={ROW_MENU_GLYPHS[glyph]} size={size} />;
  return <Glyph name={glyph} size={size} />;
}

/**
 * UNE LIGNE DU PANNEAU, quelle que soit sa nature (#10593) — une action, une
 * porte de sous-menu, le retour, ou un choix de sous-menu (coché quand c'est
 * la valeur courante). Le panneau ne connaît que cette forme : la navigation
 * clavier, le placement et le rendu ne se dédoublent pas pour les sous-menus.
 */
type PanelSubmenu = RowSubmenu | 'more';

const SEPARATED_SECTIONS: ReadonlySet<RowMenuSectionId> = new Set(['organize', 'more', 'departure']);

type PanelEntry = {
  readonly key: string;
  readonly label: string;
  readonly glyph?: RowActionGlyphName;
  readonly leading?: 'back';
  readonly destructive?: true;
  readonly submenu?: PanelSubmenu;
  readonly tile?: true;
  readonly separatorBefore?: true;
  readonly checked?: boolean;
  readonly ariaLabel?: string;
  /** Listée, annoncée désactivée, sans effet — un mode que la conversation n'ouvre pas encore. */
  readonly disabled?: true;
  /** La raison de la désactivation, sous le libellé. */
  readonly detail?: string;
  readonly select: () => void;
};

/**
 * LE RETOUR MATÉRIEL FERME LE MENU, PAS LA LISTE (#6357) — même loi que
 * l'échelle flottante (`LadderDismissLayer`, `floating-menus.tsx`) et que
 * `MessageMenu`. Mesuré sur l'émulateur Android contre staging : menu ouvert
 * sur `/`, un appui RETOUR fermait le menu ET quittait la liste.
 *
 * Un composant à part, monté DANS le portail : `useBackDismiss` pose son
 * entrée d'historique AU MONTAGE. Appelé dans `RowActions`, il en poserait une
 * par RANGÉE de la liste, menu fermé, et le retour serait avalé en permanence.
 */
function RowMenuBackDismiss({ onClose }: { readonly onClose: () => void }) {
  useBackDismiss(onClose);
  return null;
}

/** L'étage du panneau ⋮ : au-dessus du chrome fixe (z-40), celui de la grappe. */
const PANEL_Z_INDEX = 41;

/** La carte d'attente, le temps que le chunk de l'aperçu arrive. */
const PEEK_MIN_HEIGHT = 120;

/** La carte vient avec le premier appui : elle tire les rangées du fil, que la liste ne charge pas. */
const loadConversationPeek = () => import('./conversation-peek-card');
const ConversationPeekCard = lazy(loadConversationPeek);

/** Appelé au `pointerdown` d'une ligne : la carte se charge pendant les 350 ms de l'appui. */
export function preloadConversationPeek(): void {
  void loadConversationPeek().catch(() => undefined);
}

/** Ce que l'aperçu montre — la conversation de la ligne et son lecteur. */
export type RowPeek = {
  readonly conversation: Conversation;
  readonly viewerId: string;
  readonly languages: readonly string[];
  readonly isAnonymous: boolean;
};

/** Le relais de l'appui long : `useLongPress`, posé sur la ligne par `LensRow`, ouvre la grappe par lui. */
export type RowPeekOpener = MutableRefObject<(() => boolean) | null>;

/** La boîte de la grappe (`peek-sheet.ts`) et le cran où elle s'ouvre (#17243). */
type PeekLayout = { readonly frame: PeekSheetFrame; readonly initial: PeekDetent };

/** La peau d'une ligne : rouge qui retire (un filet au-dessus du premier), grise désactivée, en gras le retour. */
function entryStyle(entry: PanelEntry, previous: PanelEntry | undefined): CSSProperties {
  if (entry.destructive === true) {
    return {
      color: 'var(--color-error)',
      minHeight: 44,
      ...(previous?.destructive === true || entry.separatorBefore === true ? {} : { borderTop: '1px solid var(--color-edge)' }),
    };
  }
  if (entry.disabled === true) return { color: 'var(--color-ios-ink-3)', minHeight: 44, cursor: 'default' };
  if (entry.leading === 'back') return { color: 'var(--color-ios-ink)', minHeight: 44, borderBottom: '1px solid var(--color-edge)', fontWeight: 700 };
  return { color: 'var(--color-ios-ink)', minHeight: 44 };
}

const NO_CATEGORIES: readonly { readonly id: string; readonly name: string }[] = [];

export function RowActions({
  flags,
  unread,
  magnified,
  language,
  canDelete = false,
  more,
  categoryId,
  categories = NO_CATEGORIES,
  peek,
  actionsOf,
  peekOpener,
  categoryOpener,
  doors,
  readingModeOf,
  tabStop = true,
  onAction,
  onChoice,
}: {
  readonly flags: ConversationFlags;
  readonly unread: boolean;
  /** La langue d'interface du lecteur : chaque libellé du menu la parle (#8150). */
  readonly language: InterfaceLanguage;
  /** Vrai pour un compte : le menu se ferme sur « Supprimer », en rouge (#7285). */
  readonly canDelete?: boolean;
  /** Élue par la bande de focus — seule rangée où le bouton reste visible
   * SANS survol ni focus (`status.magnified` de `LensRow`). */
  readonly magnified: boolean;
  /** Les entrées d'iOS que le balayage ne porte pas (#10593). */
  readonly more?: RowMenuMore;
  /** La catégorie où la conversation est rangée — cochée dans « Déplacer vers… ». */
  readonly categoryId?: string | undefined;
  readonly categories?: readonly { readonly id: string; readonly name: string }[];
  /** Présent, l'appui long, le clic droit et la touche menu ouvrent l'aperçu au-dessus des actions (#11211). */
  readonly peek?: RowPeek;
  /** Les verdicts du rôle, lus À L'OUVERTURE — le rôle servi peut arriver après le rendu de la ligne. */
  readonly actionsOf?: () => RowConversationActions;
  /** Le relais que `LensRow` remet à son `useLongPress`. */
  readonly peekOpener?: RowPeekOpener;
  readonly categoryOpener?: MutableRefObject<(() => void) | null>;
  /** « Rechercher » et « Mode de lecture › » (#11226) — absentes, le menu ne les porte pas. */
  readonly doors?: RowMenuDoors;
  /**
   * Le sous-menu « Mode de lecture », lu À L'ENTRÉE — la préférence a pu
   * changer depuis le rendu. Une promesse : sa loi se charge avec le menu
   * (`row-reading-mode.ts`), et l'ouverture du menu l'amorce.
   */
  readonly readingModeOf?: () => Promise<RowReadingModeMenu>;
  /**
   * FAUX : le bouton sort du parcours `Tab` (#11227) — la rangée y mène aux
   * flèches et par la touche menu ; il reste annoncé et focalisable.
   */
  readonly tabStop?: boolean;
  readonly onAction: (id: RowActionId) => void;
  /** Un choix de sous-menu (favori, catégorie) part vers l'écran. */
  readonly onChoice?: (choice: RowSubmenuChoice) => void;
}) {
  const [verdict, setVerdict] = useState<RowConversationActions | undefined>(undefined);
  const itemsFor = (actions: RowConversationActions | undefined) =>
    rowMenuItems({
      flags,
      unread,
      language,
      canDelete,
      ...(more === undefined ? {} : { more }),
      ...(actions === undefined ? {} : { actions }),
      ...(doors === undefined ? {} : { doors }),
    });
  const items = itemsFor(verdict);
  const [submenu, setSubmenu] = useState<PanelSubmenu | null>(null);
  const [readingMenu, setReadingMenu] = useState<RowReadingModeMenu | undefined>(undefined);
  const submenuItemsOf = (next: RowSubmenu, reading: RowReadingModeMenu | undefined = readingMenu) =>
    rowSubmenuItems({ submenu: next, favorite: more?.favorite, categoryId, categories, language, ...(reading === undefined ? {} : { readingMode: reading }) });
  const [mode, setMode] = useState<'panel' | 'peek'>('panel');
  const [peekLayout, setPeekLayout] = useState<PeekLayout | null>(null);
  const sections = more === undefined ? null : rowMenuSections(items);
  const moreItems = sections?.find((section) => section.section === 'more')?.items ?? [];
  const moreLabel = rowMenuText(language, 'rowMenu.moreOptions');
  const submenuTitle = submenu === null ? undefined : submenu === 'more' ? moreLabel : items.find((item) => item.submenu === submenu)?.label;
  const menuLabel = submenuTitle ?? translate(language, 'rowActions.menu');
  const peekIds = useId();
  const [box, setBox] = useState<{ top: number; right: number; width: number; maxHeight: number }>({
    top: 0,
    right: 0,
    width: MENU_WIDTH,
    maxHeight: 0,
  });

  const actionEntry = (item: RowMenuItem): PanelEntry => ({
    key: item.id,
    label: item.label,
    glyph: item.glyph,
    ...(item.destructive === true ? { destructive: true as const } : {}),
    ...(item.submenu === undefined ? {} : { submenu: item.submenu }),
    select: () => (item.submenu === undefined ? choose(item.id) : enter(item.submenu)),
  });
  const moreEntry: PanelEntry = { key: 'more', label: moreLabel, glyph: 'dotsThree', submenu: 'more', select: () => enter('more') };
  const mainEntries: readonly PanelEntry[] =
    sections === null
      ? items.map(actionEntry)
      : sections.flatMap(({ section, items: sectionItems }) =>
          (section === 'more' ? [moreEntry] : sectionItems.map(actionEntry)).map((entry, index) => ({
            ...entry,
            ...(section === 'header' ? { tile: true as const } : {}),
            ...(index === 0 && SEPARATED_SECTIONS.has(section) ? { separatorBefore: true as const } : {}),
          })),
        );
  const submenuEntries = (next: PanelSubmenu): readonly PanelEntry[] =>
    next === 'more'
      ? moreItems.map(actionEntry)
      : submenuItemsOf(next).map((entry) => ({
          key: entry.key,
          label: entry.label,
          checked: entry.checked,
          ...(entry.destructive === true ? { destructive: true as const } : {}),
          ...(entry.disabled === true ? { disabled: true as const, detail: entry.detail ?? '' } : {}),
          select: () => (entry.disabled === true ? undefined : pick(entry.choice)),
        }));

  const entries: readonly PanelEntry[] =
    submenu === null
      ? mainEntries
      : [
          {
            key: 'back',
            label: submenuTitle ?? '',
            leading: 'back' as const,
            ariaLabel: `${rowMenuText(language, 'rowMenu.back')}, ${submenuTitle ?? ''}`,
            select: () => leave(),
          },
          ...submenuEntries(submenu),
        ];

  /**
   * `placePopover` rend `right` dans le REPÈRE DE L'ANCRE (0 = bord droit du
   * panneau aligné sur celui du bouton ; négatif = poussé vers la droite —
   * doc-comment de `popover.ts`). `position: fixed` mesure depuis le bord
   * droit du VIEWPORT, un repère différent : `viewportWidth − anchor.right`
   * est le `right` CSS qui ALIGNE le panneau sur le bouton dans CE repère ;
   * lui AJOUTER le delta de `placePopover` (négatif quand un débord force le
   * décalage) applique le MÊME ajustement, translaté. Preuve par les deux
   * bornes : delta = 0 ⇒ panneau aligné sur le bouton ; delta au plus négatif
   * (`anchorRight − width − margin`) ⇒ le bord GAUCHE du panneau retombe
   * exactement sur `margin`, quel que soit `anchor.right`.
   *
   * VERTICALEMENT (#5559 défaut 7) : `placePopoverVertical` retourne le
   * panneau AU-DESSUS de l'ancre dès qu'il déborderait du bas — sans mesure
   * DOM de sa propre hauteur, puisque le portail n'est pas encore monté à cet
   * instant (`MENU_ITEM_HEIGHT × items.length + MENU_PADDING`, déduit des
   * cotes réellement dessinées).
   */
  const measure = (count: number = items.length) => {
    const anchor = buttonRef.current?.getBoundingClientRect();
    if (anchor === undefined) return;
    const placement = placePopover({ anchorRight: anchor.right, viewportWidth: window.innerWidth, preferredWidth: MENU_WIDTH, margin: MENU_MARGIN });
    const vertical = placePopoverVertical({
      anchorTop: anchor.top,
      anchorBottom: anchor.bottom,
      viewportHeight: window.innerHeight,
      estimatedHeight: count * MENU_ITEM_HEIGHT + MENU_PADDING + MENU_BORDER,
      gap: MENU_GAP,
      margin: MENU_MARGIN,
    });
    /* LE DERNIER RECOURS (#10593) : un sous-menu plus long que l'écran (vingt
       catégories) défile DANS le panneau plutôt que de sortir du cadre. */
    setBox({
      top: vertical.top,
      right: window.innerWidth - anchor.right + placement.right,
      width: placement.width,
      maxHeight: Math.max(MENU_ITEM_HEIGHT, window.innerHeight - vertical.top - MENU_MARGIN),
    });
  };

  /**
   * LA GRAPPE (#11211, #17243) — la carte et le menu se partagent la hauteur
   * de l'écran (`peekSheetFrame`), hors encoche et indicateur d'accueil
   * (`safeAreaInsets`, revue #11211). Le cran d'ouverture ne se décide qu'à
   * l'ouverture : entrer dans un sous-menu re-mesure la boîte, le cran reste.
   */
  const placeCluster = (count: number = items.length, origin?: PeekOrigin) => {
    const frame = peekSheetFrame({ viewport: { width: window.innerWidth, height: window.innerHeight }, safe: safeAreaInsets(), itemCount: count });
    setPeekLayout((current) => ({
      frame,
      initial: origin === undefined && current !== null ? current.initial : initialDetent({ frame, reducedMotion: prefersReducedMotion(), origin: origin ?? 'pointer' }),
    }));
  };
  const place = (count?: number) => (mode === 'peek' ? placeCluster(count) : measure(count));

  /**
   * Le panneau est en `position: fixed`, donc ANCRÉ AU VIEWPORT : défiler la
   * liste ou redimensionner la fenêtre laisserait le menu immobile pendant
   * que sa rangée s'éloigne — un menu qui désigne alors une AUTRE
   * conversation que celle sur laquelle il agit. On le referme plutôt que de
   * le repositionner : rouvrir coûte un geste, agir sur la mauvaise rangée
   * coûte une archive qu'on n'a pas demandée. `capture: true` (dans le hook)
   * attrape le défilement du conteneur de liste, qui ne remonte pas jusqu'à
   * `window`.
   */
  const { open, leaving, setOpen, closeAndFocusButton, activeIndex, setActiveIndex, buttonRef, menuRef, itemRefs, handleKey } = useRovingMenu({
    itemCount: entries.length,
    layer: false,
    exitMs: LAYER_MOTION_MS,
    onScroll: () => setOpen(false),
    onResize: () => setOpen(false),
    onEscape: () => stepBack(),
  });

  /* Refermé, le menu se rouvrira sur sa liste principale ; une loi chargée après la fermeture n'ouvre rien. */
  const openRef = useRef(false);
  openRef.current = open;
  useEffect(() => {
    if (!open && !leaving) setSubmenu(null);
  }, [open, leaving]);

  /**
   * ENTRER DANS UN SOUS-MENU, EN SORTIR (#10593) — le panneau se remplace et
   * le focus suit : sur la première entrée en entrant, sur la porte quittée
   * en sortant, pour qu'un lecteur d'écran ne perde jamais sa place.
   *
   * ET IL SE POSE AU COMMIT, JAMAIS À L'IMAGE SUIVANTE (#21834).
   *
   * Un `requestAnimationFrame` laissait UNE image pendant laquelle le
   * sous-menu était monté et le focus NULLE PART : échanger les entrées
   * démonte le bouton focalisé, donc `activeElement` retombe sur `body`.
   * Mesuré au navigateur sur le `dist` — et une touche qui arrive là a `body`
   * pour cible, donc elle ne traverse jamais le clavier du menu. Un lecteur
   * d'écran, lui, perdait sa place le temps de cette image.
   *
   * C'est la leçon de #6319, que `roving-menu.ts` tire pour le MONTAGE de la
   * couche sans l'avoir appliquée à l'ÉCHANGE du sous-menu : « le correctif
   * est un ORDRE, jamais un délai de grâce ». Les refs sont assignées avant
   * les effets de mise en page, donc l'effet ci-dessous voit les NOUVEAUX
   * boutons.
   */
  const pendingFocus = useRef<number | null>(null);
  const focusAt = (index: number) => {
    setActiveIndex(index);
    pendingFocus.current = index;
  };
  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    pendingFocus.current = null;
    itemRefs.current[index]?.focus();
  }, [submenu]);
  const show = (next: PanelSubmenu, reading: RowReadingModeMenu | undefined) => {
    setReadingMenu(reading);
    place((next === 'more' ? moreItems.length : submenuItemsOf(next, reading).length) + 1);
    setSubmenu(next);
    focusAt(0);
  };
  const enter = (next: PanelSubmenu) => {
    if (next !== 'readingMode' || readingModeOf === undefined) return show(next, readingMenu);
    void readingModeOf().then(
      (reading) => (openRef.current ? show(next, reading) : undefined),
      () => undefined,
    );
  };
  const leave = () => {
    const from = submenu;
    place();
    setSubmenu(null);
    focusAt(Math.max(0, mainEntries.findIndex((entry) => entry.submenu === from)));
  };
  const pick = (choice: RowSubmenuChoice) => {
    onChoice?.(choice);
    closeAndFocusButton();
  };

  /**
   * ÉCHAP REMONTE D'UN CRAN — UN SEUL SITE LE DÉCIDE (#21834).
   *
   * Le clavier du menu et le repli au document de `useRovingMenu` appellent
   * CE crochet : écrite deux fois, la loi divergeait, et celle qui ignorait
   * les sous-menus gagnait dès que le focus sortait du menu.
   */
  const stepBack = (): boolean => {
    if (submenu === null) return false;
    leave();
    return true;
  };

  /** Flèche vers la fin de ligne : entrer ; vers le début : sortir — le sens
   * suit l'écriture (l'arabe lit de droite à gauche). */
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    const active = entries[activeIndex];
    if (event.key === forward && active?.submenu !== undefined) {
      event.preventDefault();
      enter(active.submenu);
      return;
    }
    if (event.key === backward && submenu !== null) {
      event.stopPropagation();
      event.preventDefault();
      leave();
      return;
    }
    if (event.key === 'Escape' && stepBack()) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }
    if (handleKey(event.key)) event.preventDefault();
  };

  /**
   * OUVRIR — le panneau ancré au bouton ⋮, ou la grappe de l'aperçu. Les
   * verdicts du rôle se lisent ICI, à l'ouverture, et le panneau se mesure sur
   * le nombre d'entrées qu'ils donnent.
   */
  /* La loi du sous-menu « Mode de lecture » se charge pendant que le menu s'ouvre. */
  const warmReadingMode = () => void readingModeOf?.().catch(() => undefined);
  const openPanel = () => {
    warmReadingMode();
    const actions = actionsOf?.();
    setVerdict(actions);
    setMode('panel');
    setSubmenu(null);
    measure(itemsFor(actions).length);
    setOpen(true);
  };
  const detachSwallow = useRef<(() => void) | null>(null);
  const openPeek = (origin: PeekOrigin): boolean => {
    if (peek === undefined) {
      openPanel();
      return true;
    }
    warmReadingMode();
    const actions = actionsOf?.();
    setVerdict(actions);
    setMode('peek');
    setSubmenu(null);
    placeCluster(itemsFor(actions).length, origin);
    setOpen(true);
    detachSwallow.current?.();
    detachSwallow.current = origin === 'press' ? swallowNextClick() : null;
    return true;
  };
  useEffect(
    () => () => {
      detachSwallow.current?.();
    },
    [],
  );
  const openConversation = () => {
    if (peek === undefined) return;
    setOpen(false);
    navigate(href('thread', { conversation: peek.conversation.id }));
  };

  /**
   * L'APPUI LONG ET LE MENU CONTEXTUEL DE LA LIGNE (#8109, #11211) — iOS ouvre
   * son aperçu par l'appui long ; le web l'ouvre par le MÊME geste, que
   * `useLongPress` tient sur la ligne (`LensRow`) : Safari iOS et la PWA
   * iPhone n'émettent pas `contextmenu`, l'appui seul suffit donc. Le clic
   * droit, la touche menu et Maj+F10 restent écoutés ici, sur la ligne, par un
   * gestionnaire NATIF posé UNE fois et qui lit le dernier rendu par référence.
   * Natif, il passe AVANT les gestionnaires React d'un descendant (délégués à
   * la racine) : `defaultPrevented` n'y voit qu'un `preventDefault` NATIF
   * posé plus bas. Un hôte à menu qui entrerait dans la ligne (un avatar)
   * devra passer par l'arbitrage `claims()` de `long-press.ts` (D-210).
   */
  const gesture = useRef<(origin: PeekOrigin) => boolean>(openPeek);
  gesture.current = openPeek;
  if (peekOpener !== undefined) peekOpener.current = () => gesture.current('press');
  if (categoryOpener !== undefined)
    categoryOpener.current = () => {
      openPanel();
      show('moveTo', readingMenu);
    };
  useEffect(() => {
    const row = buttonRef.current?.closest('li');
    if (row === null || row === undefined) return;
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      gesture.current('pointer');
      impact('medium');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isContextMenuKey(event)) return;
      event.preventDefault();
      gesture.current('keyboard');
      impact('medium');
    };
    row.addEventListener('contextmenu', onContextMenu);
    row.addEventListener('keydown', onKeyDown);
    return () => {
      row.removeEventListener('contextmenu', onContextMenu);
      row.removeEventListener('keydown', onKeyDown);
    };
  }, [buttonRef]);

  const choose = (id: RowActionId) => {
    onAction(id);
    closeAndFocusButton();
  };

  const renderEntry = (entry: PanelEntry, index: number) => (
    <button
      key={entry.key}
      ref={(el) => {
        itemRefs.current[index] = el;
      }}
      type="button"
      role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
      {...(entry.checked === undefined ? {} : { 'aria-checked': entry.checked })}
      {...(entry.submenu === undefined ? {} : { 'aria-haspopup': 'menu' as const, 'aria-expanded': false })}
      {...(entry.ariaLabel === undefined ? {} : { 'aria-label': entry.ariaLabel })}
      {...(entry.disabled === true ? { 'aria-disabled': true as const } : {})}
      tabIndex={index === activeIndex ? 0 : -1}
      onFocus={() => setActiveIndex(index)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        entry.select();
      }}
      {...(entry.destructive === true ? { 'data-destructive': 'true' } : {})}
      {...(entry.tile === true ? { 'data-row-menu-tile': '' } : {})}
      className={
        entry.tile === true
          ? 'btn-press flex min-w-0 flex-col items-center justify-center gap-1 rounded-chip px-1 py-2 text-center text-check font-medium'
          : 'flex w-full items-center gap-2.5 px-3 py-2 text-start text-title font-medium'
      }
      style={entry.tile === true ? { color: 'var(--color-ios-ink)', minHeight: 56, backgroundColor: 'var(--color-ios-surface)' } : entryStyle(entry, entries[index - 1])}
    >
      {entry.leading === 'back' ? (
        <span className="grid place-items-center rtl:-scale-x-100" style={{ color: 'var(--color-ios-ink-2)' }}>
          <Glyph name="caretLeft" size={16} />
        </span>
      ) : entry.glyph === undefined ? null : (
        <span className="grid place-items-center" style={{ color: entry.destructive === true ? 'currentColor' : 'var(--color-ios-ink-2)' }}>
          <RowActionGlyph glyph={entry.glyph} size={16} />
        </span>
      )}
      {/* Le libellé reste un nœud de texte DIRECT du bouton : son nom
          accessible et les sélecteurs de texte des gates le lisent
          sur la ligne elle-même, jamais sur un enfant. */}
      {entry.label}
      {entry.detail === undefined || entry.detail === '' ? null : (
        <span data-row-menu-detail className="ms-auto min-w-0 truncate text-check font-normal">
          {entry.detail}
        </span>
      )}
      {entry.submenu === undefined ? null : (
        <span className="ms-auto grid place-items-center rtl:-scale-x-100" style={{ color: 'var(--color-ios-ink-3)' }}>
          <GlyphSvg glyph={ROW_MENU_GLYPHS.caretRight} size={14} />
        </span>
      )}
      {entry.checked === true ? (
        <span className="ms-auto grid place-items-center" style={{ color: 'var(--color-ios-brand)' }}>
          <Glyph name="check" size={16} />
        </span>
      ) : null}
    </button>
  );
  const tileCount = entries.filter((entry) => entry.tile === true).length;
  const separated = (entry: PanelEntry, index: number) =>
    entry.separatorBefore === true
      ? [<div key={`${entry.key}-separator`} role="separator" className="my-1 h-px" style={{ backgroundColor: 'var(--color-edge)' }} />, renderEntry(entry, index)]
      : [renderEntry(entry, index)];
  const panelEntries = [
    ...(tileCount === 0
      ? []
      : [
          <div key="tiles" role="none" data-row-menu-tiles className="grid grid-cols-3 gap-1.5 px-2 py-1">
            {entries.slice(0, tileCount).map(renderEntry)}
          </div>,
        ]),
    ...entries.slice(tileCount).flatMap((entry, offset) => separated(entry, offset + tileCount)),
  ];

  return (
    /**
     * `pointer-events-none` — #5559 défaut 6 (bloquant), second volet : tant
     * que le BOUTON est invisible et non cliquable (pointer-events: none),
     * ce conteneur, lui, restait à `auto` par défaut et occupait la même
     * boîte que le bouton — un doigt ou une souris qui tombait dans ce carré
     * de 34×34 heurtait donc ce `<div>` et n'atteignait NI le bouton NI le
     * lien de la rangée sous lui (`elementFromPoint` mesuré : `{tag:'DIV'}`).
     * Le conteneur laisse maintenant TOUJOURS passer le pointeur ; seul le
     * bouton le reprend, à `pointer-events: auto`, quand il est réellement
     * actionnable.
     */
    <div className="pointer-events-none absolute top-1/2 end-2 -translate-y-1/2">
      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? menuLabel : translate(language, 'rowActions.menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        {...(tabStop ? {} : { tabIndex: -1 })}
        onClick={(event) => {
          // La rangée entière est un lien (`LensRow`) : sans ceci, le clic
          // navigue vers le fil AVANT que le menu n'ait pu s'ouvrir.
          event.preventDefault();
          event.stopPropagation();
          if (open) {
            setOpen(false);
            return;
          }
          openPanel();
        }}
        /**
         * LE BOUTON EST TOUJOURS ATTEIGNABLE AU CLAVIER ET JAMAIS
         * `aria-hidden` — c'était le défaut de la première forme : hors
         * magnification il portait `aria-hidden` et `tabIndex={-1}`, si bien
         * que le survol le rendait VISIBLE et CLIQUABLE tout en le laissant
         * invisible au clavier et au lecteur d'écran. Un contrôle qu'on voit
         * et qu'aucune technologie d'assistance ne peut atteindre est pire
         * qu'un contrôle absent : la magnification est élue par la POSITION DE
         * DÉFILEMENT, que personne ne pilote au clavier, donc les actions de
         * toutes les autres rangées n'existaient tout simplement pas pour qui
         * n'a pas de souris. Dans la liste (#11227), il sort du parcours
         * `Tab` (`tabStop={false}`) sans cesser d'être atteignable : la flèche
         * vers la fin de ligne y mène depuis le lien de SA rangée, et la touche
         * menu ou Maj+F10 ouvre ce même menu depuis n'importe où dans la rangée.
         *
         * Ce qui reste conditionnel est la seule APPARENCE : opacité 0 au
         * repos, 1 dès que la rangée est magnifiée, survolée, que le bouton a
         * le focus clavier, ou que son menu est ouvert. `pointer-events` suit
         * l'opacité pour qu'un bouton invisible ne vole pas au POINTEUR le
         * clic destiné à la rangée — le clavier, lui, active un bouton
         * `pointer-events: none` sans difficulté.
         *
         * `.row-action-button` (`app.css`) — #5559 défaut 6 (bloquant) : SUR
         * UN APPAREIL SANS SURVOL (`any-hover: none`, Android et Chromium
         * mobile mesurés), `group-hover` ne se déclenche JAMAIS — un doigt
         * n'a pas de position de survol à annoncer avant de taper. Le bouton
         * restait donc `opacity-0 pointer-events-none` en PERMANENCE sur
         * toute rangée non magnifiée : les actions de rangée n'existaient
         * tout simplement pas au doigt, alors que la place qu'elles occupent
         * est déjà réservée en permanence (`pe-12` constant, `lens-row.tsx`)
         * — les rendre visibles ne déplace donc rien. La règle vit HORS de
         * tout `@layer` (à la différence des `@utility` voisins) : un style
         * non calqué l'emporte toujours sur un style calqué, quels que soient
         * l'ordre et la spécificité — elle n'a donc pas à lutter avec les
         * classes Tailwind ci-dessous.
         */
        className={`row-action-button tap-target-34 grid place-items-center rounded-chip transition-opacity focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${
          magnified || open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        style={{
          width: BUTTON_SIZE,
          height: BUTTON_SIZE,
          /* `--color-ios-card`, l'alias, comme le panneau douze lignes plus
             bas — et non `--ios-surface-card`, la variable brute qu'il
             enveloppe : deux noms pour une même valeur dans un même fichier
             est la plus petite forme de la jumelle. */
          backgroundColor: 'color-mix(in srgb, var(--color-ios-card) 92%, transparent)',
          color: 'var(--color-ios-ink-2)',
        }}
      >
        <Glyph name="dotsThreeVertical" size={18} />
      </button>

      {(open || leaving) && typeof document !== 'undefined'
        ? createPortal(
            mode === 'peek' && peek !== undefined && peekLayout !== null ? (
              /**
               * LA GRAPPE EST UNE COUCHE MODALE, VOILE COMPRIS (revue #11211).
               * Le voile vit DANS `menuRef` : l'appui sur lui n'est plus un
               * « appui hors du menu » que `useRovingMenu` fermerait au
               * `pointerdown`. Il ferme au CLIC, le dernier événement du
               * toucher — retiré au `pointerdown`, Safari iOS synthétisait le
               * clic de compatibilité sur la ligne d'en dessous, qui s'ouvrait.
               */
              <ConversationPeekCluster
                frame={peekLayout.frame}
                initial={peekLayout.initial}
                language={language}
                rootRef={menuRef}
                ids={peekIds}
                menuLabel={menuLabel}
                onKeyDown={onMenuKeyDown}
                onDismiss={closeAndFocusButton}
                leaving={leaving}
                backDismiss={<RowMenuBackDismiss onClose={closeAndFocusButton} />}
                renderCard={(maxHeight) => (
                  <Suspense fallback={<div aria-hidden className="conversation-peek-card" style={{ height: PEEK_MIN_HEIGHT }} />}>
                    <ConversationPeekCard
                      conversation={peek.conversation}
                      viewerId={peek.viewerId}
                      languages={peek.languages}
                      isAnonymous={peek.isAnonymous}
                      interfaceLanguage={language}
                      maxHeight={maxHeight}
                      onOpen={openConversation}
                      idBase={peekIds}
                    />
                  </Suspense>
                )}
              >
                {panelEntries}
              </ConversationPeekCluster>
            ) : (
              <div
                ref={menuRef}
                role="menu"
                aria-label={menuLabel}
                onKeyDown={onMenuKeyDown}
                className="fixed overflow-hidden rounded-card py-1 shadow-cast"
                {...layerMotion(leaving, {
                  /* Au-dessus du chrome fixe de la coquille (bandeau du joueur, z-40) :
                     le panneau peut monter jusqu'en haut de l'écran, et une action
                     recouverte par la bannière ne se toucherait pas (#17243). Même
                     étage que la grappe de l'aperçu (`conversation-peek.css`). */
                  zIndex: PANEL_Z_INDEX,
                  top: box.top,
                  right: box.right,
                  width: box.width,
                  maxHeight: box.maxHeight,
                  overflowY: 'auto',
                  backgroundColor: 'var(--color-ios-card)',
                  border: '1px solid var(--color-edge)',
                })}
              >
                {leaving ? null : <RowMenuBackDismiss onClose={() => setOpen(false)} />}
                {panelEntries}
              </div>
            ),
            document.body,
          )
        : null}
    </div>
  );
}
