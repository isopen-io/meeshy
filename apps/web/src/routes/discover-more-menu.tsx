import { useState } from 'react';
import { createPortal } from 'react-dom';

import { GlyphSvg } from '@/components/glyph';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { DISCOVER_TAB_PARAM } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { LAYER_MOTION_MS, layerMotion } from '@/lib/view/dialog-exit';
import { placePopover, placePopoverVertical } from '@/lib/view/popover';
import { useRovingMenu } from '@/lib/view/roving-menu';
import { Link } from '@/routes/route-table';

const MENU_WIDTH = 240;
const MENU_MARGIN = 8;
const MENU_GAP = 4;
const MENU_ITEM_HEIGHT = 44;
const MENU_PADDING = 8;

/**
 * **⋯ DE L'EN-TÊTE DE LA VUE AMIS** (#21983) — miroir du `Menu` de
 * `FriendsPanelSheet` (iOS) : l'action rare, « Personnes bloquées », vit
 * derrière un disque de verre et garde son adresse d'avant (`?onglet=blocked`).
 */
export function DiscoverMoreMenu({ language }: { readonly language: InterfaceLanguage }) {
  const [box, setBox] = useState<{ top: number; right: number; width: number }>({ top: 0, right: 0, width: MENU_WIDTH });
  const { open, leaving, setOpen, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({
    itemCount: 1,
    exitMs: LAYER_MOTION_MS,
    onScroll: () => setOpen(false),
    onResize: () => setOpen(false),
  });

  const measure = () => {
    const anchor = buttonRef.current?.getBoundingClientRect();
    if (anchor === undefined) return;
    const placement = placePopover({ anchorRight: anchor.right, viewportWidth: window.innerWidth, preferredWidth: MENU_WIDTH, margin: MENU_MARGIN });
    const vertical = placePopoverVertical({
      anchorTop: anchor.top,
      anchorBottom: anchor.bottom,
      viewportHeight: window.innerHeight,
      estimatedHeight: MENU_ITEM_HEIGHT + MENU_PADDING,
      gap: MENU_GAP,
      margin: MENU_MARGIN,
    });
    setBox({ top: vertical.top, right: window.innerWidth - anchor.right + placement.right, width: placement.width });
  };

  const label = translate(language, 'action.more');

  return (
    <span
      data-friends-more
      className="shrink-0"
      ref={(element) => {
        buttonRef.current = element?.querySelector('button') ?? null;
      }}
    >
      <MeeshyGlassButton
        label={label}
        tone="theme"
        tint="card"
        glyph={<GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={20} />}
        size={40}
        activation={{ expanded: open, popup: 'menu' }}
        onPress={() => {
          if (!open) measure();
          setOpen((value) => !value);
        }}
      />
      {(open || leaving) && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              data-friends-more-menu
              onKeyDown={onMenuKeyDown}
              className="fixed z-30 overflow-hidden rounded-card py-1 shadow-cast"
              {...layerMotion(leaving, {
                top: box.top,
                right: box.right,
                width: box.width,
                backgroundColor: 'var(--color-ios-card)',
                border: '1px solid var(--color-edge)',
              })}
            >
              <Link
                anchorRef={(element) => {
                  itemRefs.current[0] = element;
                }}
                to="discover"
                search={{ [DISCOVER_TAB_PARAM]: 'blocked' }}
                role="menuitem"
                data-friends-list="blocked"
                data-menu-item
                tabIndex={activeIndex === 0 ? 0 : -1}
                onClick={() => setOpen(false)}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-title font-medium"
                style={{ color: 'var(--color-ios-ink)', minHeight: MENU_ITEM_HEIGHT }}
              >
                <span aria-hidden="true" className="grid place-items-center" style={{ color: 'var(--color-ios-ink-2)' }}>
                  <GlyphSvg glyph={THREAD_MENU_GLYPHS.prohibit} size={16} />
                </span>
                {translate(language, 'friends.toolbar.blocked')}
              </Link>
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
