import type { CSSProperties } from 'react';

import { MEESHY_DELETE_DOT, meeshyDeleteDotFill, meeshyDeleteDotOutset } from './meeshy-delete-dot-recipe';

type HostData = Readonly<Record<`data-${string}`, string | boolean>>;

export type MeeshyDeleteDotProps = HostData & {
  /** Le nom dit, déjà traduit par l'hôte. */
  readonly label: string;
  readonly onPress: () => void;
  /** Où le rond se pose dans la cible de 44 ; centré par défaut. */
  readonly dotTop?: number | undefined;
  readonly dotInsetInlineStart?: number | undefined;
  readonly style?: CSSProperties | undefined;
};

/**
 * **La pastille de suppression (K57)** : une croix sur un rond, au coin de ce
 * qu'elle retire. La cible fait 44 × 44 et l'hôte la pose ; le rond de 14 s'y
 * place où l'hôte le dit. L'hôte décide seul de la confirmation.
 */
export function MeeshyDeleteDot({ label, onPress, dotTop, dotInsetInlineStart, style, ...data }: MeeshyDeleteDotProps) {
  const { diameter, glyph, tapTarget } = MEESHY_DELETE_DOT;
  const centred = meeshyDeleteDotOutset();
  return (
    <button
      type="button"
      {...data}
      data-kit-delete-dot=""
      aria-label={label}
      onClick={onPress}
      className="relative shrink-0 focus-visible:outline-2"
      style={{ width: tapTarget, height: tapTarget, outlineColor: 'var(--color-ios-brand)', ...style }}
    >
      <span
        aria-hidden="true"
        className="absolute grid place-items-center rounded-full text-on-media"
        style={{
          width: diameter,
          height: diameter,
          top: dotTop ?? centred,
          insetInlineStart: dotInsetInlineStart ?? centred,
          backgroundColor: meeshyDeleteDotFill(),
        }}
      >
        <svg viewBox="0 0 256 256" width={glyph} height={glyph} fill="currentColor" aria-hidden="true">
          <path d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z" />
        </svg>
      </span>
    </button>
  );
}
