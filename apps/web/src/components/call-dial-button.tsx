import '@/styles/kit-motion.css';
import '@/styles/call-dial.css';
import { useEffect, useLayoutEffect, useState } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { CallMedia } from '@/lib/calls/call-store';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { useRovingMenu } from '@/lib/view/roving-menu';

/**
 * LE RAPPEL D'UNE LIGNE (#21935) — `CallRowDialButton` d'iOS : UN disque de
 * 44 px à l'icône du type d'origine, qui ouvre « Appel vocal » / « Appel
 * vidéo ». Le journal et le pavé le partagent ; occupé, il tourne et se tait.
 */
const BRAND = 'var(--color-ios-brand)';
const MEDIA: readonly CallMedia[] = ['audio', 'video'];
const DISC = 'color-mix(in srgb, var(--color-ios-brand) 12%, transparent)';
const MENU_ESTIMATE = 100;
const BELOW = 'top-full mt-1 origin-top-right rtl:origin-top-left';
const ABOVE = 'bottom-full mb-1 origin-bottom-right rtl:origin-bottom-left';

const scrollsVertically = (element: Element): boolean => {
  const overflow = getComputedStyle(element).overflowY;
  return overflow === 'auto' || overflow === 'scroll';
};

const floorOf = (button: HTMLElement): number => {
  const ancestors = (node: Element | null): readonly Element[] => (node === null ? [] : [node, ...ancestors(node.parentElement)]);
  const scroller = ancestors(button.parentElement).find(scrollsVertically);
  const viewport = globalThis.innerHeight;
  return scroller === undefined ? viewport : Math.min(scroller.getBoundingClientRect().bottom, viewport);
};

function MediaGlyph({ media, size }: { readonly media: CallMedia; readonly size: number }) {
  return media === 'video' ? <GlyphSvg glyph={CALLS_GLYPHS.videoCamera} size={size} /> : <Glyph name="phone" size={size} />;
}

export function CallDialButton({
  language,
  media,
  label,
  onDial,
  busy = null,
  disabled = false,
  triggerData = {},
  itemAttribute = 'data-call-dial',
}: {
  readonly language: InterfaceLanguage;
  readonly media: CallMedia;
  readonly label: string;
  readonly onDial: (media: CallMedia) => void;
  readonly busy?: CallMedia | null;
  readonly disabled?: boolean;
  readonly triggerData?: Readonly<Record<`data-${string}`, string>>;
  readonly itemAttribute?: `data-${string}`;
}) {
  const { open, setOpen, closeAndFocusButton, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({ itemCount: MEDIA.length });

  const [above, setAbove] = useState(false);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled, setOpen]);

  useLayoutEffect(() => {
    const button = buttonRef.current;
    if (!open || button === null) return;
    const height = Math.max(menuRef.current?.getBoundingClientRect().height ?? 0, MENU_ESTIMATE);
    setAbove(button.getBoundingClientRect().bottom + height > floorOf(button));
  }, [open, buttonRef, menuRef]);

  const dial = (chosen: CallMedia) => {
    impact('medium');
    closeAndFocusButton();
    onDial(chosen);
  };

  return (
    <span className="relative me-3 shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        {...(busy === null ? {} : { 'aria-busy': true })}
        {...triggerData}
        onClick={() => setOpen((value) => !value)}
        className="call-press grid size-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
        style={{ color: BRAND, outlineColor: BRAND, backgroundColor: DISC }}
      >
        {busy === null ? <MediaGlyph media={media} size={20} /> : <MeeshyProgressRing progress={null} label={null} diameter={20} />}
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className={`call-dial-menu absolute end-0 z-50 grid min-w-44 overflow-hidden rounded-card py-1 shadow-lg ${above ? ABOVE : BELOW}`}
          style={{ backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)' }}
        >
          {MEDIA.map((choice, index) => (
            <button
              key={choice}
              ref={(element) => {
                itemRefs.current[index] = element;
              }}
              type="button"
              role="menuitem"
              tabIndex={activeIndex === index ? 0 : -1}
              {...{ [itemAttribute]: choice }}
              onClick={() => dial(choice)}
              className="call-press flex min-h-11 items-center gap-3 px-4 text-start text-body focus-visible:outline-2 focus-visible:-outline-offset-2"
              style={{ outlineColor: BRAND }}
            >
              <span aria-hidden="true" style={{ color: BRAND }}>
                <MediaGlyph media={choice} size={18} />
              </span>
              {translate(language, choice === 'video' ? 'call.action.video' : 'call.action.audio')}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
