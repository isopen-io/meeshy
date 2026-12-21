import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { safeAreaInsets } from '@/lib/view/safe-area';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { usePopsOn } from '@/lib/view/use-pops';
import { viewerMenuInlineShift, viewerMenuShift } from '@/lib/view/viewer-menu-placement';

import { Glyph, GlyphSvg } from './glyph';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import { VIEWER_GLASS, type ViewerProbe } from './viewer-chrome';

/**
 * **LE MENU « … » ET LA TRAÎNÉE D'ÉMOJIS DES VISIONNEUSES** (#8879) — deux
 * surfaces qui s'OUVRENT depuis le chrome, extraites de leurs deux jumelles :
 * le menu d'options du lecteur de stories (`story-options-menu.tsx`) et la
 * traînée de réactions de la visionneuse de médias (`viewer-media-actions.tsx`).
 * iOS range l'enregistrement de la galerie DANS son menu « … » (#6145,
 * `ConversationMediaGalleryView+Menu.swift`) comme la story : un même geste,
 * une même place.
 */

export type ViewerMenuItem = {
  readonly key: string;
  readonly label: string;
  readonly glyph: ReactNode;
  /** Absente ⇒ l'entrée n'existe pas ; aucune entrée ⇒ aucun menu (loi 4). */
  readonly onSelect?: (() => void) | undefined;
  readonly destructive?: boolean;
  /** Présent ⇒ l'entrée est un CHOIX parmi d'autres (`menuitemradio`), coché ou non. */
  readonly checked?: boolean | undefined;
  /** Le nom du groupe de choix : les entrées voisines du même nom partagent un `role="group"`. */
  readonly group?: string | undefined;
  /** Le groupe se pose en RANGÉE de puces (plateau court) : mêmes rôles, même `aria-checked`. */
  readonly row?: boolean | undefined;
  /** La section de l'entrée (lecture, fabrication, action — iOS) : un filet sépare deux sections voisines. */
  readonly section?: string | undefined;
};

type MenuSection = { readonly group: string | undefined; readonly items: readonly ViewerMenuItem[] };

const sectionsOf = (items: readonly ViewerMenuItem[]): readonly MenuSection[] =>
  items.reduce<readonly MenuSection[]>((sections, item) => {
    const last = sections[sections.length - 1];
    if (last !== undefined && item.group !== undefined && last.group === item.group) return [...sections.slice(0, -1), { group: last.group, items: [...last.items, item] }];
    return [...sections, { group: item.group, items: [item] }];
  }, []);

const opensSection = (sections: readonly MenuSection[], index: number): boolean => {
  const before = sections[index - 1]?.items.at(-1)?.section;
  const after = sections[index]?.items[0]?.section;
  return before !== undefined && after !== undefined && before !== after;
};

/** `below` : sous le bouton, aligné sur son bord de fin (barre haute). `beside` : du côté de la scène, aligné sur le bas du bouton (colonne d'actions). */
export type ViewerMenuPlacement = 'below' | 'beside';

const MENU_PLACED: Readonly<Record<ViewerMenuPlacement, { readonly className: string; readonly shift: string }>> = {
  below: { className: 'end-0 top-full mt-1', shift: '0 -4px' },
  beside: { className: 'end-full bottom-0 me-2', shift: '4px 0' },
};

