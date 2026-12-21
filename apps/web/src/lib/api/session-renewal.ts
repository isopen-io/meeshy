import * as authEndpoints from '@meeshy/shared/api/endpoints/auth';

import { safeLocalStorage } from '../storage';

import { apiConfig } from './config';
import type { ApiResult, HttpRequest } from './http';
import { isJwtDue } from './jwt-expiry';
import { isJwtSuperseded, jwtNamesAccount } from './jwt-order';
import { browserLocks, exclusiveOver, renewalLockName, type Exclusive } from './renewal-lock';
import { heldAccountOf, type AuthenticatedSession, type SessionStoreApi } from './session';
import { adoptPersisted, followStorageChange, renewHeldToken, type SharedDisk } from './session-shared';

/**
 * LA SESSION SE RENOUVELLE (#23996, D-250) — le JWT vit 24 heures, la session
 * un an et glisse à chaque renouvellement (`POST /auth/refresh`). Sans ce
 * module, le premier 401 du lendemain fermait une session que la passerelle
 * tenait encore.
 *
 * Miroir d'`AuthManager.refreshSession` (iOS) et de `SessionRefresher`
 * (Android) :
 *
 *  - AVANT la requête, un jeton échu ou proche de l'être est renouvelé
 *    (`ensureFresh`) ;
 *  - APRÈS un 401, UN renouvellement (`renewAfterRefusal`), et c'est le
 *    transport qui rejoue UNE fois ;
 *  - UN SEUL renouvellement en vol, attaché à l'identité : celui qui change de
 *    compte pendant le vol ne reçoit ni le jeton ni le refus d'un autre ;
 *  - SEUL UN REFUS ferme la session (401, 403 d'âge, 404 du compte désactivé) ;
 *    hors ligne, panne ou délai, elle est GARDÉE, sans limite ;
 *  - une passerelle qui RÉPOND au renouvellement par un autre 4xx pendant
 *    qu'elle refuse les requêtes par 401 ne laisse pas une session morte à
 *    l'écran : au troisième renouvellement ainsi répondu, elle se ferme.
 *
 *  - une session NON gardée (`kept: false`, « Rester connecté » décoché) ne se
 *    renouvelle pas : son 401 la ferme, comme avant ce module.
 *
 * L'invité d'un lien (`X-Session-Token`) n'a rien à renouveler.
 */

export type RenewedSession = {
  readonly token: string;
  readonly sessionToken?: string;
  readonly expiresIn: number;
};

export type RenewalRequest = {
  readonly token: string;
  readonly sessionToken?: string;
  /** Le compte propriétaire du jeton présenté. */
  readonly userId: string;
};

export type RenewalCall = (request: RenewalRequest) => Promise<ApiResult<RenewedSession>>;

export type RenewalRefusal = { readonly status: number; readonly code?: string };

/**
 * `renewed` : le compte tient un jeton neuf, la requête se rejoue.
 * `refused` : la passerelle a dit non, la session est fermée.
 * `kept` : aucune réponse qui tranche, la session reste.
 * `abandoned` : l'identité a changé pendant le vol.
 */
export type RenewalOutcome = 'renewed' | 'refused' | 'kept' | 'abandoned';

export type SessionRenewer = {
  isDue(): boolean;
  ensureFresh(): Promise<void>;
  /** `owner` : le compte qui a présenté le jeton, quand l'appelant le connaît.
   * Un autre compte tenu depuis ⇒ `abandoned`, jamais `renewed`. */
  renewAfterRefusal(presentedToken: string, owner?: string | null, replayed?: boolean): Promise<RenewalOutcome | null>;
  storageChanged(): void;
};

/** Une passerelle qui ne répond pas n'est pas rappelée avant CHAQUE requête. */
export const RENEWAL_RETRY_DELAY_MS = 30_000;

const AGE_BELOW_MINIMUM = 'AGE_BELOW_MINIMUM';

/** Trois renouvellements de suite répondus sans trancher, chacun confirmé par
 * un 401 de la passerelle : la session se ferme. */
export const RENEWAL_UNDECIDED_LIMIT = 3;

export const SESSION_TOKEN_SUPERSEDED = 'SESSION_TOKEN_SUPERSEDED';

export const SUPERSEDED_WAIT_MS = 3_000;

export const SUPERSEDED_POLL_MS = 100;

const SUPERSEDED_POLLS = SUPERSEDED_WAIT_MS / SUPERSEDED_POLL_MS;

export function deviceSessionShare(): Promise<{ readonly disk: SharedDisk; readonly shelved: ShelvedSessions }> {
  const disk = { storage: safeLocalStorage(), origin: apiConfig.base };
  return import('./accounts').then(({ createAccountVault }) => {
    const vault = createAccountVault({ storage: disk.storage, now: () => Date.now(), origin: disk.origin });
    return { disk, shelved: { read: (userId) => vault.preserved(userId), write: (userId, session) => vault.restash(userId, session) } };
  });
}

