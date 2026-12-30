import type { AccountHold } from './account-hold';
import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from './http';

/** Le refus d'une requête qu'une opération liée à un compte aurait émise sous un autre. */
export const IDENTITY_CHANGED = 'IDENTITY_CHANGED';

export type BoundTransport = HttpTransport & {
  /** Le compte qui a lancé l'opération est-il toujours, sans interruption, le compte courant ? */
  readonly held: () => boolean;
};

const changed: ApiFailure = { ok: false, status: 0, error: 'Le compte a changé', code: IDENTITY_CHANGED };

/**
 * **UNE OPÉRATION EN PLUSIEURS REQUÊTES APPARTIENT AU COMPTE QUI L'A LANCÉE** (#19492).
 *
 * Le transport relit l'identité au départ et à l'arrivée de CHAQUE requête
 * (#8674) ; il ne sait rien d'une opération qui en enchaîne plusieurs, séparées
 * par des `await` sans réseau (recompresser une image, puis la téléverser, puis
 * la poser). Lié ici au compte courant, le transport refuse d'émettre dès que le
 * compte a changé une seule fois, même s'il est revenu depuis : la suite d'une
 * opération d'Ada ne part jamais sous le jeton de Bob.
 *
 * Un transport qui ne dit pas son identité (témoin, fixtures) est rendu tel quel.
 */
export function boundToIdentity(transport: HttpTransport): BoundTransport {
  const identity = transport.identity;
  if (identity === undefined) {
    return Object.assign((req: HttpRequest) => transport.request(req), { request: transport.request, held: () => true }) as BoundTransport;
  }
  const owner = identity();
  const state = { lost: false };
  const held = (): boolean => {
    if (!state.lost && identity() !== owner) state.lost = true;
    return !state.lost;
  };
  async function request<T>(req: HttpRequest): Promise<ApiResult<T>> {
    return held() ? transport.request<T>(req) : changed;
  }
  return Object.assign((req: HttpRequest) => request(req), { request, identity, held }) as BoundTransport;
}

/**
 * **ATTENDRE TANT QUE LE COMPTE EST LÀ** (#8682) — la réponse d'une identité
 * quittée ne se règle jamais (#8674, `http.ts`) : une file, un verrou ou un
 * compteur qui l'attend resterait pris jusqu'au rechargement. Rend `true` si
 * `work` a fini, `false` si le compte est parti d'abord — même s'il est revenu
 * depuis. Sans prise (témoin), l'attente est celle de `work`.
 */
export function whileHeld(work: Promise<unknown>, owner: Pick<AccountHold, 'signal'> | undefined): Promise<boolean> {
  const done = work.then(() => true);
  if (owner === undefined) return done;
  const { signal } = owner;
  if (signal.aborted) {
    done.catch(() => undefined);
    return Promise.resolve(false);
  }
  return new Promise((resolve, reject) => {
    const leave = (): void => resolve(false);
    signal.addEventListener('abort', leave, { once: true });
    done.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
  });
}
