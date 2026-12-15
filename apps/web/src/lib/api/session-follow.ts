import { SESSION_STORAGE_KEY } from './session';

export type StorageEventTarget = {
  addEventListener(type: 'storage', listener: (event: { readonly key: string | null }) => void): void;
  removeEventListener(type: 'storage', listener: (event: { readonly key: string | null }) => void): void;
};

export function followSharedSession({ target, react }: { readonly target: StorageEventTarget; readonly react: () => void }): () => void {
  const listener = (event: { readonly key: string | null }): void => {
    if (event.key === null || event.key === SESSION_STORAGE_KEY) react();
  };
  target.addEventListener('storage', listener);
  return () => target.removeEventListener('storage', listener);
}
