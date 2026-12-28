import '@/styles/message-translation.css';

import { lazy, Suspense, useEffect, useState, type SyntheticEvent } from 'react';
import { useStore } from 'zustand/react';

import type { TranslatableContent } from '@/lib/feed/content-translation';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { closeTranslationSheet, translationSheetOpener } from '@/lib/translation/sheet-opener';
import { translationMarkOf, translationMarkTap } from '@/lib/view/translation-mark-words';
import { useContentTranslation } from '@/lib/view/use-content-translation';

import { MeeshyTranslationMark } from './kit/meeshy-translation-mark';

const ContentTranslationSheet = lazy(() => import('./content-translation-sheet').then((module) => ({ default: module.ContentTranslationSheet })));

const stop = (event: SyntheticEvent): void => event.stopPropagation();

/**
 * « VOIR EN FRANÇAIS » SOUS UNE PUBLICATION OU UN COMMENTAIRE (#26315) — la
 * marque du kit (K51), et la feuille de traduction (K58) à l'appui long, depuis
 * le menu ou depuis la pilule d'échec. La marque dit aussi ce qu'il advient
 * d'une demande (#26426) : un toucher relance un échec, et ouvre la feuille
 * d'une langue indisponible. `onMedia` : posée sur une image, elle prend
 * l'encre du texte qui l'entoure.
 */
export function ContentTranslation({ content, onMedia = false, className, onSwitch, onSheetOpenChange }: { readonly content: TranslatableContent; readonly onMedia?: boolean; readonly className?: string; readonly onSwitch?: (to: 'original' | 'translation') => void; readonly onSheetOpenChange?: (isOpen: boolean) => void }) {
  const translation = useContentTranslation(content);
  const { action, show } = translation;
  const [isExploring, setExploring] = useState(false);
  const isAskedFor = useStore(translationSheetOpener, ({ target }) => target?.contentId === content.id);

  useEffect(() => {
    /* Deux écrans peuvent montrer ce contenu : le premier prend la demande, l'autre ne la voit plus. */
    if (!isAskedFor || translationSheetOpener.getState().target?.contentId !== content.id) return;
    closeTranslationSheet();
    setExploring(true);
  }, [isAskedFor, content.id]);

  useEffect(() => {
    if (!isExploring) return;
    onSheetOpenChange?.(true);
    return () => onSheetOpenChange?.(false);
  }, [isExploring, onSheetOpenChange]);

  if (action.action === 'none' && !isExploring) return null;
  return (
    <div className={className} data-content-translation={content.id} onClick={stop} onPointerDown={stop} onPointerUp={stop}>
      {action.action === 'none' ? null : (
        <MeeshyTranslationMark
          className={`message-translation${onMedia ? ' translation-on-brand' : ''}`}
          {...translationMarkOf(currentInterfaceLanguage(), action, translation.chosen)}
          onToggle={() => {
            const tap = translationMarkTap(action);
            if (tap.does === 'explore') return setExploring(true);
            if (tap.does !== 'show') return;
            onSwitch?.(tap.language === null ? 'original' : 'translation');
            show(tap.language ?? content.originalLanguage);
          }}
          onExplore={() => setExploring(true)}
        />
      )}
      {isExploring ? (
        <Suspense fallback={null}>
          <ContentTranslationSheet content={content} translation={translation} onDismiss={() => setExploring(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
