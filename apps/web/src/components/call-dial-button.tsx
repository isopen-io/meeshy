import '@/styles/kit-motion.css';
import '@/styles/call-dial.css';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { CALLS_GLYPHS } from '@/components/glyphs-calls';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import type { CallMedia } from '@/lib/calls/call-store';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';

/**
 * LE RAPPEL D'UNE LIGNE (#21935) — `CallRowDialButton` d'iOS : UN disque de
 * 44 px à l'icône du type d'origine, qui ouvre « Appel vocal » / « Appel
 * vidéo ». Le journal et le pavé le partagent ; occupé, il tourne et se tait.
 */
const BRAND = 'var(--color-ios-brand)';
const MEDIA: readonly CallMedia[] = ['audio', 'video'];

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
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointer = (event: PointerEvent) => {
      if (root.current !== null && event.target instanceof Node && !root.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const entries = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    const at = entries.findIndex((entry) => entry === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    entries[(at + step + entries.length) % entries.length]?.focus();
  };

  const dial = (chosen: CallMedia) => {
    impact('medium');
    setOpen(false);
    onDial(chosen);
  };

  return (
    <span ref={root} className="relative me-3 shrink-0">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        {...(busy === null ? {} : { 'aria-busy': true })}
        {...triggerData}
        onClick={() => setOpen((value) => !value)}
        className="call-press grid size-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        {busy === null ? <MediaGlyph media={media} size={20} /> : <MeeshyProgressRing progress={null} label={null} diameter={20} />}
      </button>
      {open ? (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          className="call-dial-menu absolute end-0 top-full z-50 mt-1 grid min-w-44 origin-top-right overflow-hidden rounded-card py-1 shadow-lg rtl:origin-top-left"
          style={{ backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)' }}
        >
          {MEDIA.map((choice) => (
            <button
              key={choice}
              type="button"
              role="menuitem"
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
