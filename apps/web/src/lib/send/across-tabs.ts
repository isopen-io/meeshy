import type { DeviceLeases } from './device-records';

/**
 * **UN ENVOI NE SE JOUE QUE DANS UN ONGLET À LA FOIS** (#8682) — la file de
 * l'appareil est à tous les onglets du compte, et le retour du réseau les
 * réveille au même instant. Celui qui prend le verrou joue ; les autres
 * n'attendent pas, ils passent (`false`) et reliront l'appareil plus tard.
 *
 * `navigator.locks` d'abord : rendu par le navigateur dès que l'onglet meurt.
 * Sans lui, un bail rangé à côté des envois. Sans l'un ni l'autre (stockage
 * refusé), il n'y a pas de file partagée : l'onglet joue seul.
 */
export type AcrossTabs = (name: string, play: () => Promise<void>) => Promise<boolean>;

type TabLocks = {
  readonly request: (name: string, options: { readonly mode: 'exclusive'; readonly ifAvailable: true }, callback: (lock: unknown) => Promise<boolean>) => Promise<boolean>;
};

const isTabLocks = (candidate: unknown): candidate is TabLocks =>
  typeof candidate === 'object' && candidate !== null && typeof (candidate as { readonly request?: unknown }).request === 'function';

/** Un onglet en arrière-plan ne se réveille qu'une fois par minute : l'échéance en laisse passer deux. */
export const LEASE_MS = 180_000;
const LEASE_RENEWED_MS = 30_000;

const alone: AcrossTabs = async (_name, play) => {
  await play();
  return true;
};

function byLocks(locks: TabLocks): AcrossTabs {
  return async (name, play) => {
    const turn = { entered: false };
    try {
      return await locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (lock === null) return false;
        turn.entered = true;
        await play();
        return true;
      });
    } catch (error) {
      if (turn.entered) throw error;
      return alone(name, play);
    }
  };
}

function byLeases(leases: DeviceLeases, now: () => number): AcrossTabs {
  return async (name, play) => {
    const holder = `${now()}-${Math.random().toString(36).slice(2)}`;
    const claim = (): Promise<boolean> => leases.claim(name, holder, { now: now(), until: now() + LEASE_MS }).catch(() => true);
    if (!(await claim())) return false;
    const renewing = setInterval(() => void claim(), LEASE_RENEWED_MS);
    try {
      await play();
      return true;
    } finally {
      clearInterval(renewing);
      await leases.release(name, holder).catch(() => undefined);
    }
  };
}

export function acrossTabs({
  locks = typeof navigator === 'undefined' ? undefined : (navigator as { readonly locks?: unknown }).locks,
  leases,
  now = Date.now,
}: {
  readonly locks?: unknown;
  readonly leases?: DeviceLeases;
  readonly now?: () => number;
}): AcrossTabs {
  if (isTabLocks(locks)) return byLocks(locks);
  return leases === undefined ? alone : byLeases(leases, now);
}

/** Un appareil qui ne répond plus ne retient pas l'envoi : passé ce délai, la mémoire suffit. */
const DEVICE_PATIENCE_MS = 5_000;

export function within<T>(work: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), DEVICE_PATIENCE_MS);
    void work
      .catch(() => fallback)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      });
  });
}
