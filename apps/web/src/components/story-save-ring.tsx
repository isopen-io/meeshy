import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { percent, ringAppearance } from '@/lib/stories/save-progress';
import type { StorySaveJobView } from '@/lib/stories/save-store';

import { VIEWER_GLASS } from './viewer-chrome';

const TEXT_SHADOW = '0 1px 2px var(--color-scrim)';

/**
 * **L'ANNEAU D'EXPORT** (#7116) — miroir de `StorySaveProgressRing.swift` :
 * le CHIFFRE et l'ARC dérivent tous deux de `percent`
 * (`lib/stories/save-progress.ts`), jamais un second calcul qui pourrait
 * diverger ; le ton et le balayage viennent de `ringAppearance`.
 *
 * **LE BALAYAGE TOURNE SEUL** (revue #7116) — le premier jet faisait tourner
 * l'anneau ENTIER, chiffre compris : pendant la livraison, « 90 » pivotait
 * sur lui-même. iOS pose un arc indéterminé PAR-DESSUS l'arc de valeur ; ici
 * de même, un segment dans son propre calque. `prefers-reduced-motion` le
 * fige par la règle générale de `styles/app.css`.
 *
 * **PROGRESSION INCONNUE ⇒ `aria-busy`, AUCUN `aria-valuenow`** — un flux
 * sans `Content-Length` (le cas NOMINAL de la route d'export) ne dit pas
 * « 0 % » pendant toute sa durée : il dit « en cours », et le balayage le
 * montre.
 *
 * **NON ANNULABLE ⇒ PAS DE `<button>`** (D-88, loi 4 : jamais de contrôle
 * inerte) — l'anneau reste seul dans sa case 44×44, sans rien à toucher.
 */
const RING_SIZE = 32;
const RING_STROKE = 3;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
/** La part de cercle que le balayage occupe — un segment, pas une valeur. */
const SWEEP_SHARE = 0.25;

function RingArc({ share, color }: { readonly share: number; readonly color: string }) {
  const middle = RING_SIZE / 2;
  return (
    <circle
      cx={middle}
      cy={middle}
      r={RING_RADIUS}
      fill="none"
      stroke={color}
      strokeWidth={RING_STROKE}
      strokeDasharray={RING_CIRCUMFERENCE}
      strokeDashoffset={RING_CIRCUMFERENCE * (1 - share)}
      strokeLinecap="round"
      transform={`rotate(-90 ${middle} ${middle})`}
    />
  );
}

export function SaveProgressRing({
  job,
  onCancel,
  language,
}: {
  readonly job: StorySaveJobView;
  readonly onCancel: (() => void) | undefined;
  readonly language: InterfaceLanguage;
}) {
  const figure = job.progress === null ? null : percent(job.progress);
  const appearance = ringAppearance({ cancellable: job.cancellable, indeterminate: figure === null });
  const color = appearance.tone === 'accent' ? 'var(--ios-indigo-400)' : 'var(--color-on-media-3)';
  const value =
    figure === null
      ? { 'aria-busy': true }
      : { 'aria-valuenow': figure, 'aria-valuetext': translate(language, 'story.save.progress', { percent: String(figure) }) };

  const ring = (
    <span
      data-story-save-ring
      data-story-save-tone={appearance.tone}
      data-story-save-sweeps={appearance.sweeps ? 'true' : 'false'}
      role="progressbar"
      aria-label={translate(language, 'story.action.save')}
      aria-valuemin={0}
      aria-valuemax={100}
      {...value}
      /* LE MÊME VERRE QUE SES VOISINS (`VIEWER_GLASS`, 40) — sans lui, l'anneau
         se posait NU sur la photo : une piste blanche sur un ciel clair ne se
         lit pas, et la face « Enregistrer » changeait de silhouette. */
      {...VIEWER_GLASS.attributes}
      className={`${VIEWER_GLASS.className} relative grid size-10 place-items-center rounded-full`}
    >
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true">
        <circle cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_RADIUS} fill="none" stroke="var(--color-media-hairline)" strokeWidth={RING_STROKE} />
        {figure === null ? null : <RingArc share={figure / 100} color={color} />}
      </svg>
      {appearance.sweeps ? (
        <svg
          data-story-save-sweep
          className="absolute animate-spin"
          width={RING_SIZE}
          height={RING_SIZE}
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          aria-hidden="true"
        >
          <RingArc share={SWEEP_SHARE} color={color} />
        </svg>
      ) : null}
      {figure === null ? null : (
        <span className="absolute text-mini font-semibold tabular-nums" style={{ color: 'var(--color-on-media)', textShadow: TEXT_SHADOW }} aria-hidden="true">
          {figure}
        </span>
      )}
    </span>
  );

  /* LE BOUTON D'ANNULATION EST LE VOISIN DE L'ANNEAU, PAS SON PARENT : les
     enfants d'un `button` sont PRÉSENTATIONNELS (ARIA), et un `progressbar`
     posé dedans perdait son rôle et sa valeur — iOS dit les deux
     (`accessibilityLabel` + `accessibilityValue`, `:758-787`). Le bouton
     couvre la case 44×44 ; l'anneau reste dans l'arbre avec sa valeur. */
  const cancellable = job.cancellable && onCancel !== undefined;
  return (
    <div className="relative grid size-11 place-items-center">
      {ring}
      {cancellable ? (
        <button
          type="button"
          data-story-save-cancel
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={onCancel}
          aria-label={translate(language, 'story.save.cancel')}
          className="pointer-events-auto absolute inset-0 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-media"
        />
      ) : null}
    </div>
  );
}

