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
export type AcrossTabs = (name: string, play: (turn: Turn) => Promise<void>) => Promise<boolean>;

/**
 * Le tour en cours. `ours` se redemande avant CHAQUE étape : un onglet gelé plus longtemps que son bail se réveille
 * alors qu'un autre a repris l'envoi, et ce qu'il jouerait partirait deux fois. Le tour ainsi perdu rend `false`.
 */
export type Turn = { readonly ours: () => Promise<boolean> };

const keptTurn: Turn = { ours: async () => true };

type TabLocks = {
  readonly request: (name: string, options: { readonly mode: 'exclusive'; readonly ifAvailable: true }, callback: (lock: unknown) => Promise<boolean>) => Promise<boolean>;
};

const isTabLocks = (candidate: unknown): candidate is TabLocks =>
  typeof candidate === 'object' && candidate !== null && typeof (candidate as { readonly request?: unknown }).request === 'function';

/** Un onglet en arrière-plan ne se réveille qu'une fois par minute : l'échéance en laisse passer deux. */
export const LEASE_MS = 180_000;
const LEASE_RENEWED_MS = 30_000;

const alone: AcrossTabs = async (_name, play) => {
  await play(keptTurn);
  return true;
};

function byLocks(locks: TabLocks): AcrossTabs {
  return async (name, play) => {
    const turn = { entered: false };
    try {
      return await locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (lock === null) return false;
        turn.entered = true;
        await play(keptTurn);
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
    const claimed = await leases.claim(name, holder, { now: now(), until: now() + LEASE_MS }).catch(() => null);
    if (claimed === null) return alone(name, play);
    if (!claimed) return false;
    const turn = { lost: false };
    const ours = async (): Promise<boolean> => {
      if (!turn.lost && !(await within(leases.renew(name, holder, now() + LEASE_MS), true))) turn.lost = true;
      return !turn.lost;
    };
    const renewing = setInterval(() => void ours(), LEASE_RENEWED_MS);
    try {
      await play({ ours });
      return !turn.lost;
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
