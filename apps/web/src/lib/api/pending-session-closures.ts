import * as z from 'zod/mini';

import type { PreservedSession } from './accounts';
import type { SessionStorage } from './session';

/**
 * LES FERMETURES DE SESSION EN ATTENTE (#21245, audit M2) — miroir de
 * `PendingSessionClosures.swift` (#21244).
 *
 * Quand l'appareil ferme une session qu'il ne garde plus (au-delà des sept
 * sessions gardées, ou un compte quitté sans « rester connecté »), ses jetons
 * ont déjà quitté le coffre : si la fermeture n'atteint pas la passerelle, la
 * session y resterait vivante jusqu'à son échéance. La fermeture est donc
 * NOTÉE — jeton ET origine de l'API — avant d'être envoyée, et ne se solde
 * que sur un succès ou un 401 de cette origine (la session n'y existe plus).
 * Un échec réseau ou une panne la garde : elle se rejoue au retour du réseau
 * et au démarrage, et SEULEMENT face à son origine — jamais un jeton ne part
 * vers une autre passerelle. Une fermeture échue part sans être envoyée : le
 * serveur a déjà fermé la session.
 */

export type ClosureOutcome = { readonly ok: true; readonly status?: number } | { readonly ok: false; readonly status: number };

export type PendingClosure = PreservedSession & { readonly origin: string };

export type PendingSessionClosures = {
  /** Note la fermeture, puis l'envoie. */
  end(session: PreservedSession): Promise<void>;
  /** Rejoue les fermetures notées face à l'origine servie. */
  replay(): Promise<void>;
  /** Les fermetures encore dues, toutes origines confondues. */
  pending(): readonly PendingClosure[];
};

export const PENDING_CLOSURES_KEY = 'meeshy.pending-session-closures';

const closuresSchema = z.array(
  z.object({ token: z.string(), sessionToken: z.string(), expiresAt: z.number(), origin: z.string() }),
);

function read(storage: SessionStorage): readonly PendingClosure[] {
  try {
    const raw = storage.getItem(PENDING_CLOSURES_KEY);
    if (raw === null) return [];
    const parsed = closuresSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function write(storage: SessionStorage, closures: readonly PendingClosure[]): void {
  try {
    if (closures.length === 0) storage.removeItem(PENDING_CLOSURES_KEY);
    else storage.setItem(PENDING_CLOSURES_KEY, JSON.stringify(closures));
  } catch {
    /* Stockage refusé : la fermeture vaut pour cet envoi seulement. */
  }
}

const settles = (outcome: ClosureOutcome): boolean => outcome.ok || outcome.status === 401;

export function createPendingSessionClosures({
  storage,
  origin,
  now,
  close,
}: {
  readonly storage: SessionStorage;
  /** L'origine de l'API servie — la seule vers laquelle une fermeture part. */
  readonly origin: string;
  readonly now: () => number;
  /** Envoie `POST /auth/logout` avec les jetons de la session à fermer. */
  readonly close: (session: PreservedSession) => Promise<ClosureOutcome>;
}): PendingSessionClosures {
  const inFlight = new Set<string>();

  const settle = (token: string): void => write(storage, read(storage).filter((closure) => closure.token !== token));

  const send = async (closure: PendingClosure): Promise<void> => {
    if (inFlight.has(closure.token)) return;
    inFlight.add(closure.token);
    try {
      const { token, sessionToken, expiresAt } = closure;
      const outcome = await close({ token, sessionToken, expiresAt }).catch((): ClosureOutcome => ({ ok: false, status: 0 }));
      if (settles(outcome)) settle(token);
    } finally {
      inFlight.delete(closure.token);
    }
  };

  const dropLapsed = (): readonly PendingClosure[] => {
    const all = read(storage);
    const live = all.filter((closure) => closure.expiresAt > now());
    if (live.length !== all.length) write(storage, live);
    return live;
  };

  return {
    end: async (session) => {
      if (session.expiresAt <= now()) return;
      const closure: PendingClosure = { ...session, origin };
      write(storage, [...read(storage).filter((entry) => entry.token !== session.token), closure]);
      await send(closure);
    },
    replay: async () => {
      await Promise.all(dropLapsed().filter((closure) => closure.origin === origin).map(send));
    },
    pending: () => read(storage),
  };
}
