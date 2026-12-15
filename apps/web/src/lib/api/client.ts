import { emailGate } from '../activation/email-gate';
import { withEmailGate } from '../activation/email-gated-transport';

import { apiConfig } from './config';
import { createHttpTransport, type ApiFailure, type ApiResult, type Credential, type HttpTransport } from './http';
import { navigate } from '../router';

import { endRevokedSession } from './account-caches';
import { retireDeletedAccountLater } from './account-deleted';
import { endGuestAccess } from './guest-access-end';
import { VIEWER_ID } from './fixtures-viewer-id';
import { ownerCredentialOf, ownerScopeOf, type OwnerCredential } from './owner-session';
import { isJwtDue } from './jwt-expiry';
import { heldAccountOf, sessionDisk, sessionIdentityKey, sessionStore, type SessionState } from './session';
import { followSharedSession } from './session-follow';
import type { RenewalOutcome, SessionRenewer } from './session-renewal';

/**
 * LE TRANSPORT DE PRODUCTION — l'UNIQUE instance que toute l'application
 * partage (#5605).
 *
 * Il vit dans SON module, et non chez le premier de ses appelants
 * (`auth.ts`) : les quarante et quelques surfaces à porter depuis iOS
 * parleront toutes à la passerelle, et aucune n'a de raison d'importer le
 * flux de CONNEXION pour obtenir un transport. Un singleton hébergé par son
 * premier consommateur devient le module que tout le monde importe — donc le
 * module qui traîne tout le reste dans chaque paquet d'écran.
 *
 * Trois branchements, trois raisons :
 *  - `base` vient de `apiConfig` (UNE source, `config.ts`) ;
 *  - `credential` est DÉRIVÉ du magasin de session, jamais un second état ;
 *  - `renewal` renouvelle le jeton du compte (#23996, D-250) : un 401 vaut un
 *    renouvellement puis un rejeu, et seul le REFUS du renouvellement ferme
 *    la session ;
 *  - `onUnauthorized` remet le magasin à `anonymous` pour ce qui ne se
 *    renouvelle pas — l'invité d'un lien, ou un rejeu refusé à son tour.
 */

/**
 * Le crédential COURANT — LES DEUX RÉGIMES, jamais mélangés.
 *
 * - `authenticated` ⇒ `Authorization: Bearer <JWT>` ;
 * - `guest` ⇒ `X-Session-Token: <jeton d'invité>` (#5561), le régime de
 *   quelqu'un entré par un lien sans compte.
 *
 * Un `pending2fa` ne porte PAS de crédential : son `twoFactorToken` n'ouvre que
 * `POST /auth/login/2fa`, et le présenter en `Authorization` ferait répondre
 * « Invalid JWT token » (`APIClient.swift:480-483`). Un `anonymous` non plus :
 * il n'a aucune créance.
 *
 * **Un invité ne présente JAMAIS de Bearer**, et c'est ce qui rend la jonction
 * lisible : la porte `POST /links/:key/members` est en authentification
 * OPTIONNELLE, donc un Bearer qui traînerait ferait entrer le COMPTE sous son
 * nom là où l'écran croit créer un invité (`link-join.ts § joinLinkAsGuest`).
 */
export function credentialFromSession(session: SessionState): Credential | null {
  if (session.status === 'authenticated') return { kind: 'registered', token: session.token };
  if (session.status === 'guest') return { kind: 'anonymous', sessionToken: session.sessionToken };
  return null;
}

/** Rang 4 du Prisme Linguistique — la locale de l'APPAREIL, jamais une
 * préférence applicative (CLAUDE.md racine, règle 2). `navigator` peut
 * manquer (rendu hors navigateur) : l'en-tête est alors absent, jamais vide. */
export function currentDeviceLocale(): string | null {
  return typeof navigator === 'object' && navigator !== null ? (navigator.language ?? null) : null;
}

/** Le crédential de la session COURANTE, relu à chaque appel — la même
 * valeur que le transport JSON présente, nommée pour les transports qui n'en
 * sont pas (le client TUS, `post-media-upload.ts`). */
