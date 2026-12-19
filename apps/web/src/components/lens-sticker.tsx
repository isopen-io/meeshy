import { useRef, type ReactNode } from 'react';

import lentilleTokens from '@meeshy/shared/design/lentille-tokens.json';

import { lensSectionAccessibleName } from '@/lib/lens/folded-unread';
import { PINNED_BAND_INSET } from '@/lib/lens/pinned-rail';
import type { LensSectionId } from '@/lib/lens/sections';
import { lensSectionLabel } from '@/lib/lens/sections';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useExitMotion } from '@/lib/view/exit-presence';
import '@/styles/kit-motion.css';
import '@/styles/lens-section.css';

import { Glyph } from './glyph';
import { UnreadBadge } from './unread-badge';

/**
 * LE PLIAGE D'UNE SECTION (#8694, étendu à TOUTE section par #10103) — fourni
 * par la liste hors recherche (`section-folds.ts`). `unread` est déjà passé
 * par `foldedSectionUnread` : il vaut zéro dépliée, donc la pastille — dont le
 * portillon `count > 0` vit dans l'atome — ne peut pas y apparaître.
 * `animate` : la section vient d'être dépliée par un geste (`lens-section.css`).
 */
export type LensSectionFold = {
  readonly folded: boolean;
  readonly unread: number;
  readonly onToggle: () => void;
  readonly animate?: boolean;
};

/** Le nom d'une catégorie, tel que l'utilisateur l'a écrit (#10103). */
export type LensStickerCategory = { readonly name: string };

/** L'identifiant de la liste de rangées qu'un en-tête commande — `aria-controls`. */
const rowsIdOf = (id: LensSectionId): string => `section-rows-${id.replace(/[^\w-]/g, '-')}`;

/** La cible du doigt (#10103) : 44 px, la hauteur minimale d'un contrôle. */
export const SECTION_TOGGLE_MIN_HEIGHT = 44;

/**
 * LE STICKER DE SECTION (#5694, écart 6) — miroir
 * `Lens/Chrome/LentilleSticker.swift:20-99` : `10.5` pt poids `.heavy`
 * (800), letter-spacing `0,1 em`, padding `4/13`, MAJUSCULES, fond
 * secondaire, encre secondaire, COLLANT plein largeur.
 *
 * AUCUNE cote n'est écrite ici en littéral (D-4) — elles viennent TOUTES de
 * `packages/shared/design/lentille-tokens.json` (`list.sticker`), exposé au
 * web-v2 par l'export `./design/*` de `@meeshy/shared` (JSON brut, pas
 * `dist` — même mécanique que `packages/design-tokens/ios.css`, une SEULE
 * table dont ce fichier lit les valeurs plutôt que les recopier). Muter une
 * cote du JSON fait dériver ce composant SANS qu'aucune ligne d'ici ne
 * bouge — c'est la garantie qu'un littéral recopié ne peut jamais offrir.
 *
 * UN EN-TÊTE, ET UN BOUTON SEULEMENT S'IL REPLIE (#8694). Sans `fold`, c'est
 * un `<h2>` nu — une section calculée ne se replie pas, un bouton y serait
 * inerte (charte, § contrôle = effet). Avec `fold` (`pinned`, repliable comme
 * sur iOS où son pliage vit dans l'état de l'écran), le `<h2>` porte un
 * `<button aria-expanded>` — le motif accordéon — dont l'effet est observable :
 * les rangées disparaissent et, repliée, la pastille de non-lus qu'elles
 * portaient monte à côté du chevron. Il est monté PLEINE LARGEUR (`-mx-2`),
 * sans la marge horizontale des rangées — même géométrie que
 * `LazyVStack(spacing: 8, pinnedViews: [.sectionHeaders])` côté iOS.
 *
 * UN SEUL STICKER COLLE À LA FOIS (revue #5694). Ce nœud est le PREMIER
 * ENFANT de la SECTION (`LensSection`, ci-dessous), jamais un frère direct de
 * toutes les rangées de la liste : `position: sticky` est borné par le bloc
 * CONTENEUR, donc chaque en-tête est chassé par le haut quand SA section
 * quitte l'écran, et le suivant prend sa place. Posés à plat dans le même
 * conteneur, les en-têtes s'EMPILENT au contraire tous en haut — mesuré sur
 * `render/list-scrolled.dark.png` avant correction : « HIER » et « CETTE
 * SEMAINE » collés l'un sous l'autre, deux bandes mangées à la liste, six
 * avec toutes les sections. La cible iOS n'en montre jamais qu'un
 * (`targets/lentille.scrolled.{light,dark}.png`).
 *
 * IL COLLE SOUS LE CHROME, BANDE COMPRISE (#24573). Sa ligne d'épinglage
 * n'est plus `top-0` : c'est `--pinned-band-inset`, que l'écran publie à la
 * hauteur de la bande du rail quand elle est révélée et à zéro sinon
 * (`lib/lens/pinned-rail.ts`). La bande se pose PAR-DESSUS le haut du
 * scrollport ; collé à zéro, l'en-tête de section passerait dessous. Miroir
 * de `CollapsibleHeaderMetrics.pinnedChromeHeight` — « la cote sous laquelle
 * une ligne d'épinglage doit se poser pour ne jamais passer sous la bande ».
 */
