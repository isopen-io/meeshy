
import { commentDrafts } from '../comments/comment-draft';
import { forgetPeersSeenWithDevice } from '../e2ee/peer-device-key';
import { unsentComments } from '../comments/unsent-comments';
import { draftStore } from '../send/draft-store';
import { safeLocalStorage } from '../storage';

import { forgetAccountCaches } from './account-caches';
import { createAccountSwitcher, createAccountVault, forgettingLocalData, purgeAccountLocalData } from './accounts';
import { logout } from './auth';
import { httpTransport } from './client';
import { apiConfig } from './config';
import { closeForeignSession } from './foreign-session-closure';
import { forgetGuest, heldGuestsOf } from './guest-sessions';
import { createPendingSessionClosures } from './pending-session-closures';
import { createProvenSessionGestures } from './proven-session';
import { sessionStore } from './session';

/**
 * LES INSTANCES DE L'APPLICATION (#8286) — le coffre et la bascule branchés
 * sur le `localStorage` réel, le magasin de session PARTAGÉ et le transport
 * PARTAGÉ. Seuls les écrans qui les montrent (connexion, réglages) les
 * importent : la première peinture n'en paie rien.
 */

const now = (): number => Date.now();

function storedKeys(): readonly string[] {
  try {
    const storage = globalThis.localStorage;
    return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null);
  } catch {
    return [];
  }
}

/**
 * CE QU'UN COMPTE LAISSE SUR L'APPAREIL, EFFACÉ (#8286, #8674) — brouillons (pièces comprises, #24425),
 * modes de lecture, dernières ouvertures, cache de requêtes rangé, seaux du
 * service worker et envois en attente de la file de partage (#10948). Appelé par la déconnexion et par « retirer ce compte » ;
 * jamais par un changement de compte.
 */
function forgetAccountLocally(userId: string): void {
  draftStore.forgetScope(`u_${userId}`);
  commentDrafts.forgetScope(`u_${userId}`);
  unsentComments.getState().forgetScope(`u_${userId}`);
  /* Lues avant que leur liste ne parte : les identités anonymes qu'il tenait finissent avec lui (#8682). */
  heldGuestsOf(userId).forEach(forgetGuest);
  purgeAccountLocalData({ storage: safeLocalStorage(), userId, keys: storedKeys() });
  forgetAccountCaches({ userId });
  /* Ses envois en attente (contenu et fichiers dans IndexedDB) partent avec lui ; chargé au geste. */
  void import('../send/send-queue-instance').then(({ sendQueue }) => sendQueue.forget(userId)).catch(() => undefined);
  void import('../send/outbox-durability-instance').then(({ outboxDurability }) => outboxDurability.forget(userId)).catch(() => undefined);
  /* Les pièces en attente de ses brouillons (#24425), rangées dans la même base. */
  void import('../send/draft-pieces-instance').then(({ draftPieces }) => draftPieces.forgetScope(`u_${userId}`)).catch(() => undefined);
}

/**
 * « RETIRER CE COMPTE » efface en plus son carnet de progression (#10161, D-154) :
 * ses photos n'ont pas d'autre exemplaire, la DÉCONNEXION les garde donc, et
 * seul le retrait du compte de l'appareil les emporte.
 */
function retireAccountLocally(userId: string): void {
  forgetAccountLocally(userId);
  /* Les pairs dont il a vu un appareil chiffré (#20197) : la déconnexion les garde, le retrait les emporte. */
  forgetPeersSeenWithDevice(safeLocalStorage(), userId);
  /* Chargé au geste : l'écran de connexion et les réglages n'embarquent pas le carnet. */
  void import('../game-photo/notebook-legacy')
    .then(({ forgetAccountNotebook }) => forgetAccountNotebook(typeof indexedDB === 'undefined' ? undefined : indexedDB, userId))
    .catch(() => undefined);
}

export const accountVault = forgettingLocalData(createAccountVault({ storage: safeLocalStorage(), now }), retireAccountLocally);

/**
 * LES FERMETURES QUE L'APPAREIL DOIT À LA PASSERELLE (#21245, audit M2) —
 * notées avec leur origine avant l'envoi, rejouées au retour du réseau et au
 * démarrage (`kept-sessions-boot.ts`), jamais vers une autre origine.
 */
export const sessionClosures = createPendingSessionClosures({
  storage: safeLocalStorage(),
  origin: apiConfig.base,
  now,
  close: (session) => closeForeignSession(httpTransport, session),
});

export const accountSwitcher = createAccountSwitcher({
  vault: accountVault,
  store: sessionStore,
  now,
  endServerSession: (session) => void sessionClosures.end(session),
});

/**
 * LE LIEN D'UN AUTRE COMPTE (#10451) — accepter passe par la bascule (le
 * compte quitté reste au sélecteur), refuser referme la session prouvée côté
 * passerelle. Chargé au geste par `AccountReplacementPrompt`.
 */
export const provenSessions = createProvenSessionGestures({
  store: sessionStore,
  transport: httpTransport,
  suspend: () => accountSwitcher.suspend(),
  noteActive: (user) => accountSwitcher.admit(user),
});

/**
 * « DÉCONNEXION » (#8286) — la session finit (serveur compris) et les données
 * locales du compte partent, cache de requêtes compris (#8674) ; le compte
 * RESTE listé, et y revenir exige le mot de passe ou un lien magique. Changer
 * de compte, lui, ne passe jamais ici.
 */
export async function signOutOfThisDevice(): Promise<void> {
  /* Lu sous une identité anonyme, le compte est tenu derrière elle (#8816) : c'est lui qui sort. */
  sessionStore.getState().scopeAnonymous(null);
  const current = sessionStore.getState().session;
  const userId = current.status === 'authenticated' ? current.user.id : null;
  if (current.status === 'authenticated') accountVault.noteActive(current.user);
  /* `logout()` retire la session d'abord, d'un trait ; la purge suit sans attendre le réseau (#8682), et son
     cache de requêtes, rangé par `clearSession()` le temps de la déconnexion, part avec le reste (#8674). */
  const closing = logout().catch(() => undefined);
  if (userId !== null) forgetAccountLocally(userId);
  await closing;
}
