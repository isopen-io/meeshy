import { Fragment, useEffect, useId, useLayoutEffect, useRef } from 'react';

import {
  WAND_APPEARANCES,
  WAND_CONTINUOUS,
  WAND_PROTECTIONS,
  comboContains,
  comboGlyph,
  type WandCombo,
  type WandEffect,
  type WandEffectId,
  type WandPage,
  type WandRow,
} from '@/lib/send/composer-wand';
import { translate } from '@/lib/i18n-catalog';
import { findFocusableIndex, useRovingMenu } from '@/lib/view/roving-menu';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { ComposerEphemeralRail } from './composer-ephemeral-rail';
import { COMPOSER_WAND_GLYPHS } from './glyphs-composer-wand';
import { Glyph, GlyphSvg } from './glyph';
import { MeeshyGlass } from './kit/meeshy-glass-tone';

/**
 * LE MENU DE LA BAGUETTE (#24424, § E de `docs/product/barre-de-saisie-une-ligne/README.md`) — jumelle de
 * `ComposerWandMenuPanel` (iOS) ; la baguette elle-même est `composer-wand-button.tsx`. Ce module se charge à la
 * demande (`lazy()`), avec les icônes de ses effets : la ligne au repos ne les montre pas. La loi (`composer-wand.ts`) décide des lignes ; ce fichier ne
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

/** Ce qu'une ligne reçoit du menu à focus itinérant (`useRovingMenu`) : un seul arrêt de tabulation, les flèches. */
type RovingItem = {
  readonly ref: (element: HTMLElement | null) => void;
  readonly tabIndex: 0 | -1;
  readonly onFocus: () => void;
};

type ItemRow = Exclude<WandRow, { readonly kind: 'header' }>;

function WandRowButton({
  row,
  item,
  language,
  onRow,
}: {
  readonly row: ItemRow;
  readonly item: RovingItem;
  readonly language: InterfaceLanguage;
  readonly onRow: (row: WandRow) => void;
}) {
  const base = 'flex min-h-11 w-full items-center gap-3 rounded-[12px] px-3 text-start text-body transition-colors active:opacity-80 disabled:cursor-not-allowed disabled:opacity-60';
  switch (row.kind) {
    case 'toggle': {
      const anchor = PROTECTION_ANCHORS[row.effect.id];
      return (
        <button
          {...item}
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
          <GlyphSvg glyph={COMPOSER_WAND_GLYPHS[row.effect.glyph]} size={18} style={{ color: row.checked ? 'var(--accent)' : 'var(--composer-icon)' }} />
          <span className="min-w-0 flex-1 truncate">{effectLabel(language, row.effect)}</span>
          {row.checked ? <Glyph name="check" size={16} className="shrink-0" /> : null}
        </button>
      );
    }
    case 'submenu':
      return (
        <button {...item} type="button" role="menuitem" aria-haspopup="menu" onClick={() => onRow(row)} data-wand-page={row.page} className={base} style={{ color: 'var(--color-ios-ink)' }}>
          <span className="min-w-0 flex-1 truncate">{translate(language, PAGE_TITLE_KEYS[row.page])}</span>
          {row.armed > 0 ? (
            <span className="text-[12px] font-semibold" style={{ color: 'var(--accent)' }}>
              {row.armed}
            </span>
          ) : null}
          <GlyphSvg glyph={COMPOSER_WAND_GLYPHS.caretRight} size={14} className="shrink-0 rtl:-scale-x-100" />
        </button>
      );
    case 'back':
      return (
        <button {...item} type="button" role="menuitem" onClick={() => onRow(row)} data-wand-back="" className={base} style={{ color: 'var(--accent)' }}>
          <Glyph name="caretLeft" size={14} className="shrink-0 rtl:-scale-x-100" />
          <span className="font-semibold">{translate(language, 'composer.wand.back')}</span>
        </button>
      );
    case 'recent':
      return (
        <button {...item} type="button" role="menuitem" onClick={() => onRow(row)} data-wand-recent="" className={base} style={{ color: 'var(--color-ios-ink)' }}>
          <GlyphSvg glyph={COMPOSER_WAND_GLYPHS[comboGlyph(row.combo)]} size={18} style={{ color: 'var(--composer-icon)' }} />
          <span className="min-w-0 flex-1 truncate">{comboLabel(language, row.combo)}</span>
        </button>
      );
    case 'clearAll':
      return (
        <button {...item} type="button" role="menuitem" onClick={() => onRow(row)} data-wand-clear-all="" className={base} style={{ color: 'var(--color-error)' }}>
          <span className="font-semibold">{translate(language, 'composer.effects.clearAll')}</span>
        </button>
      );
  }
}

const rowKey = (row: ItemRow, index: number): string =>
  row.kind === 'toggle' ? row.effect.id : row.kind === 'submenu' ? row.page : `${row.kind}-${index}`;

/** Les lignes d'une page, groupées : « Protection » nomme le groupe de ses bascules, le reste se suit. */
type Section = { readonly header: boolean; readonly rows: readonly ItemRow[] };

