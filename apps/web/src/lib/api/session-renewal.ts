import * as authEndpoints from '@meeshy/shared/api/endpoints/auth';

import type { ApiResult, HttpRequest } from './http';
import { isJwtDue } from './jwt-expiry';
import { heldAccountOf, type AuthenticatedSession, type SessionStoreApi } from './session';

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
 *  - SEUL UN REFUS ferme la session (401, ou 403 d'âge) ; hors ligne, panne ou
 *    délai, elle est GARDÉE.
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
  renewAfterRefusal(presentedToken: string): Promise<RenewalOutcome>;
};

/** Une passerelle qui ne répond pas n'est pas rappelée avant CHAQUE requête. */
export const RENEWAL_RETRY_DELAY_MS = 30_000;

const AGE_BELOW_MINIMUM = 'AGE_BELOW_MINIMUM';

/** La règle d'Android (`SessionRefresher.refuses`) : un 403 sans code d'âge
 * vient d'un intermédiaire, pas de la passerelle qui juge la session. */
export function isRenewalRefusal(failure: RenewalRefusal): boolean {
  if (failure.status === 401) return true;
  return failure.status === 403 && failure.code === AGE_BELOW_MINIMUM;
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
  if (refusal.status !== 401) return null;
  return refusal.code === 'ACCOUNT_DELETED' || refusal.code === 'ACCOUNT_ACTIVATION_REQUIRED' ? null : 'session_expired';
}

type Flight = { readonly userId: string; readonly token: string; readonly promise: Promise<RenewalOutcome> };

export function createSessionRenewer({
  store,
  call,
  onRefused,
  now = () => Date.now(),
}: {
  readonly store: SessionStoreApi;
  readonly call: RenewalCall;
  /** Ferme la session refusée, celle du compte nommé. Jamais appelé pour une
   * identité quittée. */
  readonly onRefused: (refusal: RenewalRefusal, userId: string) => void;
  readonly now?: () => number;
}): SessionRenewer {
  let flight: Flight | null = null;
  let unreached: { readonly token: string; readonly until: number } | null = null;

  const held = (): AuthenticatedSession | null => heldAccountOf(store.getState().session);

  const stillHolds = (account: AuthenticatedSession): boolean => {
    const current = held();
    return current !== null && current.user.id === account.user.id && current.token === account.token;
  };

  /** Le compte est resté, son jeton a changé : un autre renouvellement a abouti. */
  const settledElsewhere = (account: AuthenticatedSession): RenewalOutcome => (held()?.user.id === account.user.id ? 'renewed' : 'abandoned');

  async function run(account: AuthenticatedSession): Promise<RenewalOutcome> {
    const result = await call({
      token: account.token,
      ...(account.sessionToken === '' ? {} : { sessionToken: account.sessionToken }),
      userId: account.user.id,
    });
    if (!stillHolds(account)) return settledElsewhere(account);
    if (!result.ok) {
      const refusal: RenewalRefusal = { status: result.status, ...(result.code === undefined ? {} : { code: result.code }) };
      if (!isRenewalRefusal(refusal)) return keep(account);
      onRefused(refusal, account.user.id);
      return 'refused';
    }
    if (typeof result.data?.token !== 'string' || result.data.token === '') return keep(account);
    const applied = store.getState().renewToken({
      userId: account.user.id,
      presentedToken: account.token,
      token: result.data.token,
      ...(typeof result.data.sessionToken === 'string' ? { sessionToken: result.data.sessionToken } : {}),
      expiresIn: typeof result.data.expiresIn === 'number' && result.data.expiresIn > 0 ? result.data.expiresIn : 0,
    });
    unreached = null;
    return applied ? 'renewed' : settledElsewhere(account);
  }

  function keep(account: AuthenticatedSession): RenewalOutcome {
    unreached = { token: account.token, until: now() + RENEWAL_RETRY_DELAY_MS };
    return 'kept';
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
    return account !== null && isJwtDue(account.token, now()) && !waitsToRetry(account);
  };

  return {
    isDue,
    ensureFresh: async () => {
      const account = held();
      if (account === null || !isDue()) return;
      await renew(account);
    },
    renewAfterRefusal: async (presentedToken) => {
      const account = held();
      if (account === null) return 'abandoned';
      if (account.token !== presentedToken) return 'renewed';
      return renew(account);
    },
  };
}
