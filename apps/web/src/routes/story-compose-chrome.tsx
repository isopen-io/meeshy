import '@/styles/kit-motion.css';
import { useEffect, useRef, type ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { MeeshyGlassButton, MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { meeshyGlassRecipe, type MeeshyGlassTone } from '@/components/kit/meeshy-glass-recipe';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { useRovingMenu } from '@/lib/view/roving-menu';
import { useRiseRebound } from '@/routes/studio-rebound';

/**
 * **LE CHROME DU COMPOSER PLEIN ÉCRAN** (#8413, maquette
 * `docs/product/composer-plein-ecran/`, règle 5 : « le même style, exactement,
 * sur iOS, web mobile, tablette et navigateur ») — présentation pure, extraite
 * de `story-compose.tsx` pour tenir le budget de taille :
 *
 *  - le SOL de la scène (`StudioFloorLayer`) — le thumbhash de ce qu'elle
 *    montre, étiré et flouté (`ComposerSceneSurface.sceneLetterbox`) ;
 *  - le menu `⋯` de la barre haute (`StudioMoreMenu`), où vit l'Aperçu depuis
 *    que l'œil a quitté le socle ;
 *  - les TUILES libellées du rail droit (`StudioTile`), celles de la création
 *    de post (`ComposerTrailingRail.tile`) : icône, libellé court dessous,
 *    carte arrondie de 14, en verre ;
 *  - le bouton « texte du post » du socle (`StudioPostTextButton`).
 */

const TARGET = 44;

const MARK = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function DotsMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <circle cx="5.5" cy="12" r="1.9" />
      <circle cx="12" cy="12" r="1.9" />
      <circle cx="18.5" cy="12" r="1.9" />
    </svg>
  );
}

export function UndoMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...MARK}>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 010 12h-3" />
    </svg>
  );
}

export function RedoMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...MARK}>
      <path d="M15 14l5-5-5-5" />
      <path d="M20 9H10a6 6 0 000 12h3" />
    </svg>
  );
}

/** Le Cadre — deux équerres croisées, le glyphe de la maquette (`iPad.dc.html`). */
export function FrameMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...MARK}>
      <path d="M6 2v16h16" />
      <path d="M2 6h16v16" />
    </svg>
  );
}

export function TextMark({ size = 20 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" {...MARK}>
      <path d="M5 6V4h14v2M12 4v16M9 20h6" />
    </svg>
  );
}

/**
 * **UN BOUTON DE RAIL** (lot 6, directive porteur 2026-09-27 soir) — plus de
 * bande ni de libellé : un disque de verre séparé, cible de 44 px, icône de
 * 20 px ; son NOM ne vit plus que pour le lecteur d'écran et l'infobulle.
 * `probe` garde la prise de mesure des gates (`data-story-option`).
 */
export function StudioTile({
  label,
  hint,
  probe,
  onPress,
  pressed,
  disabled = false,
  glyphTint,
  children,
}: {
  readonly label: string;
  /** Le nom COMPLET, quand `label` est abrégé (« Scène » ⇒ « Créer une scène »). */
  readonly hint?: string;
  readonly probe: string;
  readonly onPress: () => void;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly glyphTint?: string;
  readonly children: ReactNode;
}) {
  const rebound = useRiseRebound(pressed === true);
  return (
    <MeeshyGlassButton
      label={hint ?? label}
      glyph={children}
      onPress={onPress}
      size={44}
      tone="theme"
      glyphTint={glyphTint}
      disabled={disabled}
      activation={pressed === undefined ? undefined : { toggle: pressed }}
      className={`btn-press ${rebound}`.trim()}
      data={{ 'data-story-option': probe, 'data-story-tile': '' }}
    />
  );
}

/** L'HÔTE d'un disque du kit qui n'est pas un `<button>` du kit (un lien, une
 * étiquette de fichier, un bouton qui porte une référence) : la cible de 44,
 * la réponse d'appui et l'anneau de focus ; le disque vient de `StudioRoundFace`. */
