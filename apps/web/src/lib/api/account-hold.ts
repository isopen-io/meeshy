import { sessionIdentityKey, sessionStore } from './session';

/**
 * **À QUI APPARTIENT UN ENVOI SE DÉCIDE AU GESTE** (#8682) — entre le toucher
 * et le premier octet, une photo se prépare et un module se charge ; lire la
 * session à ce moment-là rangeait le fichier d'Ada sous Bob. Le geste prend le
 * compte tenu, le passe jusqu'au transport, et la prise tombe pour toujours
 * dès que le compte change, même s'il revient : la file du compte rejoue.
 */
export type AccountHold = {
  readonly identity: string | null;
  /** Annulé au départ du compte : les requêtes en vol s'arrêtent. */
  readonly signal: AbortSignal;
  readonly held: () => boolean;
};

export function createAccountHolds(params: {
  readonly read: () => string | null;
  readonly subscribe: (listener: () => void) => void;
  readonly onLeft?: (identity: string | null) => void;
}): () => AccountHold {
  const { read, subscribe, onLeft } = params;
  const open = () => {
    const controller = new AbortController();
    const identity = read();
    const hold: AccountHold = { identity, signal: controller.signal, held: () => (current(), !controller.signal.aborted) };
    return { controller, hold };
  };
  let latest = open();
  /* Relu à chaque appel : un abonné prévenu avant celui-ci ne reçoit jamais la prise du compte qui part. */
  const current = (): AccountHold => {
    if (read() !== latest.hold.identity) {
      const gone = latest;
      latest = open();
      gone.controller.abort();
      onLeft?.(gone.hold.identity);
    }
    return latest.hold;
  };
  subscribe(() => void current());
  return current;
}

/** Le compte (ou l'invité) tenu À CET INSTANT — à prendre au geste, avant tout `await`. */
export const holdAccount: () => AccountHold = createAccountHolds({
  read: () => sessionIdentityKey(sessionStore.getState().session),
  subscribe: (listener) => void sessionStore.subscribe(listener),
  /* Un invité n'a pas de `forgetAccountCaches` : ses reprises partent ici, avec sa session. */
  onLeft: (identity) => {
    if (identity?.startsWith('g:') !== true) return;
    void import('./tus-checkpoint').then(({ forgetTusCheckpointsOf }) => forgetTusCheckpointsOf(identity)).catch(() => undefined);
  },
});