function sectionsOf(rows: readonly WandRow[]): readonly Section[] {
  const headerAt = rows.findIndex((row) => row.kind === 'header');
  const items = (list: readonly WandRow[]) => list.filter((row): row is ItemRow => row.kind !== 'header');
  if (headerAt === -1) return [{ header: false, rows: items(rows) }];
  const after = rows.slice(headerAt + 1);
  const groupEnd = after.findIndex((row) => row.kind !== 'toggle');
  const grouped = groupEnd === -1 ? after : after.slice(0, groupEnd);
  const rest = groupEnd === -1 ? [] : after.slice(groupEnd);
  return [
    ...(headerAt === 0 ? [] : [{ header: false, rows: items(rows.slice(0, headerAt)) }]),
    { header: true, rows: items(grouped) },
    ...(rest.length === 0 ? [] : [{ header: false, rows: items(rest) }]),
  ];
}

const lockedRow = (row: ItemRow | undefined): boolean => row?.kind === 'toggle' && row.locked;

/**
 * Le menu, posé dans la bande au-dessus du champ (E1), tient le patron ARIA « menu » par `useRovingMenu` : un seul
 * arrêt de tabulation, les flèches, Début et Fin, les lignes verrouillées sautées ; il prend le focus à l'ouverture et
 * à chaque page. Échap, le retour Android et un appui hors de lui (la baguette exceptée) le referment, et le focus
 * revient où `returnFocusTo` le dit.
 */
export function ComposerWandMenu({
  id,
  page,
  rows,
  language,
  onRow,
  onClose,
  trigger,
  returnFocusTo,
  ephemeral = null,
}: {
  readonly id: string;
  readonly page: WandPage;
  readonly rows: readonly WandRow[];
  readonly language: InterfaceLanguage;
  readonly onRow: (row: WandRow) => void;
  readonly onClose: () => void;
  /** La baguette : l'appui qui la touche n'est pas un appui « hors du menu », c'est elle qui le referme. */
  readonly trigger: () => HTMLButtonElement | null;
  readonly returnFocusTo: () => HTMLElement | null;
  /**
   * La barre d'options de l'éphémère, posée sous le menu : un appui sur une durée est un appui DANS le menu, il ne le
   * referme pas. Elle garde son propre clavier — les flèches du menu ne la parcourent pas. Elle ne paraît que menu
   * ouvert (§ E3) : elle voyage dans le chunk du menu, jamais dans celui du fil (revue de #24570, budget de `thread`).
   */
  readonly ephemeral?: { readonly seconds: number | null; readonly onSelect: (seconds: number | null) => void } | null;
}) {
  const headerId = useId();
  const sections = sectionsOf(rows);
  const items = sections.flatMap((section) => section.rows);
  const isDisabledAt = (index: number) => lockedRow(items[index]);
  const roving = useRovingMenu({ itemCount: items.length, isDisabledAt, initialOpen: true, returnFocusTo });
  useLayoutEffect(() => {
    roving.buttonRef.current = trigger();
  });
  const closeHost = useRef(onClose);
  closeHost.current = onClose;
  useEffect(() => {
    if (!roving.open) closeHost.current();
  }, [roving.open]);
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    const first = findFocusableIndex(items.length, -1, 1, isDisabledAt);
    roving.setActiveIndex(first);
    roving.itemRefs.current[first]?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la page seule rend le focus à sa première ligne.
  }, [page]);
  const itemOf = (index: number): RovingItem => ({
    ref: (element) => {
      roving.itemRefs.current[index] = element;
    },
    tabIndex: index === roving.activeIndex ? 0 : -1,
    onFocus: () => roving.setActiveIndex(index),
  });
  const offsets = sections.map((_, at) => sections.slice(0, at).reduce((sum, section) => sum + section.rows.length, 0));
  return (
    <div ref={roving.menuRef} className="contents">
      <div className="contents" onKeyDown={roving.onMenuKeyDown}>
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
          {sections.map((section, at) => {
            const buttons = section.rows.map((row, index) => (
              <WandRowButton key={rowKey(row, index)} row={row} item={itemOf((offsets[at] ?? 0) + index)} language={language} onRow={onRow} />
            ));
            return section.header ? (
              <div key="protection" role="group" aria-labelledby={headerId} className="flex flex-col gap-0.5">
                <span id={headerId} aria-hidden className="px-3 pb-0.5 pt-1 text-[12px] font-semibold" style={{ color: 'var(--color-ios-ink-2)' }}>
                  {translate(language, 'composer.wand.protection')}
                </span>
                {buttons}
              </div>
            ) : (
              <Fragment key={`section-${at}`}>{buttons}</Fragment>
            );
          })}
        </MeeshyGlass>
      </div>
      {ephemeral === null ? null : (
        <ComposerEphemeralRail
          {...(ephemeral.seconds === null ? {} : { ephemeralSeconds: ephemeral.seconds })}
          onSelectEphemeral={(seconds) => ephemeral.onSelect(seconds ?? null)}
        />
      )}
    </div>
  );
}