export const currentCredential = (): Credential | null => credentialFromSession(sessionStore.getState().session);

/**
 * LE JETON DU PROPRIÉTAIRE D'UNE ATTENTE (#9743, `owner-session.ts`) — la
 * session lue en UN instantané, ou, sur fixtures (ni session ni réseau : ce
 * jeton ne voyage jamais), le lecteur de fixture et lui seul. Il vit ici, avec
 * `currentCredential`, pour ne pas découper la session hors de ce module.
 */
export const currentOwnerCredential: OwnerCredential = (scope) => {
  if (__FIXTURES__ && apiConfig.source === 'fixtures') return scope === ownerScopeOf(VIEWER_ID) ? { kind: 'registered', token: 'fixtures' } : null;
  return ownerCredentialOf(scope, sessionStore.getState().session);
};

/** L'adresse du compte TENU est connue non prouvée (#8365) — lu par la garde
 * de l'e-mail pour ouvrir la validation AVANT d'envoyer une publication. */
export function sessionEmailUnproven(session: SessionState): boolean {
  return session.status === 'authenticated' && session.user.emailUnproven === true;
}

const bareTransport: HttpTransport = createHttpTransport({
  base: apiConfig.base,
  credential: currentCredential,
  identity: () => sessionIdentityKey(sessionStore.getState().session),
  deviceLocale: currentDeviceLocale,
  onUnauthorized: () => endRevokedSession(sessionStore),
  onAccountDeleted: retireDeletedAccountLater,
  onGuestAccessEnded: (reason) => endGuestAccess({ reason, store: sessionStore, end: endRevokedSession, navigate }),
  renewal: {
    isDue: () => sessionRenewal.isDue(),
    ensureFresh: () => sessionRenewal.ensureFresh(),
    renewAfterRefusal: (presentedToken, owner) => sessionRenewal.renewAfterRefusal(presentedToken, owner),
  },
});

/**
 * L'UNIQUE RENOUVELEUR DE L'APPLICATION (#23996, D-250) — le transport, le
 * socket (`realtime.ts`) et le démarrage partagent son vol.
 *
 * Sa machine (`session-renewal.ts`) se charge AU PREMIER BESOIN : le socle ne
 * porte que la lecture de l'échéance (`jwt-expiry.ts`), si bien qu'un jeton
 * frais ne coûte rien à la première peinture (`budgets.json › first_paint`).
 * UNE promesse, donc UN renouveleur et UN vol, quel que soit le nombre
 * d'appelants. Un chargement manqué (hors ligne, chunk absent) vaut une
 * session GARDÉE, jamais un refus ; il se retente au besoin suivant.
 *
 * Un renouvellement REFUSÉ ferme la session dans le tour — aucune requête ne
 * repart sous un jeton que la passerelle vient de refuser ; le motif est noté
 * pour l'écran de connexion (`lib/session-end.ts`, chargé au signal), et un
 * compte supprimé quitte l'appareil comme sur tout autre 401 qui le nomme.
 */
if (typeof window !== 'undefined') {
  followSharedSession({
    target: window,
    react: () => void import('./session-shared').then(({ followStorageChange }) => followStorageChange(sessionStore, sessionDisk)).catch(() => undefined),
  });
}

let renewerLoad: Promise<SessionRenewer> | null = null;

function loadRenewer(): Promise<SessionRenewer> {
  if (renewerLoad !== null) return renewerLoad;
  const load = Promise.all([import('./session-renewal'), import('./accounts')]).then(([{ createSessionRenewer, refreshCallOver, sessionEndReasonOfRefusal }, { createAccountVault }]) => {
    const vault = createAccountVault({ storage: sessionDisk.storage, now: () => Date.now(), origin: sessionDisk.origin });
    return createSessionRenewer({
      store: sessionStore,
      disk: sessionDisk,
      shelved: { read: (userId) => vault.preserved(userId), write: (userId, session) => vault.restash(userId, session) },
      call: refreshCallOver((request) => bareTransport.request(request)),
      onRefused: (refusal, userId) => {
        endRevokedSession(sessionStore);
        if (refusal.code === 'ACCOUNT_DELETED') void retireDeletedAccountLater(userId);
        const reason = sessionEndReasonOfRefusal(refusal);
        if (reason === null) return;
        void import('../session-end').then(({ sessionEnd }) => sessionEnd.note(reason)).catch(() => undefined);
      },
    });
  });
  renewerLoad = load;
  load.catch(() => {
    if (renewerLoad === load) renewerLoad = null;
  });
  return load;
}

