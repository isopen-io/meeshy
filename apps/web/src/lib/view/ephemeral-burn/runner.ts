import {
  ephemeralBurnFrontDirection,
  ephemeralBurnWind,
  type EphemeralBurnSide,
} from '@meeshy/shared/utils/ephemeral-burn';

/**
 * LA BOUCLE D'UNE COMBUSTION (#17941) — choisit le moteur, mène les images,
 * s'arrête à la fin.
 *
 *   · `none`   — « Réduire les animations » : aucun contexte n'est créé, la
 *                feuille joue le fondu ;
 *   · `css`    — WebGL2 manque ou n'a pas compilé : les keyframes de
 *                `thread-protection.css` jouent ;
 *   · `webgl2` — le fragment brûle la bulle redessinée.
 *
 * Le temps est celui de l'HORLOGE, pas celui des images peintes : la minuterie
 * qui retire la rangée (`useEphemeralDestruction`) court en temps réel, et une
 * combustion qui prendrait du retard serait coupée avant ses cendres. Hors
 * écran, aucune image n'est demandée ; au retour, le feu reprend où l'horloge
 * en est.
 *
 * Le SENS du front est figé à l'allumage (la loi : un vent qui change de signe
 * ne fait pas renaître des lettres brûlées) ; la DÉRIVE suit le vent en direct.
 */

export type BurnFrame = { readonly progress: number; readonly front: 1 | -1; readonly drift: number };

export type BurnRenderer = {
  render(frame: BurnFrame): void;
  dispose(): void;
};

export type BurnEnv = {
  readonly reducedMotion: boolean;
  readonly createRenderer: () => BurnRenderer | null;
  readonly raf: (callback: (timestamp: number) => void) => number;
  readonly cancelRaf: (id: number) => void;
  readonly observeVisibility: (onChange: (visible: boolean) => void) => () => void;
  readonly observeWind: (onRaw: (raw: number | null) => void) => (() => void) | null;
  readonly lastWind: () => number | null;
};

export type BurnSpec = { readonly side: EphemeralBurnSide; readonly durationMs: number };

export type BurnBackend = 'webgl2' | 'css' | 'none';

export type BurnController = { readonly backend: BurnBackend; dispose(): void };

const inert = (backend: BurnBackend): BurnController => ({ backend, dispose: () => undefined });

export function startEphemeralBurn(spec: BurnSpec, env: BurnEnv): BurnController {
  if (env.reducedMotion) return inert('none');
  const renderer = env.createRenderer();
  if (renderer === null) return inert('css');

  const ignitionWind = ephemeralBurnWind(env.lastWind(), spec.side);
  const front = ephemeralBurnFrontDirection(ignitionWind);
  const duration = Math.max(1, spec.durationMs);
  let drift = ignitionWind;
  let origin: number | null = null;
  let rafId: number | null = null;
  let visible = true;
  let finished = false;
  let disposed = false;

  const request = (): void => {
    if (disposed || finished || !visible || rafId !== null) return;
    rafId = env.raf(onFrame);
  };

  function onFrame(timestamp: number): void {
    rafId = null;
    if (disposed) return;
    origin ??= timestamp;
    const progress = Math.min(1, Math.max(0, (timestamp - origin) / duration));
    renderer?.render({ progress, front, drift });
    if (progress >= 1) finished = true;
    else request();
  }

  const stopWind = env.observeWind((raw) => {
    drift = ephemeralBurnWind(raw, spec.side);
  });

  const stopVisibility = env.observeVisibility((next) => {
    if (disposed || next === visible) return;
    visible = next;
    if (visible) {
      request();
      return;
    }
    if (rafId !== null) env.cancelRaf(rafId);
    rafId = null;
  });

  request();

  return {
    backend: 'webgl2',
    dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId !== null) env.cancelRaf(rafId);
      rafId = null;
      stopVisibility();
      stopWind?.();
      renderer.dispose();
    },
  };
}