export const STUDIO_ROUND_HOST = 'btn-press grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2';

export const STUDIO_ROUND_HOST_STYLE = { outlineColor: 'var(--color-ios-brand)' } as const;

export function StudioRoundFace({
  glyph,
  active = false,
  disabled = false,
  tone = 'theme',
  glyphTint,
  badge,
}: {
  readonly glyph: ReactNode;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly tone?: MeeshyGlassTone;
  readonly glyphTint?: string;
  readonly badge?: ReactNode;
}) {
  return <MeeshyGlassButtonFace size={44} tone={tone} kind={active ? 'active' : 'normal'} disabled={disabled} glyphTint={glyphTint} glyph={glyph} badge={badge} />;
}

/** Le verre DENSE du kit, celui des menus du studio (⋯, appui long d'un objet). */
export const STUDIO_MENU_GLASS = meeshyGlassRecipe({ tone: 'theme', density: 'dense' });

export type StudioMenuItem = { readonly id: string; readonly label: string; readonly onSelect: () => void };

/**
 * **LE MENU ⋯ DE LA BARRE HAUTE** — les entrées qui ne décident ni de la
 * scène ni de l'envoi (l'Aperçu ; supprimer une scène vit sur sa vignette,
 * jamais ici, comme iOS `ComposerMoreMenuPolicy`). Aucune entrée
 * ⇒ aucun bouton : un menu vide ne mène à rien (loi 4).
 */
