import type { CSSProperties, ReactNode } from 'react';

import { TILE_DRIFT, type BackdropView } from '@/lib/appearance/backdrop-view';

type Drift = { readonly period: number; readonly factor: number } | undefined;

const driftMarks = (drift: Drift): Record<string, string> =>
  drift === undefined ? {} : { 'data-drift': '' };

const driftVars = (drift: Drift): Record<string, string> =>
  drift === undefined ? {} : { '--drift-period': `${drift.period}px`, '--drift-factor': String(drift.factor) };

/**
 * **UN MODÈLE PEINT SOUS LE FIL** (#10631, profondeur #25916) — la couche du
 * fond, et, quand le modèle porte sa profondeur, une couche composée par
 * plan : la plus lointaine d'abord, la forme ensuite, l'animation par-dessus.
 * Chaque plan qui dérive le déclare (`data-drift`, `--drift-period`,
 * `--drift-factor`) ; c'est le CSS du fil (`thread-scene.css`) qui le fait
 * glisser au défilement, par `translate`, sans script. Ailleurs (aperçu, carte
 * tenue), les plans restent fixes.
 */
export function DesignBackdrop({
  view,
  wallpaper,
  children,
}: {
  readonly view: Extract<BackdropView, { kind: 'design' }>;
  readonly wallpaper?: string;
  readonly children?: ReactNode;
}) {
  const own: Drift = view.driftPeriod === undefined ? undefined : { period: view.driftPeriod, factor: TILE_DRIFT };
  return (
    <div
      className="thread-backdrop"
      data-appearance="design"
      {...(wallpaper === undefined ? {} : { 'data-wallpaper': wallpaper })}
      {...(view.flipInRtl ? { 'data-flip-rtl': '' } : {})}
      {...driftMarks(own)}
      aria-hidden
      style={{ backgroundImage: 'none', ...view.style, ...driftVars(own) } as CSSProperties}
    >
      {view.layers?.map((layer, index) => (
        <div key={index} className="thread-backdrop-layer" {...driftMarks(layer.drift)} style={{ ...layer.style, ...driftVars(layer.drift) } as CSSProperties} />
      ))}
      {children}
    </div>
  );
}
