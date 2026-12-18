import { useEffect, useRef } from 'react';

import {
  WAND_APPEARANCES,
  WAND_CONTINUOUS,
  WAND_PROTECTIONS,
  comboContains,
  comboGlyph,
  wandGlyph,
  type WandCombo,
  type WandEffect,
  type WandEffectId,
  type WandPage,
  type WandRow,
} from '@/lib/send/composer-wand';
import { translate } from '@/lib/i18n-catalog';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { COMPOSER_LINE_GLYPHS } from './glyphs-composer-line';
import { Glyph, GlyphSvg } from './glyph';
import { ComposerHoldDoor } from './composer-hold-door';
import { MeeshyBadge } from './kit/meeshy-badge';
import { MeeshyGlass } from './kit/meeshy-glass-tone';

/**
 * LA BAGUETTE ET SON MENU (#24424, § E de `docs/product/barre-de-saisie-une-ligne/README.md`) — jumelle de
 * `ComposerWandButton` + `ComposerWandMenuPanel` (iOS). La loi (`composer-wand.ts`) décide des lignes ; ce fichier ne
 * fait que les poser : Protection à cocher, Apparition › et En continu › (un sous-menu avec un retour), Récemment ici ›,
 * Tout effacer. Chaque ligne porte son icône (E2).
 *
 * Les trois protections gardent les ancres des anciennes bascules (`data-composer-ephemeral`, `-blur`, `-view-once`) :
 * les gardes navigateur et les témoins les retrouvent dans le menu.
 */
const PROTECTION_ANCHORS: Partial<Record<WandEffectId, string>> = {
  ephemeral: 'data-composer-ephemeral',
  blurred: 'data-composer-blur',
  viewOnce: 'data-composer-view-once',
};

const PAGE_TITLE_KEYS = {
  appearance: 'composer.wand.appearance',
  continuous: 'composer.wand.continuous',
  recent: 'composer.wand.recent',
} as const;

const effectLabel = (language: InterfaceLanguage, effect: WandEffect): string => translate(language, `composer.wand.effect.${effect.id}`);

/** Ce que dit une combinaison récente : ses effets, dans l'ordre du menu. */
export function comboLabel(language: InterfaceLanguage, combo: WandCombo): string {
  return [...WAND_PROTECTIONS, ...WAND_APPEARANCES, ...WAND_CONTINUOUS]
    .filter((effect) => comboContains(combo, effect))
    .map((effect) => effectLabel(language, effect))
    .join(' · ');
}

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
      <GlyphSvg glyph={COMPOSER_LINE_GLYPHS[wandGlyph]} size={18} style={{ color: count === 0 ? 'var(--composer-icon)' : 'var(--accent)' }} />
      {count === 0 ? null : (
        <span aria-hidden className="pointer-events-none absolute end-0.5 top-0.5">
          <MeeshyBadge content={{ count }} surface="solid" kind="accent" size={18} />
        </span>
      )}
    </ComposerHoldDoor>
  );
}

