import { useEffect, useId, useLayoutEffect, useRef, type MouseEvent } from 'react';

import { translateTranslationSheet } from '@/lib/i18n-translation-sheet-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ComposerTranslationOffer as Offer } from '@/lib/view/use-composer-translation-offer';

import { Glyph } from './glyph';
import { MeeshyButton } from './kit/meeshy-button';

/** Le second toucher d'un double toucher sur « Activer » tombe sur « Annuler », qui vient de prendre sa place. */
const ignoreRepeatedPress = (event: MouseEvent): void => {
  if (event.detail > 1) event.stopPropagation();
};

/**
 * « TOUJOURS TRADUIRE CETTE CONVERSATION · ACTIVER » (#26427) — dans la bande au-dessus du champ, puis « Cette
 * conversation est traduite · Annuler ». Un appui ne retire jamais le focus du champ ; au clavier, il y revient quand
 * la bande s'en va sous lui.
 */
export function ComposerTranslationOffer({ offer, language, returnFocusTo }: { readonly offer: Offer; readonly language: InterfaceLanguage; readonly returnFocusTo: () => HTMLElement | null }) {
  const sentenceId = useId();
  const root = useRef<HTMLDivElement>(null);
  const back = useRef(returnFocusTo);
  back.current = returnFocusTo;
  const { kind, sentence, port } = offer;
  const isOffer = kind === 'offer';

  const isOnKeyboard = (): boolean => root.current?.querySelector(':focus-visible') != null;

  /* « Activer » s'efface sous le doigt du clavier : « Annuler », à la même place, prend le relais. */
  const followsToUndo = useRef(false);
  const activate = (): void => {
    followsToUndo.current = isOnKeyboard();
    port?.activate();
  };
  useEffect(() => {
    if (kind !== 'confirmation' || !followsToUndo.current) return;
    followsToUndo.current = false;
    root.current?.querySelector<HTMLElement>('[data-translation-offer-undo]')?.focus({ preventScroll: true });
  }, [kind]);
  useLayoutEffect(() => {
    const band = root.current;
    return () => {
      if (band?.querySelector(':focus-visible') != null) queueMicrotask(() => back.current()?.focus({ preventScroll: true }));
    };
  }, []);

  return (
    <div
      ref={root}
      data-translation-offer={kind}
      className="mx-2 mt-2 flex items-center gap-2 rounded-[16px] ps-3 pe-1"
      style={{ minHeight: 52, backgroundColor: 'color-mix(in srgb, var(--accent) 6%, var(--color-ios-surface))' }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <Glyph name={isOffer ? 'translate' : 'check'} size={18} style={{ color: 'var(--color-ios-ink-2)' }} />
      <span id={sentenceId} className="min-w-0 flex-1 py-1 text-title font-medium" style={{ color: 'var(--color-ios-ink)', overflowWrap: 'anywhere' }}>
        {sentence}
      </span>
      {isOffer ? (
        <>
          <MeeshyButton
            key="activate"
            title={translateTranslationSheet(language, 'translation_sheet.offer.activate')}
            accessibilityLabel={`${translateTranslationSheet(language, 'translation_sheet.offer.activate')}, ${sentence}`}
            kind="accent"
            size={44}
            tint="var(--accent)"
            tintInk="var(--accent-ink)"
            onPress={activate}
            data={{ 'data-translation-offer-activate': '' }}
          />
          <button type="button" className="btn-icon" data-translation-offer-close="" aria-label={translateTranslationSheet(language, 'translation_sheet.close')} aria-describedby={sentenceId} onClick={port?.close}>
            <Glyph name="x" size={14} style={{ color: 'var(--color-ios-ink-2)' }} />
          </button>
        </>
      ) : (
        <span key="undo" className="contents" onClickCapture={ignoreRepeatedPress}>
          <MeeshyButton
            title={translateTranslationSheet(language, 'translation_sheet.offer.undo')}
            accessibilityLabel={`${translateTranslationSheet(language, 'translation_sheet.offer.undo')}, ${sentence}`}
            kind="text"
            size={44}
            onPress={port?.undo}
            data={{ 'data-translation-offer-undo': '' }}
          />
        </span>
      )}
    </div>
  );
}