export function LensSticker({
  id,
  category,
  fold,
}: {
  readonly id: LensSectionId;
  readonly category?: LensStickerCategory;
  readonly fold?: LensSectionFold;
}) {
  const sticker = lentilleTokens.list.sticker;
  const label = lensSectionLabel(category === undefined ? { id } : { id, category }, currentInterfaceLanguage());

  return (
    <h2
      data-sticker={id}
      className="sticky z-10 -mx-2 px-4 uppercase"
      style={{
        top: PINNED_BAND_INSET,
        backgroundColor: 'var(--color-ios-card)',
        fontSize: sticker.size,
        fontWeight: sticker.weight,
        letterSpacing: `${sticker.letterSpacingEm}em`,
        /* Repliable, la hauteur vient du BOUTON (44 px) : le padding vertical
           du jeton y passe, pour que le bandeau ne s'épaississe pas deux fois. */
        padding: fold === undefined ? `${sticker.padding.vertical}px ${sticker.padding.horizontal}px` : `0 ${sticker.padding.horizontal}px`,
        color: 'var(--color-ios-ink-2)',
      }}
    >
      {fold === undefined ? label : <FoldToggle id={id} label={label} fold={fold} />}
    </h2>
  );
}

/**
 * Le bouton du pliage, miroir de `LentilleSticker` iOS : le titre, puis, au
 * bout de la ligne, la pastille de non-lus À CÔTÉ du chevron — `›` repliée
 * (retourné en arabe), `⌄` dépliée. Le chevron est décoratif : le NOM du
 * bouton dit l'état et le compte, une seule fois.
 */
function FoldToggle({ id, label, fold }: { readonly id: LensSectionId; readonly label: string; readonly fold: LensSectionFold }) {
  return (
    <button
      type="button"
      data-section-toggle={id}
      aria-expanded={!fold.folded}
      aria-controls={rowsIdOf(id)}
      aria-label={lensSectionAccessibleName({ language: currentInterfaceLanguage(), label, folded: fold.folded, unread: fold.unread })}
      onClick={fold.onToggle}
      className="flex w-full items-center gap-2 text-start uppercase"
      style={{ font: 'inherit', letterSpacing: 'inherit', color: 'inherit', minHeight: SECTION_TOGGLE_MIN_HEIGHT }}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="normal-case" style={{ letterSpacing: 'normal' }}>
        <UnreadBadge count={fold.unread} />
      </span>
      <Glyph
        name="caretDown"
        size={10}
        className={`motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out ${fold.folded ? '-rotate-90 rtl:rotate-90' : ''}`}
      />
    </button>
  );
}

