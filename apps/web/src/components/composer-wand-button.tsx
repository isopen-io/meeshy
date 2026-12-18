import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { ComposerHoldDoor } from './composer-hold-door';
import { GlyphSvg } from './glyph';
import { COMPOSER_LINE_GLYPHS } from './glyphs-composer-line';
import { MeeshyBadge } from './kit/meeshy-badge';

/**
 * LA BAGUETTE DU CHAMP (#24424, § E) — jumelle de `ComposerWandButton` (iOS). Un appui ouvre le menu (chargé à la
 * demande, `composer-wand-menu.tsx`), l'appui long réapplique la dernière combinaison ; la pastille compte ce qui est
 * armé.
 */
export function ComposerWandButton({
  count,
  open,
  menuId,
  language,
  onToggle,
  onReapply,
}: {
  readonly count: number;
  readonly open: boolean;
  readonly menuId: string;
  readonly language: InterfaceLanguage;
  readonly onToggle: () => void;
  /** Appui long : la dernière combinaison de la conversation, sans ouvrir le menu (E4) ; absent sans combinaison. */
  readonly onReapply: (() => void) | null;
}) {
  const label = translate(language, 'composer.wand.label');
  return (
    <ComposerHoldDoor
      label={count === 0 ? label : `${label}, ${translate(language, count === 1 ? 'composer.wand.armed.one' : 'composer.wand.armed.other', { count: String(count) })}`}
      onTap={onToggle}
      onHold={onReapply}
      holdHint={translate(language, 'composer.wand.reapply')}
      expanded={open}
      controls={menuId}
      data={{ 'data-composer-wand': String(count), 'data-composer-door': 'wand' }}
    >
      <GlyphSvg glyph={COMPOSER_LINE_GLYPHS.magicWand} size={18} style={{ color: count === 0 ? 'var(--composer-icon)' : 'var(--accent)' }} />
      {count === 0 ? null : (
        <span aria-hidden className="pointer-events-none absolute end-0.5 top-0.5">
          <MeeshyBadge content={{ count }} surface="solid" kind="accent" size={18} />
        </span>
      )}
    </ComposerHoldDoor>
  );
}
