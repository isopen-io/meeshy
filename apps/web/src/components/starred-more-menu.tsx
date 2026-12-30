import { useState } from 'react';
import { createPortal } from 'react-dom';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { placePopover, placePopoverVertical } from '@/lib/view/popover';
import { useRovingMenu } from '@/lib/view/roving-menu';

import { GlyphSvg } from './glyph';
import { STARRED_GLYPHS } from './glyphs-starred';
import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';

const MENU_WIDTH = 220;
const MENU_MARGIN = 8;
const MENU_GAP = 4;
const MENU_ITEM_HEIGHT = 44;
const MENU_PADDING = 8;

export function StarredMoreMenu({ language, onRemoveAll }: { readonly language: InterfaceLanguage; readonly onRemoveAll: () => void }) {
  const [box, setBox] = useState<{ top: number; right: number; width: number }>({ top: 0, right: 0, width: MENU_WIDTH });
  const { open, setOpen, closeAndFocusButton, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({
    itemCount: 1,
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
        activation={{ expanded: open, popup: 'menu' }}
        onPress={() => {
          if (!open) measure();
          setOpen((value) => !value);
        }}
      />
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              onKeyDown={onMenuKeyDown}
              className="fixed z-30 overflow-hidden rounded-card py-1 shadow-cast"
              style={{ top: box.top, right: box.right, width: box.width, backgroundColor: 'var(--color-ios-card)', border: '1px solid var(--color-edge)' }}
            >
              <button
                ref={(element) => {
                  itemRefs.current[0] = element;
                }}
                type="button"
                role="menuitem"
                data-starred-remove-all
                tabIndex={activeIndex === 0 ? 0 : -1}
                onClick={() => {
                  onRemoveAll();
                  closeAndFocusButton();
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-title font-medium"
                style={{ color: 'var(--color-error)', minHeight: MENU_ITEM_HEIGHT }}
              >
                <span aria-hidden="true" className="grid place-items-center">
                  <GlyphSvg glyph={STARRED_GLYPHS.star} size={16} />
                </span>
                {translate(language, 'starred.messages.remove_all')}
              </button>
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