export function ViewerMenu({
  label,
  items,
  onOpenChange,
  probe,
  placement = 'below',
  badge,
  busy = false,
}: {
  readonly label: string;
  readonly items: readonly ViewerMenuItem[];
  readonly probe?: ViewerProbe;
  readonly placement?: ViewerMenuPlacement;
  /** Une capsule posée sur le disque (la vitesse choisie), `aria-hidden`. */
  readonly badge?: string | null | undefined;
  /** Un geste choisi ici travaille encore : le disque le dit, les autres entrées restent atteignables. */
  readonly busy?: boolean | undefined;
  /** L'hôte met sa lecture en pause tant que le menu est ouvert. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const pops = usePopsOn(badge ?? null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const change = (next: boolean): void => {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  };

  /* LE MENU OUVERT EST LA COUCHE DU DESSUS (#18326) : le retour Android et
     Précédent le referment seul, la visionneuse dessous reste ouverte. */
  useBackDismiss(() => change(false), { active: open });

  useLayoutEffect(() => {
    if (!open) return;
    /* ÉCHAP FERME LE MENU, ET LUI SEUL — écouté en CAPTURE et arrêté : sans
       cela, la même touche remontait à la visionneuse, qui se refermait sous
       le menu qu'on voulait seulement quitter. Posé dans le commit qui ouvre
       le menu (#6319) : aucune image ne le montre sans que la touche lui
       appartienne. */
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      change(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      change(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const menu = useLayerPresence(open ? true : null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [shift, setShift] = useState({ block: 0, inline: 0, rtl: false });
  /* IL TIENT DANS LA FENÊTRE (#21530) — mesuré sans la transformation d'entrée : la boîte du bouton et la hauteur posée. */
  useLayoutEffect(() => {
    const box = menuRef.current;
    const button = buttonRef.current;
    if (!open || box === null || button === null) return;
    const anchor = button.getBoundingClientRect();
    const height = box.offsetHeight;
    const top = placement === 'beside' ? anchor.bottom - height : anchor.bottom + 4;
    const insets = safeAreaInsets();
    const rtl = button.closest('[dir]')?.getAttribute('dir') === 'rtl';
    const width = box.offsetWidth;
    const left = rtl ? anchor.left : anchor.right - width;
    setShift({
      block: viewerMenuShift({ top, bottom: top + height, viewportHeight: window.innerHeight, insetTop: insets.top, insetBottom: insets.bottom }),
      inline: placement === 'below' ? viewerMenuInlineShift({ left, right: left + width, viewportWidth: window.innerWidth }) : 0,
      rtl,
    });
  }, [open, placement, items.length]);
  const shown = items.filter((item) => item.onSelect !== undefined);
  if (shown.length === 0) return null;
  const blockShifted: CSSProperties = shift.block === 0 ? {} : placement === 'beside' ? { bottom: `${-shift.block}px` } : { top: `calc(100% + ${shift.block}px)` };
  const inlineShifted: CSSProperties = shift.inline === 0 ? {} : shift.rtl ? { left: `${shift.inline}px` } : { right: `${-shift.inline}px` };
  const shifted: CSSProperties = { ...blockShifted, ...inlineShifted };

  return (
    <div ref={rootRef} className="pointer-events-auto relative shrink-0" onPointerDown={(event) => event.stopPropagation()}>
      <button
        ref={buttonRef}
        type="button"
        {...probe}
        data-viewer-menu-button=""
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        {...(busy ? { 'aria-busy': true } : {})}
        onClick={(event) => {
          event.stopPropagation();
          change(!open);
        }}
        className="grid size-11 place-items-center rounded-full"
      >
        <span key={pops} className={`${VIEWER_GLASS} viewer-disc relative grid place-items-center rounded-full${pops === 0 ? '' : ' viewer-disc-pop'}`} {...(busy ? { style: { opacity: 0.5 } } : {})}>
          <GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={18} />
          {badge === undefined || badge === null ? null : (
            <span
              data-viewer-badge=""
              aria-hidden="true"
              className="absolute -top-1 -start-1 rounded-menu px-1 text-mini font-semibold leading-tight tabular-nums text-ios-on-brand"
              style={{ background: 'var(--accent, var(--color-ios-brand))' }}
            >
              {badge}
            </span>
          )}
        </span>
      </button>
      {menu.value !== null ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          data-viewer-menu=""
          className={`viewer-menu absolute z-50 grid min-w-48 rounded-card py-1 shadow-cast ${MENU_PLACED[placement].className}`}
          {...layerMotion(menu.leaving, {
            ...shifted,
            backgroundColor: 'var(--color-ios-card)',
            border: '1px solid var(--color-edge)',
            colorScheme: 'light dark',
            '--layer-shift': MENU_PLACED[placement].shift,
          } as CSSProperties)}
        >
          {sectionsOf(shown).map((section, index, sections) => {
            const row = section.group !== undefined && section.items.every((item) => item.row === true);
            const entries = section.items.map((item) => {
              const base = {
                type: 'button' as const,
                role: item.checked === undefined ? 'menuitem' : 'menuitemradio',
                ...(item.checked === undefined ? {} : { 'aria-checked': item.checked }),
                'data-viewer-menu-item': item.key,
                ...(item.destructive === true ? { 'data-destructive': 'true' } : {}),
                onClick: (event: { stopPropagation: () => void }) => {
                  event.stopPropagation();
                  change(false);
                  item.onSelect?.();
                },
              };
              if (row) {
                return (
                  <button key={item.key} {...base} className={`viewer-menu-chip grid size-11 place-items-center rounded-full text-mini tabular-nums ${item.checked === true ? 'font-semibold' : 'font-medium'}`}>
                    {item.label}
                  </button>
                );
              }
              return (
                <button
                  key={item.key}
                  {...base}
                  className={`flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-start text-title ${item.checked === true ? 'font-semibold' : 'font-medium'}`}
                  style={{ color: item.destructive === true ? 'var(--color-error)' : 'var(--color-ios-ink)' }}
                >
                  {item.checked !== undefined && item.glyph === null ? (
                    <span aria-hidden="true" data-viewer-menu-check={item.checked ? 'true' : 'false'} className="grid size-4 place-items-center">
                      {item.checked ? <Glyph name="check" size={16} /> : null}
                    </span>
                  ) : item.glyph === null ? null : (
                    <span aria-hidden="true" className="grid place-items-center" style={{ color: item.destructive === true ? 'inherit' : 'var(--color-ios-ink-2)' }}>
                      {item.glyph}
                    </span>
                  )}
                  {item.label}
                </button>
              );
            });
            const rule = opensSection(sections, index) ? (
              <div key={`rule:${section.items[0]?.key ?? index}`} aria-hidden="true" data-viewer-menu-separator="" className="mx-3 my-1 h-px" style={{ backgroundColor: 'var(--color-edge)' }} />
            ) : null;
            return section.group === undefined ? (
              [rule, ...entries]
            ) : (
              [
                rule,
                <div key={`group:${section.group}`} role="group" aria-label={section.group} {...(row ? { 'data-viewer-menu-row': '' } : {})} className={row ? 'flex justify-between px-1' : 'grid'}>
                  {entries}
                </div>,
              ]
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function ViewerReactionTray({
  label,
  reactions,
  mine,
  labelOf,
  onPick,
  leaving = false,
}: {
  readonly label: string;
  readonly reactions: readonly string[];
  /** Les émojis que le lecteur a déjà posés — `aria-pressed`. */
  readonly mine: readonly string[];
  /** Le nom accessible de chaque émoji (« Réagir avec ❤️ »), traduit par l'hôte. */
  readonly labelOf: (emoji: string) => string;
  readonly onPick: (emoji: string) => void;
  /** La traînée sort : inerte, en fondu (`useLayerPresence` de l'hôte). */
  readonly leaving?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-viewer-reactions=""
      {...layerMotion(leaving, { '--layer-scale': '0.85', '--layer-shift': '0 0' } as CSSProperties)}
      className={`${VIEWER_GLASS} flex max-w-[85vw] gap-1 overflow-x-auto rounded-full px-1`}
      onPointerDown={(event) => event.stopPropagation()}
      onPointerUp={(event) => event.stopPropagation()}
    >
      {reactions.map((emoji) => (
        <button
          key={emoji}
          type="button"
          data-viewer-reaction={emoji}
          aria-label={labelOf(emoji)}
          aria-pressed={mine.includes(emoji)}
          onClick={(event) => {
            event.stopPropagation();
            onPick(emoji);
          }}
          className="grid size-11 place-items-center rounded-full text-2xl"
        >
          <span aria-hidden="true">{emoji}</span>
        </button>
      ))}
    </div>
  );
}
