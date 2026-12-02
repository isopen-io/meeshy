import { burnWindFromOrientation } from './law';

/**
 * LE VENT DE L'APPAREIL, SANS JAMAIS LE DEMANDER (#17941) — une combustion
 * survient sans geste de l'utilisateur : une demande d'autorisation posée à
 * cet instant serait intrusive. `deviceorientation` est donc ÉCOUTÉ, jamais
 * réclamé. Là où il se sert librement (Chrome Android) ou déjà accordé dans la
 * session (Safari, si le jeu l'a obtenu), il arrive ; ailleurs il se tait et
 * la loi joue le vent par défaut, vers le bord extérieur de la bulle.
 *
 * La source est PARTAGÉE par les rangées d'un fil : la dernière lecture sert
 * au front de la combustion suivante, qui s'allume sans attendre un premier
 * événement.
 */

type OrientationLike = { readonly gamma: number | null };

export type WindWin = {
  addEventListener(type: 'deviceorientation', listener: (event: OrientationLike) => void): void;
  removeEventListener(type: 'deviceorientation', listener: (event: OrientationLike) => void): void;
  readonly DeviceOrientationEvent?: unknown;
};

export type BurnWindSource = {
  /** S'abonne au vent brut ; `null` quand le navigateur n'a pas de capteur. */
  observe(onRaw: (raw: number | null) => void): (() => void) | null;
  /** La dernière lecture, `null` tant que le capteur n'a rien dit. */
  last(): number | null;
};

export function createBurnWindSource(win: WindWin): BurnWindSource {
  let latest: number | null = null;
  return {
    observe(onRaw) {
      if (win.DeviceOrientationEvent === undefined) return null;
      const listener = (event: OrientationLike): void => {
        latest = burnWindFromOrientation(event);
        onRaw(latest);
      };
      win.addEventListener('deviceorientation', listener);
      return () => win.removeEventListener('deviceorientation', listener);
    },
    last: () => latest,
  };
}

let shared: BurnWindSource | null = null;

export function browserBurnWindSource(): BurnWindSource {
  shared ??= createBurnWindSource(window);
  return shared;
}
