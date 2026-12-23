import { Fragment, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { focusKitRadio, kitRadioKeyTarget } from '@/components/kit/kit-radio-focus';
import { MeeshyChipRow, useMeeshyScrollEdges, type MeeshyChip } from '@/components/kit/meeshy-chip-row';
import { meeshyChipRowStyle } from '@/components/kit/meeshy-chip-row-style';

/**
 * **LA LIGNE D'OPTIONS DE L'ATELIER** (#25965) — la facette ouverte tient sur
 * UNE ligne qui défile (`docs/product/imager-vue-finale.md` § 1.3). Une ligne
 * qui mêle deux familles (l'heure et le titre à côté des éléments, le cadre à
 * côté de l'ornement) les sépare d'un filet, jamais d'un titre.
 *
 * Ouvrir une facette montre d'abord le choix en cours : la ligne se centre sur
 * lui, sans animation, avant la première image — sauf `fromStart` : sa première
 * pièce est l'outil lui-même (la bande d'un extrait), et se lit d'abord.
 */
export type OptionGroup = {
  readonly id: string;
  /** Le nom que lit un lecteur d'écran. */
  readonly label: string;
  readonly mode: 'single' | 'multiple' | 'actions';
  readonly chips: readonly MeeshyChip[];
  readonly selection: readonly string[];
  readonly onTap: (id: string) => void;
};

const STRIP_INSET = 12;

export function OptionStrip({ name, items, fromStart = false }: { readonly name: string; readonly fromStart?: boolean; readonly items: readonly { readonly id: string; readonly node: ReactNode }[] }) {
  const row = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  useMeeshyScrollEdges(row, track, true, items.length);
  useLayoutEffect(() => {
    if (fromStart) return;
    const strip = row.current;
    const current = strip?.querySelector<HTMLElement>('[aria-checked="true"], [data-current]');
    if (strip === null || current === null || current === undefined) return;
    const frame = strip.getBoundingClientRect();
    const target = current.getBoundingClientRect();
    strip.scrollLeft += target.left + target.width / 2 - (frame.left + frame.width / 2);
  }, [name, fromStart]);
  return (
    <div ref={row} data-export-options={name} data-layout="scroll" className="kit-chip-row w-full" style={meeshyChipRowStyle({ size: 'regular', inset: STRIP_INSET })}>
      <div ref={track} className="kit-chip-row__track" style={{ gap: 12 }}>
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {index === 0 ? null : <span aria-hidden="true" className="shrink-0 rounded-full" style={{ width: 1, height: 24, backgroundColor: 'var(--color-edge)' }} />}
            {item.node}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/** Une famille de puces du kit, posée dans la ligne : c'est la ligne qui défile, jamais elle. */
export function OptionChips({ group }: { readonly group: OptionGroup }) {
  return (
    <MeeshyChipRow
      label={group.label}
      chips={group.chips}
      selection={group.selection}
      mode={group.mode}
      layout="wrap"
      surface="theme"
      onChange={(_next, tapped) => group.onTap(tapped)}
      onAction={group.onTap}
      className="shrink-0"
      data={{ 'data-export-group': group.id }}
    />
  );
}

export const chipsItem = (group: OptionGroup): { readonly id: string; readonly node: ReactNode } => ({ id: group.id, node: <OptionChips group={group} /> });

export type OptionTile = {
  readonly id: string;
  readonly label: string;
  readonly pressed: boolean;
  readonly face: ReactNode;
  /** Le mot écrit sous la tuile — absent quand la tuile se lit seule. */
  readonly caption?: string;
  readonly data: Readonly<Record<`data-${string}`, string>>;
};

const TILE_RING: CSSProperties = { outline: '2.5px solid var(--color-ios-ink)', outlineOffset: 2 };

const isRtl = (element: HTMLElement): boolean => typeof getComputedStyle === 'function' && getComputedStyle(element).direction === 'rtl';

/**
 * Des choix qui se VOIENT — une police, une liaison, un visuel. `exclusive` : un
 * seul à la fois (groupe radio, la flèche choisit le voisin) ; sinon chaque
 * tuile s'allume et s'éteint.
 */
export function OptionTiles({ label, exclusive, tiles, onTap }: { readonly label: string; readonly exclusive: boolean; readonly tiles: readonly OptionTile[]; readonly onTap: (id: string) => void }) {
  const chosen = tiles.findIndex((tile) => tile.pressed);
  const stop = chosen === -1 ? 0 : chosen;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = event.target instanceof HTMLElement ? tiles.findIndex((tile) => tile.id === (event.target as HTMLElement).dataset['optionTile']) : -1;
    if (!exclusive || from === -1) return;
    const next = kitRadioKeyTarget({ key: event.key, from, lastIndex: tiles.length - 1, isRtl: isRtl(event.currentTarget) });
    const target = next === null || next === from ? undefined : tiles[next];
    if (next === null || target === undefined) return;
    event.preventDefault();
    focusKitRadio(event.target as HTMLElement, next);
    onTap(target.id);
  };
  return (
    <div role={exclusive ? 'radiogroup' : 'group'} aria-label={label} onKeyDown={onKeyDown} className="flex shrink-0 items-start gap-3 py-1">
      {tiles.map((tile, index) => (
        <button
          key={tile.id}
          type="button"
          {...(exclusive ? { role: 'radio', 'aria-checked': tile.pressed, tabIndex: index === stop ? 0 : -1 } : { 'aria-pressed': tile.pressed })}
          aria-label={tile.label}
          title={tile.label}
          data-option-tile={tile.id}
          {...tile.data}
          onClick={() => onTap(tile.id)}
          className="flex shrink-0 flex-col items-center gap-1 rounded-field transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none"
          style={{ minWidth: 52 }}
        >
          <span aria-hidden="true" className="grid place-items-center rounded-field" style={tile.pressed ? TILE_RING : undefined}>
            {tile.face}
          </span>
          {tile.caption === undefined ? null : (
            <span aria-hidden="true" className="max-w-20 truncate text-mini" style={{ color: 'var(--color-ios-ink)', fontWeight: tile.pressed ? 700 : 500 }}>
              {tile.caption}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