function WandRowButton({
  row,
  language,
  onRow,
}: {
  readonly row: WandRow;
  readonly language: InterfaceLanguage;
  readonly onRow: (row: WandRow) => void;
}) {
  const base = 'flex min-h-11 w-full items-center gap-3 rounded-[12px] px-3 text-start text-body transition-colors active:opacity-80 disabled:cursor-not-allowed disabled:opacity-60';
  switch (row.kind) {
    case 'header':
      return (
        <p className="px-3 pb-0.5 pt-1 text-[12px] font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(language, 'composer.wand.protection')}
        </p>
      );
    case 'toggle': {
      const anchor = PROTECTION_ANCHORS[row.effect.id];
      return (
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={row.checked}
          disabled={row.locked}
          onClick={() => onRow(row)}
          data-wand-effect={row.effect.id}
          {...(anchor === undefined ? {} : { [anchor]: '' })}
          {...(row.checked ? { 'data-armed': '' } : {})}
          {...(row.locked ? { 'data-imposed': '', 'aria-description': translate(language, 'composer.wand.imposed') } : {})}
          className={base}
          style={{ color: 'var(--color-ios-ink)' }}
        >
          <GlyphSvg glyph={COMPOSER_LINE_GLYPHS[row.effect.glyph]} size={18} style={{ color: row.checked ? 'var(--accent)' : 'var(--composer-icon)' }} />
          <span className="min-w-0 flex-1 truncate">{effectLabel(language, row.effect)}</span>
          {row.checked ? <Glyph name="check" size={16} className="shrink-0" /> : null}
        </button>
      );
    }
    case 'submenu':
      return (
        <button type="button" role="menuitem" aria-haspopup="menu" onClick={() => onRow(row)} data-wand-page={row.page} className={base} style={{ color: 'var(--color-ios-ink)' }}>
          <span className="min-w-0 flex-1 truncate">{translate(language, PAGE_TITLE_KEYS[row.page])}</span>
          {row.armed > 0 ? (
            <span className="text-[12px] font-semibold" style={{ color: 'var(--accent)' }}>
              {row.armed}
            </span>
          ) : null}
          <GlyphSvg glyph={COMPOSER_LINE_GLYPHS.caretRight} size={14} className="shrink-0 rtl:-scale-x-100" />
        </button>
      );
    case 'back':
      return (
        <button type="button" role="menuitem" onClick={() => onRow(row)} data-wand-back="" className={base} style={{ color: 'var(--accent)' }}>
          <Glyph name="caretLeft" size={14} className="shrink-0 rtl:-scale-x-100" />
          <span className="font-semibold">{translate(language, 'composer.wand.back')}</span>
        </button>
      );
    case 'recent':
      return (
        <button type="button" role="menuitem" onClick={() => onRow(row)} data-wand-recent="" className={base} style={{ color: 'var(--color-ios-ink)' }}>
          <GlyphSvg glyph={COMPOSER_LINE_GLYPHS[comboGlyph(row.combo)]} size={18} style={{ color: 'var(--composer-icon)' }} />
          <span className="min-w-0 flex-1 truncate">{comboLabel(language, row.combo)}</span>
        </button>
      );
    case 'clearAll':
      return (
        <button type="button" role="menuitem" onClick={() => onRow(row)} data-wand-clear-all="" className={base} style={{ color: 'var(--color-error)' }}>
          <span className="font-semibold">{translate(language, 'composer.effects.clearAll')}</span>
        </button>
      );
  }
}

const rowKey = (row: WandRow, index: number): string =>
  row.kind === 'toggle' ? row.effect.id : row.kind === 'submenu' ? row.page : `${row.kind}-${index}`;

/**
 * Le menu, posé dans la bande au-dessus du champ (E1). Il prend le focus à l'ouverture et à chaque page, Échap le
 * ferme et rend le focus à la baguette.
 */
export function ComposerWandMenu({
  id,
  page,
  rows,
  language,
  onRow,
  onClose,
}: {
  readonly id: string;
  readonly page: WandPage;
  readonly rows: readonly WandRow[];
  readonly language: InterfaceLanguage;
  readonly onRow: (row: WandRow) => void;
  readonly onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [page]);
  /* Une couche de la pile du retour : Échap et le retour Android la referment, seulement quand elle est au sommet. */
  useBackDismiss(onClose, { escape: true });
  return (
    <div ref={panel} className="contents">
    <MeeshyGlass
      as="div"
      tone="theme"
      tint="card"
      id={id}
      role="menu"
      aria-label={page === 'root' ? translate(language, 'composer.wand.label') : translate(language, PAGE_TITLE_KEYS[page])}
      data-composer-wand-menu={page}
      className="mx-2 mt-2 flex flex-col gap-0.5 rounded-[18px] p-1.5"
      style={{ boxShadow: 'inset 0 0 0 0.5px color-mix(in srgb, var(--accent) 25%, transparent)' }}
    >
      {rows.map((row, index) => (
        <WandRowButton key={rowKey(row, index)} row={row} language={language} onRow={onRow} />
      ))}
    </MeeshyGlass>
    </div>
  );
}
