import { SESSION_STORAGE_KEY, type SessionStoreApi } from './session';

export type StorageEventTarget = {
  addEventListener(type: 'storage', listener: (event: { readonly key: string | null }) => void): void;
  removeEventListener(type: 'storage', listener: (event: { readonly key: string | null }) => void): void;
};

export function followSharedSession({ store, target }: { readonly store: SessionStoreApi; readonly target: StorageEventTarget }): () => void {
  const listener = (event: { readonly key: string | null }): void => {
    if (event.key !== null && event.key !== SESSION_STORAGE_KEY) return;
    if (store.getState().adoptPersisted() === 'absent') store.getState().releaseHeld();
  };
  target.addEventListener('storage', listener);
  return () => target.removeEventListener('storage', listener);
}
