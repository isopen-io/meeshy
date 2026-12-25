import { useEffect, useId, useLayoutEffect, useRef, type ComponentProps, type MouseEvent } from 'react';
import { useStore } from 'zustand/react';

import type { ConversationTranslationOfferState } from '@meeshy/shared/utils/conversation-translation-offer';

import { translateTranslationSheet } from '@/lib/i18n-translation-sheet-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ConversationOffer } from '@/lib/translation/conversation-offer-port';
import { useTranslationSheetCatalog } from '@/lib/view/translation-sheet-words';

import { Glyph } from './glyph';
import { MeeshyButton } from './kit/meeshy-button';

/** Le second toucher d'un double toucher sur « Activer » tombe sur « Annuler », qui vient de prendre sa place. */
const ignoreRepeatedPress = (event: MouseEvent): void => {
  if (event.detail > 1) event.stopPropagation();
};

const sentenceOf = (kind: ConversationTranslationOfferState['kind'], language: InterfaceLanguage): string =>
  translateTranslationSheet(language, kind === 'offer' ? 'translation_sheet.setting.conversation' : 'translation_sheet.offer.active');

/** Le composeur est-il à l'écran ? Ni réduit à sa bulle (`ThreadComposerFold`), ni mis de côté par une modification (`MessageEditDock`). */
const isOnScreen = (region: HTMLElement | null): boolean =>
  region !== null &&
  region.closest('[data-composer-fold-host]')?.querySelector('[data-composer-unfold]') == null &&
  region.closest<HTMLElement>('[data-composer-aside]')?.style.display !== 'none';

/**
 * LA PLACE DE L'OFFRE DANS LE COMPOSEUR (#26427), posée au premier geste de traduction, donc avant la première phrase :
 * la région où elle s'annonce, sans prendre le focus ; ce qui dit si elle a où se montrer ; ce qui la retire
 * quand on écrit.
 */
export function ConversationOfferPlace({ offer, language, text, isShown, onOffered }: ComponentProps<ConversationOffer['Place']>) {
  const { kind } = useStore(offer.state);
  const hasWords = useTranslationSheetCatalog(language);
  const region = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    offer.placeIs(() => isOnScreen(region.current));
    return () => offer.placeIs(() => false);
  }, [offer]);

  const isOffered = kind !== 'none';
  useEffect(() => {
    if (!isOffered) return undefined;
    onOffered(true);
    return () => onOffered(false);
  }, [isOffered, onOffered]);

  const written = useRef(text);
  useEffect(() => {
    if (written.current === text) return;
    written.current = text;
    offer.tell('typed');
  }, [offer, text]);

  return (
    <p ref={region} role="status" className="sr-only" data-translation-offer-voice="">
      {isShown && isOffered && hasWords ? sentenceOf(kind, language) : ''}
    </p>
  );
}

/**
 * « TOUJOURS TRADUIRE CETTE CONVERSATION · ACTIVER » (#26427) — dans la bande au-dessus du champ, puis « Cette
 * conversation est traduite · Annuler ». Un appui ne retire jamais le focus du champ ; au clavier, il y revient quand
 * la bande s'en va sous lui. Rien ne paraît avant ses phrases.
 */
export function ConversationOfferBand(props: ComponentProps<ConversationOffer['Band']>) {
  const { kind } = useStore(props.offer.state);
  const hasWords = useTranslationSheetCatalog(props.language);
  return hasWords && kind !== 'none' ? <OfferBand {...props} kind={kind} /> : null;
}

function OfferBand({ offer, kind, language, returnFocusTo }: ComponentProps<ConversationOffer['Band']> & { readonly kind: 'offer' | 'confirmation' }) {
  const sentenceId = useId();
  const root = useRef<HTMLDivElement>(null);
  const back = useRef(returnFocusTo);
  back.current = returnFocusTo;
  const isOffer = kind === 'offer';
  const sentence = sentenceOf(kind, language);

  const isOnKeyboard = (): boolean => root.current?.querySelector(':focus-visible') != null;

  /* « Activer » s'efface sous le doigt du clavier : « Annuler », à la même place, prend le relais. */
  const followsToUndo = useRef(false);
  const activate = (): void => {
    followsToUndo.current = isOnKeyboard();
    offer.tell('activate');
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
          <button type="button" className="btn-icon" data-translation-offer-close="" aria-label={translateTranslationSheet(language, 'translation_sheet.close')} aria-describedby={sentenceId} onClick={() => offer.tell('closed')}>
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
            onPress={() => offer.tell('undo')}
            data={{ 'data-translation-offer-undo': '' }}
          />
        </span>
      )}
    </div>
  );
}
