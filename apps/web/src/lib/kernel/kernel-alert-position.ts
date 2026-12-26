import type { SharedLocationFix } from '../shared-locations/shared-location-sending';
import type { SharedLocationFixSource } from '../shared-locations/shared-location-sharing';

/** Plus vieille, elle ne dit plus où est l'appareil. */
export const ALERT_POSITION_FRESH_MS = 5 * 60_000;

/**
 * La position d'un essai du Kernel (#26500), pour le courriel d'alerte seul. Elle vit en mémoire : ni disque, ni journal.
 * Un essai ne l'attend jamais et ne demande jamais l'autorisation ; seul l'interrupteur des réglages la demande.
 */
export type KernelAlertPositionSource = {
  /** Ce qu'un essai emporte : la dernière mesure si elle est encore récente, sinon rien. */
  known(): SharedLocationFix | null;
  /** Mesure à l'avance, si le navigateur l'a déjà autorisée. */
  prepare(): Promise<void>;
  /** L'interrupteur s'allume : l'autorisation se demande ici, et ici seulement. */
  authorize(): Promise<boolean>;
  isRefused(): Promise<boolean>;
  /** Réglage éteint, Kernel quitté : plus rien en mémoire, une mesure en route comprise. */
  forget(): void;
};

export const NO_ALERT_POSITION: KernelAlertPositionSource = { known: () => null, prepare: async () => undefined, authorize: async () => false, isRefused: async () => false, forget: () => undefined };

const browserPermission = async (): Promise<PermissionState | null> => {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state;
  } catch {
    return null;
  }
};

export function createKernelAlertPosition(params: { readonly fixes: Pick<SharedLocationFixSource, 'isGranted' | 'currentFix'>; readonly permission?: () => Promise<PermissionState | null>; readonly now?: () => number }): KernelAlertPositionSource {
  const { fixes, permission = browserPermission, now = Date.now } = params;
  let last: { readonly fix: SharedLocationFix; readonly at: number } | null = null;
  let life = 0;
  const forget = (): void => {
    life += 1;
    last = null;
  };
  const measure = async () => {
    const asked = life;
    const reading = await fixes.currentFix();
    if (reading.kind === 'denied') forget();
    else if (reading.kind === 'fix' && asked === life) last = { fix: reading.fix, at: now() };
    return reading.kind;
  };
  return {
    known: () => (last !== null && now() - last.at <= ALERT_POSITION_FRESH_MS ? last.fix : null),
    async prepare() {
      const asked = life;
      if (!(await fixes.isGranted())) return forget();
      if (asked === life) await measure();
    },
    async authorize() {
      const read = await measure();
      return read === 'fix' || (read === 'unavailable' && (await fixes.isGranted()));
    },
    isRefused: async () => (await permission()) === 'denied',
    forget,
  };
}
