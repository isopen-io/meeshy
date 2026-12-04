import { appelNatifMethode, coqueCourante, type CoqueNative } from '@/lib/native-shell';

/**
 * L'HAPTIQUE DU WEB — UN SITE, UN VOCABULAIRE (#11207).
 *
 * Sept écritures de `navigator.vibrate` vivaient dans sept fichiers (les
 * quatre balayages, le studio de capture, le jeu), chacune avec sa garde et
 * sa durée. Les appelants disent désormais CE QU'ILS ACCOMPAGNENT — un
 * `impact` léger quand un seuil est franchi, `medium` quand un geste aboutit,
 * `success` quand une action est confirmée — et ce module choisit le motif.
 * Ce sont les trois retours qu'iOS nomme (`UIImpactFeedbackGenerator`
 * `.light`/`.medium`, `UINotificationFeedbackGenerator.success`).
 *
 * `navigator.vibrate` n'existe ni sur WebKit iOS ni sur la plupart des
 * bureaux : son absence n'est jamais une erreur, et un moteur qui lève (page
 * en arrière-plan, geste utilisateur manquant) ne casse jamais le geste — on
 * rend `false`.
 *
 * LE POINT D'INJECTION. Dans la coque Capacitor, un plugin natif sait jouer un
 * vrai retour haptique là où le navigateur ne sait que vibrer :
 * `installHapticsDriver` lui passe la main sans qu'aucun appelant ne change.
 * La sonnerie d'appel (`lib/calls/call-tones.ts`) reste à part : elle n'est
 * pas un retour de geste, c'est une alerte qui dure.
 */

/** Durées en millisecondes. Courtes : un geste, pas une alarme. */
export const HAPTIC_CUES = {
  light: [10],
  medium: [20],
  rigid: [30],
  success: [14, 48, 22],
  warning: [24, 40, 24],
} as const satisfies Readonly<Record<string, readonly number[]>>;

export type HapticCue = keyof typeof HAPTIC_CUES;
export type ImpactStrength = Extract<HapticCue, 'light' | 'medium' | 'rigid'>;

/** Ce qui JOUE un retour : la vibration du navigateur par défaut, un plugin natif demain. */
export type HapticsDriver = {
  readonly cue: (name: HapticCue) => boolean;
  readonly pattern: (ms: readonly number[]) => boolean;
};

export type VibrateHost = { readonly vibrate?: (pattern: number | number[]) => boolean };

const vibrateWith = (host: VibrateHost | undefined, ms: readonly number[]): boolean => {
  if (host === undefined || typeof host.vibrate !== 'function') return false;
  try {
    return host.vibrate([...ms]) !== false;
  } catch {
    return false;
  }
};

export const vibrationDriver = (host: VibrateHost | undefined): HapticsDriver => ({
  cue: (name) => vibrateWith(host, HAPTIC_CUES[name]),
  pattern: (ms) => vibrateWith(host, ms),
});

type NativeCue = { readonly method: 'impact' | 'notification'; readonly options: object };

const NATIVE_CUES: Readonly<Record<HapticCue, NativeCue>> = {
  light: { method: 'impact', options: { style: 'LIGHT' } },
  medium: { method: 'impact', options: { style: 'MEDIUM' } },
  rigid: { method: 'impact', options: { style: 'HEAVY' } },
  success: { method: 'notification', options: { type: 'SUCCESS' } },
  warning: { method: 'notification', options: { type: 'WARNING' } },
};

const sendNative = (call: (options: object) => Promise<unknown>, options: object): boolean => {
  try {
    call(options).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
};

/**
 * Le moteur de la coque Capacitor : `Haptics.impact` / `Haptics.notification`
 * quand la coque les déclare, la vibration du navigateur sinon. Un motif libre
 * reste au navigateur : le plugin ne joue qu'un retour nommé.
 */
export const shellHapticsDriver = (coque: CoqueNative | undefined, host: VibrateHost | undefined): HapticsDriver => {
  const fallback = vibrationDriver(host);
  return {
    cue: (name) => {
      const native = NATIVE_CUES[name];
      const call = appelNatifMethode(coque, 'Haptics', native.method);
      return call === null ? fallback.cue(name) : sendNative(call, native.options);
    },
    pattern: fallback.pattern,
  };
};

const browserHost = (): VibrateHost | undefined => (typeof navigator === 'undefined' ? undefined : navigator);

/**
 * Le moteur installé — l'UNIQUE état de ce module, et c'est un registre, pas
 * une donnée : il change au démarrage de la coque, jamais pendant un geste.
 */
const registry: { driver: HapticsDriver | null } = { driver: null };

export function installHapticsDriver(driver: HapticsDriver | null): void {
  registry.driver = driver;
}

const reducedMotion = (): boolean =>
  typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Un hôte EXPLICITE (témoin, appelant qui sait) passe avant tout moteur installé. */
const driverFor = (host: VibrateHost | undefined): HapticsDriver =>
  host !== undefined ? vibrationDriver(host) : (registry.driver ?? shellHapticsDriver(coqueCourante(), browserHost()));

/** `prefers-reduced-motion` : aucune vibration, ni navigateur ni plugin natif. */
export const impact = (strength: ImpactStrength, host?: VibrateHost): boolean =>
  !reducedMotion() && driverFor(host).cue(strength);

export const success = (host?: VibrateHost): boolean => !reducedMotion() && driverFor(host).cue('success');

export const warning = (host?: VibrateHost): boolean => !reducedMotion() && driverFor(host).cue('warning');

/** Un motif libre — réservé aux chorégraphies qui ont le leur (le jeu). */
export const playPattern = (ms: readonly number[], host?: VibrateHost): boolean =>
  !reducedMotion() && driverFor(host).pattern(ms);