export function StudioMoreMenu({
  lang,
  items,
  disabled = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly items: readonly StudioMenuItem[];
  readonly disabled?: boolean;
}) {
  const { open, setOpen, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown, closeAndFocusButton } = useRovingMenu({
    itemCount: items.length,
  });
  const layer = useLayerPresence(open ? true : null);
  if (items.length === 0) return null;
  const label = translate(lang, 'story.studio.more');
  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-story-studio-more
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className={STUDIO_ROUND_HOST}
        style={STUDIO_ROUND_HOST_STYLE}
      >
        <StudioRoundFace glyph={<DotsMark size={20} />} active={open} disabled={disabled} />
      </button>
      {layer.value !== null ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          {...STUDIO_MENU_GLASS.attributes}
          {...layerMotion(layer.leaving)}
          className={`${STUDIO_MENU_GLASS.className} absolute end-0 top-full z-30 mt-2 flex min-w-48 flex-col overflow-hidden rounded-2xl py-1 shadow-lg`}
        >
          {items.map((item, index) => (
            <button
              key={item.id}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              data-story-menu-item={item.id}
              tabIndex={index === activeIndex ? 0 : -1}
              onClick={() => {
                closeAndFocusButton();
                item.onSelect();
              }}
              className="px-4 text-start text-body focus-visible:outline-2 focus-visible:-outline-offset-2"
              style={{ minHeight: TARGET, color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * **LE TEXTE DU POST, là où était l'œil** (#8413, miroir
 * `MeeshyComposerHost.postTextButton`) — servi seulement sous un POST : une
 * story et un réel n'ont pas de corps. Un point d'accent dit qu'un texte est
 * déjà écrit.
 */
export function StudioPostTextButton({
  lang,
  written,
  onOpen,
  disabled = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly written: boolean;
  readonly onOpen: () => void;
  readonly disabled?: boolean;
}) {
  const label = translate(lang, 'story.studio.postText');
  return (
    <MeeshyGlassButton
      label={label}
      glyph={<Glyph name="file" size={18} />}
      onPress={onOpen}
      size={44}
      tone="theme"
      disabled={disabled}
      className="btn-press"
      badge={written ? <span className="m-2 block size-2 rounded-full" style={{ backgroundColor: 'var(--color-ios-brand)' }} /> : null}
      data={{ 'data-story-post-text': written ? 'written' : 'empty' }}
    />
  );
}

function BoltMark({ size = 16 }: { readonly size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M13 2L4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

/**
 * **LA BASCULE « ANIMÉ »** (#8415, miroir `sceneAnimatedToggle` iOS) — un
 * disque de verre à icône éclair SEULE (lot 6), avant ⋯ ; ACTIF, il prend la
 * couleur de marque pleine (et n'est plus du verre). Elle ouvre ou referme la
 * frise ; la scène garde ses pistes quand on la referme.
 */
export function StudioAnimatedToggle({
  lang,
  active,
  onToggle,
  rebound = '',
  disabled = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly active: boolean;
  readonly onToggle: () => void;
  /** La classe de rebond, tenue par l'hôte : l'éclair change de rail quand la
   * frise s'ouvre, et le rebond doit survivre à ce remontage. */
  readonly rebound?: string;
  readonly disabled?: boolean;
}) {
  const label = translate(lang, 'story.studio.animated');
  return (
    <MeeshyGlassButton
      label={label}
      glyph={<BoltMark size={20} />}
      onPress={onToggle}
      size={44}
      tone="theme"
      disabled={disabled}
      activation={{ toggle: active }}
      className={`btn-press ${rebound}`.trim()}
      data={{ 'data-story-animated': active ? 'on' : 'off' }}
    />
  );
}

/**
 * **LA BORNE D'UNE PLAQUE DU BAS** (#8517) — frise, carrousel d'effets et
 * texte du post — le Cadre et l'édition d'un objet s'ouvrent à droite, depuis
 * le haut, depuis #9140 (`StudioInlinePanel`) : toute la largeur sur un
 * téléphone, 36 rem au plus et centrés au bureau. Sans elle, une plaque s'étirait sur 1264 px et, ses choix posés en
 * une ligne, la scène retombait à 170 px. `mx-auto` centre dans un parent en
 * bloc comme dans la colonne du socle.
 */
export const STUDIO_PLATE = 'mx-auto w-full min-w-0 max-w-xl';

/**
 * **LE « OK » DE L'OUTIL OUVERT** (#8654, #25401, miroir
 * `ComposerPropertiesHeader`) — un outil ouvert prend toute la place : ses
 * réglages et ce « OK », qui le referme et rend la scène complète. Un mot et
 * non un second ✕ : le ✕ de la colonne quitte toute l'édition, lui seul.
 * `probe` garde l'attribut que les témoins et les gates touchent.
 */
export function StudioToolClose({
  lang,
  probe,
  onClose,
  focusOnOpen = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly probe: 'section' | 'frame';
  readonly onClose: () => void;
  /** Le chrome qui portait le focus (la tuile qui a ouvert l'outil) vient de
   * devenir inerte : le focus entre dans l'outil, par son « OK ». Jamais pour
   * l'édition d'un texte, dont la saisie garde le clavier. */
  readonly focusOnOpen?: boolean;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focusOnOpen) ref.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <button
      ref={ref}
      type="button"
      {...{ [`data-story-${probe}-done`]: '' }}
      data-story-tool-close
      onClick={onClose}
      className="btn-press grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full px-2 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ outlineColor: 'var(--color-ios-brand)', color: 'var(--color-ios-brand)' }}
    >
      {translate(lang, 'story.studio.tool.done')}
    </button>
  );
}

/**
 * **LE CHROME QUI CÈDE** (#8654) — un élément du chrome (en-tête, rails,
 * socle) que l'outil ouvert efface : il s'estompe en fondu (coupé sous
 * `prefers-reduced-motion`), ne se touche plus et sort de l'arbre
 * d'accessibilité. Il garde sa place : la scène ne saute pas.
 */
export function chromeFade(visible: boolean): {
  readonly 'data-studio-chrome': 'shown' | 'hidden';
  readonly inert?: boolean;
  readonly 'aria-hidden'?: true;
} {
  return visible ? { 'data-studio-chrome': 'shown' } : { 'data-studio-chrome': 'hidden', inert: true, 'aria-hidden': true };
}
