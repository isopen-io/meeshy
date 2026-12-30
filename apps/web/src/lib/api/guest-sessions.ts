import { anonymousSessionsKey, heldAccountOf, SESSION_STORAGE_KEY, sessionIdentityKey, sessionStore, type SessionState, type SessionStoreApi } from './session';

/**
 * **QUAND UN INVITÉ FINIT-IL VRAIMENT ?** (#8682) — un compte tient plusieurs
 * identités anonymes, une par conversation (#8816) : quitter la conversation
 * rend le compte sans fermer l'identité, qui resservira. Seule la fin réelle
 * (refus de la passerelle, sortie, connexion d'un compte, déconnexion du
 * compte qui la tenait) emporte ce que l'invité laissait sur l'appareil. Ce
 * que l'appareil garde fait foi : le magasin de session écrit AVANT de prévenir.
 */
export type DeviceGuest = { readonly sessionToken: string; readonly participantId: string | null };

const HELD_PREFIX = anonymousSessionsKey('');

const guestOf = (value: unknown): readonly DeviceGuest[] => {
  if (typeof value !== 'object' || value === null) return [];
  const { sessionToken, guest } = value as { readonly sessionToken?: unknown; readonly guest?: { readonly participantId?: unknown } | null };
  if (typeof sessionToken !== 'string' || sessionToken === '' || typeof guest !== 'object' || guest === null) return [];
  return [{ sessionToken, participantId: typeof guest.participantId === 'string' ? guest.participantId : null }];
};

function guestsAt(key: string): readonly DeviceGuest[] {
  try {
    const stored: unknown = JSON.parse(globalThis.localStorage.getItem(key) ?? 'null');
    return (Array.isArray(stored) ? stored : [stored]).flatMap(guestOf);
  } catch {
    return [];
  }
}

function heldKeys(): readonly string[] {
  try {
    const storage = globalThis.localStorage;
    return Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? '').filter((key) => key.startsWith(HELD_PREFIX));
  } catch {
    return [];
  }
}

/** Les identités anonymes que ce compte tient à côté de lui. */
export const heldGuestsOf = (userId: string): readonly DeviceGuest[] => guestsAt(anonymousSessionsKey(userId));

export const guestIsHeld = (sessionToken: string): boolean =>
  [SESSION_STORAGE_KEY, ...heldKeys()].some((key) => guestsAt(key).some((guest) => guest.sessionToken === sessionToken));

/** L'invité que ce changement de session vient de FINIR, ou `null`. */
export function endedGuestOf(left: SessionState, arrived: SessionState): DeviceGuest | null {
  if (left.status !== 'guest' || sessionIdentityKey(arrived) === sessionIdentityKey(left) || guestIsHeld(left.sessionToken)) return null;
  return { sessionToken: left.sessionToken, participantId: left.guest.participantId };
}

/** Ses messages et ses partages en attente, et ses reprises d'envoi, quittent l'appareil. Meilleur effort. */
export function forgetGuest({ sessionToken, participantId }: DeviceGuest): void {
  void import('./tus-checkpoint').then(({ forgetTusCheckpointsOf }) => forgetTusCheckpointsOf(`g:${sessionToken}`)).catch(() => undefined);
  if (participantId === null) return;
  void import('../send/outbox-durability-instance').then(({ outboxDurability }) => outboxDurability.forget(participantId)).catch(() => undefined);
  void import('../send/send-queue-instance').then(({ sendQueue }) => sendQueue.forget(participantId)).catch(() => undefined);
}

/**
 * L'identité anonyme de cette conversation finit : son compte vient de la
 * rejoindre. Elle n'est pas forcément la session active, qu'un changement de
 * session annoncerait : ce qu'elle laissait part ici.
 */
export function dropHeldGuest(
  conversationId: string,
  { store = sessionStore, forget = forgetGuest }: { readonly store?: SessionStoreApi; readonly forget?: (guest: DeviceGuest) => void } = {},
): void {
  const account = heldAccountOf(store.getState().session);
  const before = account === null ? [] : heldGuestsOf(account.user.id);
  store.getState().dropAnonymous(conversationId);
  before.filter((guest) => !guestIsHeld(guest.sessionToken)).forEach(forget);
}

const hasExpired = (entry: unknown, now: number): boolean => {
  const { expiresAt } = (typeof entry === 'object' && entry !== null ? entry : {}) as { readonly expiresAt?: unknown };
  return typeof expiresAt !== 'number' || expiresAt <= now;
};

/**
 * Échues pendant qu'on n'y était pas, ou écartées par une plus récente : ces identités ne serviront plus, et aucun
 * changement de session ne les annonce. Ce qu'elles laissaient part, puis elles quittent la liste. L'identité ouverte
 * à l'instant se finit, elle, par la session.
 */
export function forgetExpiredGuests({
  active = sessionStore.getState().session,
  now = Date.now(),
  forget = forgetGuest,
}: { readonly active?: SessionState; readonly now?: number; readonly forget?: (guest: DeviceGuest) => void } = {}): void {
  const open = active.status === 'guest' ? active.sessionToken : null;
  heldKeys().forEach((key) => {
    try {
      const stored: unknown = JSON.parse(globalThis.localStorage.getItem(key) ?? '[]');
      const entries: readonly unknown[] = Array.isArray(stored) ? stored : [];
      const over = entries.filter((entry) => hasExpired(entry, now) && !guestOf(entry).some((guest) => guest.sessionToken === open));
      if (over.length === 0) return;
      const kept = entries.filter((entry) => !over.includes(entry));
      if (kept.length === 0) globalThis.localStorage.removeItem(key);
      else globalThis.localStorage.setItem(key, JSON.stringify(kept));
      over.flatMap(guestOf).filter((guest) => !guestIsHeld(guest.sessionToken)).forEach(forget);
    } catch {
      /* Stockage refusé : au prochain lancement. */
    }
  });
}