/** La règle d'Android (`SessionRefresher.refuses`) : un 403 sans code d'âge
 * vient d'un intermédiaire, pas de la passerelle qui juge la session. Le 404
 * est celui d'un compte désactivé, que `/auth/refresh` ne trouve plus. */
export function isRenewalRefusal(failure: RenewalRefusal): boolean {
  if (failure.status === 401 || failure.status === 404) return true;
  return failure.status === 403 && failure.code === AGE_BELOW_MINIMUM;
}

/** La passerelle a RÉPONDU sans trancher : un 4xx qui n'est ni un refus, ni
 * une attente (408), ni un débit (429). Une panne, un délai ou l'absence de
 * réseau ne répondent rien. */
function answersWithoutDeciding(failure: RenewalRefusal): boolean {
  if (failure.status < 400 || failure.status >= 500) return false;
  return failure.status !== 408 && failure.status !== 429 && !isRenewalRefusal(failure);
}

/**
 * `POST /auth/refresh` — le jeton voyage dans le CORPS et l'appel part sans
 * crédential de session (`credential: null`) : le transport ne le renouvelle
 * pas, ne le rejoue pas, et son 401 revient ici comme une valeur.
 */
export function refreshCallOver(request: (req: HttpRequest) => Promise<ApiResult<RenewedSession>>): RenewalCall {
  return ({ token, sessionToken }) =>
    request({
      method: 'POST',
      path: authEndpoints.refresh,
      credential: null,
      body: { token, ...(sessionToken === undefined ? {} : { sessionToken }) },
    });
}

/**
 * Le motif que l'écran de connexion explique (`lib/session-end.ts`) après un
 * renouvellement refusé. Un compte supprimé, une activation attendue ou un âge
 * refusé ont leur propre écran : rien à dire de plus.
 */
export function sessionEndReasonOfRefusal(refusal: RenewalRefusal): 'session_expired' | null {
  if (refusal.status === 403 && refusal.code === AGE_BELOW_MINIMUM) return null;
  return refusal.code === 'ACCOUNT_DELETED' || refusal.code === 'ACCOUNT_ACTIVATION_REQUIRED' ? null : 'session_expired';
}

export type ShelvedSession = { readonly token: string; readonly sessionToken: string; readonly expiresAt: number };

export type ShelvedSessions = {
  read(userId: string): ShelvedSession | null;
  write(userId: string, session: ShelvedSession): void;
};

type Flight = { readonly userId: string; readonly token: string; readonly promise: Promise<RenewalOutcome> };

