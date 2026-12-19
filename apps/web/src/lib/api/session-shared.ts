import { apiConfig } from './config';
import { isJwtSuperseded, jwtNamesAccount } from './jwt-order';
import { heldAccountOf, keptField, persist, readPersisted, type AuthenticatedSession, type SessionStorage, type SessionStoreApi } from './session';

export type SharedDisk = { readonly storage: SessionStorage; readonly origin?: string };

export type PersistedAdoption = 'adopted' | 'unchanged' | 'absent' | 'foreign';

export type RenewedToken = {
  readonly userId: string;
  readonly presentedToken: string;
  readonly token: string;
  readonly sessionToken?: string;
  readonly expiresIn: number;
};

function hold(store: SessionStoreApi, account: AuthenticatedSession): void {
  const current = store.getState().session;
  store.setState({ session: current.status === 'guest' ? { ...current, account } : account });
}

export function adoptPersisted(store: SessionStoreApi, disk: SharedDisk): PersistedAdoption {
  const account = heldAccountOf(store.getState().session);
  if (account === null) return 'unchanged';
  const origin = disk.origin ?? apiConfig.base;
  const persisted = readPersisted(disk.storage);
  if (persisted === 'absent') return 'absent';
  if (persisted === 'corrupted' || persisted.kind === 'guest') return 'foreign';
  if (persisted.user.id !== account.user.id || (persisted.origin ?? origin) !== origin) return 'foreign';
  if (persisted.token === account.token) return 'unchanged';
  if (!jwtNamesAccount(persisted.token, account.user.id)) return 'foreign';
  if (isJwtSuperseded(persisted.token, account.token)) {
    persist(disk.storage, { ...persisted, token: account.token, sessionToken: account.sessionToken, expiresAt: account.expiresAt });
    return 'unchanged';
  }
  const { kept: _choice, ...held } = account;
  hold(store, { ...held, token: persisted.token, sessionToken: persisted.sessionToken, expiresAt: persisted.expiresAt, ...keptField(persisted.kept) });
  return 'adopted';
}

export function releaseHeld(store: SessionStoreApi): void {
  if (heldAccountOf(store.getState().session) !== null) store.setState({ session: { status: 'anonymous' } });
}

export function followStorageChange(store: SessionStoreApi, disk: SharedDisk): void {
  if (adoptPersisted(store, disk) === 'absent') releaseHeld(store);
}

export function renewHeldToken(store: SessionStoreApi, disk: SharedDisk, renewed: RenewedToken): boolean {
  const account = heldAccountOf(store.getState().session);
  if (account === null || account.user.id !== renewed.userId || account.token !== renewed.presentedToken) return false;
  const persisted = readPersisted(disk.storage);
  const own = typeof persisted === 'object' && persisted.kind !== 'guest' && persisted.user.id === account.user.id && persisted.sessionToken === account.sessionToken ? persisted : null;
  if (own === null || !jwtNamesAccount(own.token, account.user.id) || !isJwtSuperseded(renewed.token, own.token)) return store.getState().renewToken(renewed);
  hold(store, { ...account, token: own.token, expiresAt: Math.max(account.expiresAt, own.expiresAt) });
  return true;
}
