import { lazy, Suspense, useEffect, useState } from 'react';

import type { InterfaceLanguage } from '@/lib/interface-language';
import { browserIdle } from '@/lib/view/screen-preload';
import type { ComposerBand as Band } from '@/lib/view/use-composer-band';
import type { ComposerProtection } from '@/lib/view/use-composer-protection';
import type { ComposerTranslationOffer as Offer } from '@/lib/view/use-composer-translation-offer';
import type { ComposerWand } from '@/lib/view/use-composer-wand';

import { ComposerBand } from './composer-band';

/** Le menu de la baguette (#24424, § E) et les icônes de ses effets : chargé à la demande, préchargé au repos. */
const loadWandMenu = () => import('./composer-wand-menu');
const ComposerWandMenu = lazy(() => loadWandMenu().then((m) => ({ default: m.ComposerWandMenu })));
/** La rangée d'emojis ne paraît qu'à la demande (sticker de droite) : chargée à la demande, préchargée au repos. */
const loadEmojiRail = () => import('./composer-emoji-rail');
const ComposerEmojiRail = lazy(() => loadEmojiRail().then((m) => ({ default: m.ComposerEmojiRail })));
/** L'offre de tout traduire (#26427) ne paraît qu'au deuxième geste de traduction : chargée de même. */
const loadTranslationOffer = () => import('./composer-translation-offer');
const ComposerTranslationOffer = lazy(() => loadTranslationOffer().then((m) => ({ default: m.ComposerTranslationOffer })));

/**
 * AU-DESSUS DE LA LIGNE (#24424) — le menu de la baguette et la barre d'options de l'éphémère (§ E), l'offre de traduire
 * la conversation (#26427), le rail d'emojis (§ F1) : un seul à la fois (`bandOccupant`), jamais une rangée d'outils
 * permanente. L'offre se dit au lecteur d'écran par une région qui existe avant elle, sans prendre le focus.
 */
export function ComposerToolBand({ band, wand, wandMenuId, shield, offer, language, onEmoji, onMoreEmojis, field }: {
  readonly band: Band;
  readonly wand: ComposerWand;
  readonly wandMenuId: string;
  readonly shield: ComposerProtection;
  readonly offer: Offer;
  readonly language: InterfaceLanguage;
  readonly onEmoji: (emoji: string) => void;
  readonly onMoreEmojis: () => void;
  readonly field: () => HTMLElement | null;
}) {
  useEffect(
    () =>
      browserIdle(() => {
        void loadWandMenu();
        void loadEmojiRail();
        void loadTranslationOffer();
      }),
    [],
  );
  const { occupant } = band;
  const [voice, setVoice] = useState('');
  return (
    <>
      <ComposerBand>
        {occupant === 'empty' ? null : (
          <Suspense fallback={null}>
            {occupant === 'wand' ? (
              <ComposerWandMenu
                id={wandMenuId}
                page={wand.page}
                rows={wand.rows}
                language={language}
                onRow={wand.onRow}
                onClose={wand.close}
                trigger={band.wandDoor}
                returnFocusTo={band.returnFocusTo}
                ephemeral={wand.optionsBar ? { seconds: shield.shown.ephemeralSeconds, onSelect: wand.setEphemeralSeconds } : null}
              />
            ) : occupant === 'translationOffer' ? (
              <ComposerTranslationOffer offer={offer} language={language} returnFocusTo={field} onSay={setVoice} />
            ) : (
              <ComposerEmojiRail language={language} onPick={onEmoji} onMore={onMoreEmojis} />
            )}
          </Suspense>
        )}
      </ComposerBand>
      {offer.port === undefined ? null : (
        <p role="status" className="sr-only" data-translation-offer-voice="">
          {voice}
        </p>
      )}
    </>
  );
}
