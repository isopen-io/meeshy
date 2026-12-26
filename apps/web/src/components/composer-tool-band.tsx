import { lazy, Suspense, useEffect } from 'react';

import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ConversationOffer } from '@/lib/translation/conversation-offer-port';
import { browserIdle } from '@/lib/view/screen-preload';
import type { ComposerBand as Band } from '@/lib/view/use-composer-band';
import type { ComposerProtection } from '@/lib/view/use-composer-protection';
import type { ComposerWand } from '@/lib/view/use-composer-wand';

import { ComposerBand } from './composer-band';

/** Le menu de la baguette (#24424, § E) et les icônes de ses effets : chargé à la demande, préchargé au repos. */
const loadWandMenu = () => import('./composer-wand-menu');
const ComposerWandMenu = lazy(() => loadWandMenu().then((m) => ({ default: m.ComposerWandMenu })));
/** La rangée d'emojis ne paraît qu'à la demande (sticker de droite) : chargée à la demande, préchargée au repos. */
const loadEmojiRail = () => import('./composer-emoji-rail');
const ComposerEmojiRail = lazy(() => loadEmojiRail().then((m) => ({ default: m.ComposerEmojiRail })));

/**
 * AU-DESSUS DE LA LIGNE (#24424) — le menu de la baguette et la barre d'options de l'éphémère (§ E), l'offre de traduire
 * la conversation (#26427, venue du fil avec ses vues), le rail d'emojis (§ F1) : un seul à la fois (`bandOccupant`),
 * jamais une rangée d'outils permanente.
 */
export function ComposerToolBand({ band, wand, wandMenuId, shield, offer, onOffered, text, language, onEmoji, onMoreEmojis, field }: {
  readonly band: Band;
  readonly wand: ComposerWand;
  readonly wandMenuId: string;
  readonly shield: ComposerProtection;
  readonly offer: ConversationOffer | undefined;
  readonly onOffered: (isOffered: boolean) => void;
  readonly text: string;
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
      }),
    [],
  );
  const { occupant } = band;
  return (
    <>
      <ComposerBand>
        {occupant === 'empty' ? null : occupant === 'translationOffer' ? (
          offer && <offer.Band offer={offer} language={language} returnFocusTo={field} />
        ) : (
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
            ) : (
              <ComposerEmojiRail language={language} onPick={onEmoji} onMore={onMoreEmojis} />
            )}
          </Suspense>
        )}
      </ComposerBand>
      {offer && <offer.Place offer={offer} language={language} text={text} isShown={occupant === 'translationOffer'} onOffered={onOffered} />}
    </>
  );
}