export const sessionRenewal: SessionRenewer = {
  isDue: () => {
    const account = heldAccountOf(sessionStore.getState().session);
    return account !== null && account.kept !== false && isJwtDue(account.token, Date.now());
  },
  ensureFresh: () =>
    sessionRenewal.isDue()
      ? loadRenewer().then(
          (renewer) => renewer.ensureFresh(),
          () => undefined,
        )
      : Promise.resolve(),
  renewAfterRefusal: (presentedToken, owner) =>
    loadRenewer().then(
      (renewer) => renewer.renewAfterRefusal(presentedToken, owner),
      (): RenewalOutcome => 'kept',
    ),
};

/** Enveloppé par la garde de l'e-mail (#8365) : un refus `EMAIL_NOT_VERIFIED`
 * ouvre la validation et la requête repart au code validé
 * (`lib/activation/email-gated-transport.ts`). */
export const httpTransport: HttpTransport = withEmailGate(bareTransport, {
  ask: emailGate.ask,
  emailUnproven: () => sessionEmailUnproven(sessionStore.getState().session),
});

/**
 * L'ADAPTATEUR UNIQUE ENTRE `ApiResult` ET TANSTACK QUERY (#5605,
 * revue-correction) — posé ICI et NULLE PART ailleurs.
 *
 * `ApiResult` ne REJETTE JAMAIS (doctrine `http.ts`) : un échec y est une
 * VALEUR (`{ ok: false, … }`), jamais une exception. C'est juste pour un
 * appelant qui déballe lui-même — et FAUX pour `TanStack Query`, qui décide
 * `isError`/`retry`/l'état d'erreur d'un `useQuery` en observant si la
 * PROMESSE de son `queryFn` REJETTE, jamais son contenu résolu : un
 * `queryFn` qui rendrait l'`ApiResult` tel quel serait toujours en état
 * `success`, même quand `ok === false`.
 *
 * `unwrap` est le SEUL pont : tout `queryFn`/`mutationFn` futur l'appelle en
 * dernière ligne — `unwrap(await httpTransport.request(...))` — et jamais
 * un déballage écrit à la main. Trente écrans copieront ce motif ; il doit
 * être juste une fois, ici, et nulle part ailleurs (directive porteur
 * 2026-09-07 soir, § 7).
 *
 * SIMPLIFICATION DÉLIBÉRÉE — `code: 'ABORTED'` n'est PAS traité à part.
 * `@tanstack/query-core` (`retryer.ts`, `Retryer.cancel()`) rejette SA
 * PROPRE promesse de suivi avec `CancelledError` DÈS l'appel à
 * `query.cancel()` / au retrait de l'observateur — sans attendre que le
 * `queryFn` sous-jacent se résolve, et SANS inspecter l'erreur qu'il aurait
 * fini par lever. Le rejet d'`unwrap` sur une requête que TanStack Query a
 * lui-même annulée (via le `signal` qu'il fournit au `queryFn`) est donc
 * déjà sans effet sur l'état observé — la distinguer ici aurait ajouté une
 * branche non éprouvée par aucun appelant réel de ce tour.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  /** La raison d'un refus motivé (`ApiFailure.reason`, #20509). */
  readonly reason: string | undefined;

  constructor(failure: ApiFailure) {
    super(failure.error);
    this.name = 'ApiError';
    this.status = failure.status;
    this.code = failure.code;
    this.reason = failure.reason;
  }
}

export function unwrap<T>(result: ApiResult<T>): T {
  if (result.ok) return result.data;
  throw new ApiError(result);
}
