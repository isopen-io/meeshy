import { useState } from 'react';

import { recordEmojiUsage, topEmojis } from '@/lib/emoji-usage';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { QUICK_REACTIONS } from '@/lib/view/message-actions';

import { Glyph } from './glyph';

/** Les emojis du rail : les plus utilisés de l'appareil, complétés par les réactions rapides. */
export const EMOJI_RAIL_COUNT = 8;

/**
 * LE RAIL D'EMOJIS DE LA BANDE (#24424, § F1, iOS `ComposerFieldBand`) — au-dessus de la ligne, un toucher ÉCRIT l'emoji
 * au curseur (il ne part pas seul : c'est le texte qui part) ; le (+) fixe, à sa droite (F1), ouvre les emojis en grand.
 *
 * Aucun bouton ne vole le focus du champ (`preventDefault` à l'appui) : le clavier reste ouvert pendant qu'on écrit
 * à coups d'emojis. Les emojis défilent seuls sur un écran étroit ; le (+), hors du défilement, reste au bout.
 */
export function ComposerEmojiRail({
  language,
  onPick,
  onMore,
}: {
  readonly language: InterfaceLanguage;
  readonly onPick: (emoji: string) => void;
  readonly onMore: () => void;
}) {
  const [emojis] = useState(() => topEmojis({ count: EMOJI_RAIL_COUNT, defaults: QUICK_REACTIONS }));
  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <div
      data-composer-emoji-rail=""
      role="group"
      aria-label={translate(language, 'composer.line.emojiRail')}
      className="mx-2 mt-2 flex items-center gap-1 rounded-[16px] px-1"
      style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 6%, var(--color-ios-surface))' }}
    >
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
        {emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-emoji={emoji}
            onPointerDown={keepFocus}
            onClick={() => {
              recordEmojiUsage(emoji);
              onPick(emoji);
            }}
            aria-label={emoji}
            className="grid size-11 shrink-0 place-items-center rounded-[10px] text-[24px] leading-none active:opacity-70"
            style={{ touchAction: 'manipulation', userSelect: 'none' }}
          >
            <span aria-hidden>{emoji}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        data-composer-emoji-more=""
        onPointerDown={keepFocus}
        onClick={onMore}
        aria-haspopup="dialog"
        aria-label={translate(language, 'composer.quickEmoji.more')}
        className="grid size-11 shrink-0 place-items-center rounded-full active:opacity-70"
        style={{ color: 'var(--composer-icon)' }}
      >
        <Glyph name="plus" size={18} />
      </button>
    </div>
  );
}
