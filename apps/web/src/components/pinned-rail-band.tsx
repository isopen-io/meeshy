import { useEffect, useRef, type CSSProperties } from 'react';

import { StoryRail, type StoryRailProps } from '@/components/story-rail';
import { pinnedBandHeight } from '@/lib/lens/pinned-rail';
import { wearsRing } from '@/lib/profile-decor/served-ring';
import { HIDDEN_CHROME_EASE_OUT_MS } from '@/lib/reading-mode/metrics';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';

/**
 * **LA BANDE ÉPINGLÉE A SA RANGÉE, SOUS CELLE DU TITRE** (#24573, directive
 * porteur du 2026-12-18 ; D-260, qui relit D-36).
 *
 * « La barre header où on lit Chats et Feeds avec les boutons à droite doit
 * toujours rester visible. C'est la barre des stories qui doit se réduire. »
 * Le grand rail part avec le contenu ; quand il est sorti du scrollport
 * (`lib/lens/pinned-rail.ts`, les mêmes seuils qu'avant), le rail compact se
 * révèle ICI — une rangée de `pinnedBandHeight`, pleine largeur, collée sous
 * la rangée d'en-tête. Le titre et ses portes ne lui cèdent plus rien : ni
 * leur place, ni leur opacité, ni leur présence dans l'arbre d'accessibilité.
 * Miroir de `PinnedStoryTrailBand`, que `CollapsibleHeaderMetrics` dimensionne
 * par `pinnedBandHeight` et compte dans `pinnedChromeHeight`.
 *
 * Écrite UNE fois pour la liste et pour le fil (#6277) : les deux en-têtes la
 * montent en DERNIER enfant de leur `<header className="relative …">`.
 *
 * - **elle ne pousse rien** : `absolute`, accrochée à `top-full` de l'en-tête,
 *   elle se pose PAR-DESSUS le haut du scrollport. Aucune rangée du contenu ne
 *   change d'`offsetTop` quand elle paraît ou se retire (`check-lens.mjs`), et
 *   ce qui se colle sous l'en-tête descend d'autant par
 *   `--pinned-band-inset`, que l'écran publie depuis le même booléen ;
 * - **elle n'existe que révélée** : démontée au repos, donc ni tabulable ni
 *   lue — aucun anneau fantôme dans l'ordre de tabulation. `useLayerPresence`
 *   la tient montée le temps de sa sortie, et `layerMotion` la rend `inert`
 *   pendant ce temps (#18327) ;
 * - **l'ordre du document est l'ordre lu** : dernière de l'en-tête, elle vient
 *   APRÈS le titre et les portes, comme à l'écran. Le clavier lit la rangée
 *   d'en-tête, puis la bande, puis le contenu ;
 * - **son mouvement est celui des couches du kit** : fondu et léger
 *   déplacement depuis l'en-tête (`translate`, jamais la géométrie — règle 32
 *   de la charte), sur `HIDDEN_CHROME_EASE_OUT_MS`. Sous « Réduire les
 *   animations », la feuille ne joue rien et le retrait est immédiat. iOS
 *   l'anime sur une rampe de défilement continue (`pinnedBandReveal`) ; ici la
 *   bascule reste un booléen à hystérésis, écart assumé (D-260) ;
 * - **le focus** : un utilisateur qui parcourt la bande au clavier puis fait
 *   remonter l'écran ne doit pas voir son focus retomber sur `<body>`.
 *   `onFocusCapture` retient l'auteur focalisé PENDANT que la bande existe ;
 *   l'effet qui suit la bascule `pinned: true → false` reporte le focus sur la
 *   tuile JUMELLE du grand plateau — mais SEULEMENT si le retrait l'a laissé
 *   orphelin : un focus parti ailleurs (la recherche) n'est jamais arraché.
 *
 * Le fond est celui de la page (`--color-ios-surface`) : la bande prolonge
 * l'en-tête, qui n'a pas d'autre surface, et cache le contenu qui défile
 * dessous.
 */
const BAND_MOTION = {
  '--dialog-fade-ms': `${HIDDEN_CHROME_EASE_OUT_MS}ms`,
  '--layer-shift': '0 -6px',
  '--layer-scale': '1',
  backgroundColor: 'var(--color-ios-surface)',
} as CSSProperties;

export function PinnedRailBand({ pinned, railProps }: { readonly pinned: boolean; readonly railProps: StoryRailProps }) {
  const lastFocusedIdRef = useRef<string | null>(null);
  const wasPinnedRef = useRef(pinned);
  const band = useLayerPresence(pinned ? true : null, HIDDEN_CHROME_EASE_OUT_MS);

  useEffect(() => {
    const id = lastFocusedIdRef.current;
    if (wasPinnedRef.current && !pinned && id !== null) {
      lastFocusedIdRef.current = null;
      const actif = document.activeElement;
      const orphelin = actif === null || actif === document.body || actif.closest('[data-rail="pinned"]') !== null;
      if (orphelin) {
        const jumelle = document.querySelector<HTMLElement>(`[data-rail="grande"] [data-story-author="${CSS.escape(id)}"]`);
        jumelle?.focus();
      }
    }
    wasPinnedRef.current = pinned;
  }, [pinned]);

  if (band.value === null) return null;

  return (
    <div
      data-pinned-band
      {...layerMotion(band.leaving, { ...BAND_MOTION, height: pinnedBandHeight(wearsRing(railProps.groups.map((group) => group.author))) })}
      className="absolute inset-x-0 top-full z-20"
      onFocusCapture={(e) => {
        const cible = e.target instanceof Element ? e.target.closest('[data-story-author]') : null;
        lastFocusedIdRef.current = cible?.getAttribute('data-story-author') ?? null;
      }}
    >
      <StoryRail variant="pinned" {...railProps} />
    </div>
  );
}
