import { useRef } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { translate } from '@/lib/i18n-catalog';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useRovingMenu } from '@/lib/view/roving-menu';

/**
 * **LE « ⋯ » DE L'ATELIER** (#25965) — ce qui ne règle pas la carte montrée :
 * tous les styles, et le format par défaut quand celui-ci s'en écarte.
 *
 * Le menu se rend DANS la feuille, pas dans `document.body` : la feuille est un
 * `<dialog>` modal, tout ce qui est hors de lui est inerte.
 */
export function ImagerMenu({ language, isDefault, onGallery, onDefault }: { readonly language: InterfaceLanguage; readonly isDefault: boolean; readonly onGallery: () => void; readonly onDefault: () => void }) {
  const items = [
    { id: 'gallery', probe: { 'data-export-all-styles': '' }, glyph: EXPORT_CARD_GLYPHS.squaresFour, title: translateExportCard(language, 'export.card.gallery.title'), act: onGallery },
    ...(isDefault ? [] : [{ id: 'default', probe: { 'data-export-default': '' }, glyph: EXPORT_CARD_GLYPHS.bookmarkSimple, title: translateExportCard(language, 'export.card.default.save'), act: onDefault }]),
  ];
  const { open, setOpen, closeAndFocusButton, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({ itemCount: items.length });
  const anchor = useRef<HTMLSpanElement>(null);
  const label = translate(language, 'action.more');
  return (
    <span
      className="relative shrink-0"
      ref={(element) => {
        anchor.current = element;
        buttonRef.current = element?.querySelector('button') ?? null;
      }}
    >
      <MeeshyGlassButton
        label={label}
        glyph={<GlyphSvg glyph={THREAD_MENU_GLYPHS.dotsThree} size={20} />}
        tone="theme"
        activation={{ expanded: open, popup: 'menu' }}
        onPress={() => setOpen((value) => !value)}
        data={{ 'data-export-menu': '' }}
      />
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className="absolute end-0 top-full z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-card py-1 shadow-cast"
          style={{ backgroundColor: 'var(--color-ios-card)', border: '1px solid var(--color-edge)' }}
        >
          {items.map((item, index) => (
            <button
              key={item.id}
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              type="button"
              role="menuitem"
              tabIndex={activeIndex === index ? 0 : -1}
              {...item.probe}
              onClick={() => {
                closeAndFocusButton();
                item.act();
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-title font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
              style={{ color: 'var(--color-ios-ink)', minHeight: 44 }}
            >
              <span aria-hidden="true" className="grid place-items-center">
                <GlyphSvg glyph={item.glyph} size={18} />
              </span>
              {item.title}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