/**
 * LA SECTION — le BLOC qui borne son en-tête collant. Il n'est PAS positionné :
 * `check-lens.mjs` mesure `offsetTop` des rangées contre leur `offsetParent`,
 * et un bloc positionné le déplacerait sous les pieds du témoin d'invariance.
 *
 * LA JONCTION VAUT 8 (revue #5694) — `list.row.marginVertical`, la cote que
 * `lentille-tokens.json` déclare et que son propre `$noteRail` rappelle :
 * « toutes les autres jonctions de la liste valent 8 ». Sans elle, l'en-tête
 * OPAQUE d'une section (`z-10`, il DOIT passer devant pour coller) venait se
 * poser sur les 8 px dont le VISUEL d'une rangée déborde sa case : mesuré au
 * rendu, la dernière ligne d'une rangée magnifiée — « 2026-09-06 · 128
 * membres » — coupée en deux dans la hauteur par la bande « CETTE SEMAINE »
 * (`render/list-scrolled.light.png` avant correction).
 *
 * TOUTE section porte désormais cette marge, la PREMIÈRE comprise (#5694,
 * correction défaut 3). Avant : le scrollport (`<ul id="contenu">`) portait
 * lui-même un `pt-2` pour ouvrir cet espace au-dessus de la première section,
 * et la PREMIÈRE section en était dispensée. Mais `position: sticky` colle
 * un élément au bord de la boîte de PADDING de son ascendant défilant — pas
 * à son bord de clip — donc `top-0` s'immobilisait à `y = 8` (la hauteur du
 * `pt-2`), jamais à `y = 0` : 8 px de scrollport restaient hors de portée de
 * l'en-tête collant, et la rangée qui y défilait s'y peignait TRANCHÉE
 * au-dessus de la bande opaque (mesuré : `getComputedStyle(ul).paddingTop
 * === "8px"`, en-tête à `top: 8`, capture `sliver262.*.png`). Une MARGE (sur
 * le premier enfant d'un conteneur qui établit son propre contexte de mise
 * en page — `overflow-y-auto` en fait un — ne collapse pas dans son parent
 * ET n'entre pas dans le repère de `position: sticky`, qui ne connaît QUE la
 * boîte de padding) ouvre le même espace SANS déplacer ce repère : l'en-tête
 * s'immobilise enfin à `y = 0`, pile au bord de clip du scrollport — ou à la
 * hauteur de la bande du rail quand elle est révélée (#24573, `LensSticker`).
 */
export function LensSection({
  id,
  category,
  fold,
  children,
}: {
  readonly id: LensSectionId;
  readonly category?: LensStickerCategory;
  readonly fold?: LensSectionFold;
  readonly children: ReactNode;
}) {
  /* UNE SECTION VIDÉE PAR SA DERNIÈRE SORTIE SE REPLIE AVEC ELLE (#11574). */
  const block = useRef<HTMLLIElement | null>(null);
  useExitMotion(block);
  return (
    <li ref={block} data-section={id} className="shrink-0" style={{ marginTop: lentilleTokens.list.row.marginVertical }}>
      <LensSticker id={id} {...(category === undefined ? {} : { category })} {...(fold === undefined ? {} : { fold })} />
      <SectionRows id={id} fold={fold}>
        {children}
      </SectionRows>
    </li>
  );
}

/**
 * LES RANGÉES D'UNE SECTION (#10103). Repliée, la liste reste dans le DOM,
 * VIDE et `hidden` : l'`aria-controls` du bouton désigne toujours un élément,
 * et aucune rangée repliée ne se monte. Dépliée par un geste, elle porte
 * `data-section-unfolding` — l'animation courte de `lens-section.css`.
 */
function SectionRows({ id, fold, children }: { readonly id: LensSectionId; readonly fold: LensSectionFold | undefined; readonly children: ReactNode }) {
  if (fold === undefined) return <ul>{children}</ul>;
  if (fold.folded) return <ul id={rowsIdOf(id)} hidden />;
  return (
    <ul id={rowsIdOf(id)} {...(fold.animate === true ? { 'data-section-unfolding': '' } : {})}>
      {children}
    </ul>
  );
}