export function createSessionRenewer({
  store,
  disk,
  call,
  onRefused,
  now = () => Date.now(),
  exclusive = exclusiveOver(browserLocks()),
  shelved,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: {
  readonly store: SessionStoreApi;
  readonly disk: SharedDisk;
  readonly call: RenewalCall;
  /** Ferme la session refusée, celle du compte nommé. Jamais appelé pour une
   * identité quittée. */
  readonly onRefused: (refusal: RenewalRefusal, userId: string) => void;
  readonly now?: () => number;
  readonly exclusive?: Exclusive;
  readonly shelved?: ShelvedSessions;
  readonly pause?: (ms: number) => Promise<void>;
}): SessionRenewer {
  let flight: Flight | null = null;
  /** La dernière tentative sans verdict : `answered` porte ce que la
   * passerelle a répondu sans trancher, `counted` dit qu'un 401 l'a déjà
   * confirmée. */
  let unreached: { readonly token: string; readonly until: number; readonly answered: RenewalRefusal | null; readonly counted: boolean } | null = null;
  let undecided: { readonly token: string; readonly count: number } | null = null;

  const held = (): AuthenticatedSession | null => heldAccountOf(store.getState().session);

  const stillHolds = (account: AuthenticatedSession): boolean => {
    const current = held();
    return current !== null && current.user.id === account.user.id && current.token === account.token;
  };

  /** Le compte est resté, son jeton a changé : un autre renouvellement a abouti. */
  const settledElsewhere = (account: AuthenticatedSession): RenewalOutcome => (held()?.user.id === account.user.id ? 'renewed' : 'abandoned');

  function adoptShelved(account: AuthenticatedSession): boolean {
    const kept = shelved?.read(account.user.id) ?? null;
    if (kept === null || kept.token === account.token || !jwtNamesAccount(kept.token, account.user.id) || isJwtSuperseded(kept.token, account.token)) return false;
    return store.getState().renewToken({
      userId: account.user.id,
      presentedToken: account.token,
      token: kept.token,
      sessionToken: kept.sessionToken,
      expiresIn: Math.max(0, (kept.expiresAt - now()) / 1000),
    });
  }

  function adoptShared(account: AuthenticatedSession): boolean {
    const adoption = adoptPersisted(store, disk);
    const adopted = adoption === 'adopted' || ((adoption === 'foreign' || adoption === 'absent') && adoptShelved(account));
    if (adopted) {
      unreached = null;
      undecided = null;
    }
    return adopted;
  }

  function shelve(userId: string): void {
    const account = held();
    if (shelved === undefined || account === null || account.user.id !== userId) return;
    shelved.write(userId, { token: account.token, sessionToken: account.sessionToken, expiresAt: account.expiresAt });
  }

  const run = (account: AuthenticatedSession): Promise<RenewalOutcome> =>
    exclusive(renewalLockName(account.user.id), async () => {
      if (!stillHolds(account)) return settledElsewhere(account);
      if (adoptShared(account)) return 'renewed';
      return present(account);
    });

  async function present(account: AuthenticatedSession): Promise<RenewalOutcome> {
    const result = await call({
      token: account.token,
      ...(account.sessionToken === '' ? {} : { sessionToken: account.sessionToken }),
      userId: account.user.id,
    });
    if (!stillHolds(account)) return settledElsewhere(account);
    if (!result.ok) {
      const refusal: RenewalRefusal = { status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
      if (refusal.status === 401 && refusal.code === SESSION_TOKEN_SUPERSEDED) return awaitNewer(account, refusal, SUPERSEDED_POLLS);
      if (!isRenewalRefusal(refusal)) return keep(account, answersWithoutDeciding(refusal) ? refusal : null);
      onRefused(refusal, account.user.id);
      return 'refused';
    }
    if (typeof result.data?.token !== 'string' || result.data.token === '') return keep(account, null);
    const applied = renewHeldToken(store, disk, {
      userId: account.user.id,
      presentedToken: account.token,
      token: result.data.token,
      ...(typeof result.data.sessionToken === 'string' ? { sessionToken: result.data.sessionToken } : {}),
      expiresIn: typeof result.data.expiresIn === 'number' && result.data.expiresIn > 0 ? result.data.expiresIn : 0,
    });
    unreached = null;
    undecided = null;
    if (applied) shelve(account.user.id);
    return applied ? 'renewed' : settledElsewhere(account);
  }

  async function awaitNewer(account: AuthenticatedSession, refusal: RenewalRefusal, pollsLeft: number): Promise<RenewalOutcome> {
    if (!stillHolds(account)) return settledElsewhere(account);
    if (adoptShared(account)) return 'renewed';
    if (pollsLeft <= 0) {
      onRefused(refusal, account.user.id);
      return 'refused';
    }
    await pause(SUPERSEDED_POLL_MS);
    return awaitNewer(account, refusal, pollsLeft - 1);
  }

  function keep(account: AuthenticatedSession, answered: RenewalRefusal | null): RenewalOutcome {
    unreached = { token: account.token, until: now() + RENEWAL_RETRY_DELAY_MS, answered, counted: false };
    if (answered === null) undecided = null;
    return 'kept';
  }

  /** Un 401 de la passerelle vient de confirmer que le jeton est refusé. Si
   * le renouvellement a lui aussi reçu une réponse, la tentative compte, une
   * fois ; à la limite, la session se ferme. */
  function confirmedByRefusal(account: AuthenticatedSession): RenewalOutcome {
    if (unreached === null || unreached.token !== account.token || unreached.answered === null || !stillHolds(account)) return 'kept';
    const answered = unreached.answered;
    if (!unreached.counted) {
      unreached = { ...unreached, counted: true };
      undecided = { token: account.token, count: (undecided?.token === account.token ? undecided.count : 0) + 1 };
    }
    if (undecided === null || undecided.token !== account.token || undecided.count < RENEWAL_UNDECIDED_LIMIT) return 'kept';
    undecided = null;
    unreached = null;
    onRefused(answered, account.user.id);
    return 'refused';
  }

  function renew(account: AuthenticatedSession): Promise<RenewalOutcome> {
    if (flight !== null && flight.userId === account.user.id && flight.token === account.token) return flight.promise;
    const promise = run(account).finally(() => {
      if (flight?.promise === promise) flight = null;
    });
    flight = { userId: account.user.id, token: account.token, promise };
    return promise;
  }

  const waitsToRetry = (account: AuthenticatedSession): boolean => unreached !== null && unreached.token === account.token && unreached.until > now();

  const isDue = (): boolean => {
    const account = held();
    return account !== null && account.kept !== false && isJwtDue(account.token, now()) && !waitsToRetry(account);
  };

  return {
    isDue,
    storageChanged: () => followStorageChange(store, disk),
    ensureFresh: async () => {
      const before = held();
      if (before === null || !isDue()) return;
      if (adoptShared(before) && !isDue()) return;
      const account = held();
      if (account === null || !isDue()) return;
      await renew(account);
    },
    renewAfterRefusal: async (presentedToken, owner, replayed) => {
      const account = held();
      if (account === null) return 'abandoned';
      if (owner !== undefined && owner !== null && account.user.id !== owner) return 'abandoned';
      if (account.token !== presentedToken) return 'renewed';
      if (adoptShared(account)) return 'renewed';
      if (replayed === true) return null;
      if (account.kept === false) {
        onRefused({ status: 401 }, account.user.id);
        return 'refused';
      }
      const outcome = waitsToRetry(account) ? 'kept' : await renew(account);
      return outcome === 'kept' ? confirmedByRefusal(account) : outcome;
    },
  };
}
