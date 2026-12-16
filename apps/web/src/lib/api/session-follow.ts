import { SESSION_STORAGE_KEY } from './session';

export type StorageEventTarget = {
  addEventListener(type: 'storage', listener: (event: { readonly key: string | null }) => void): void;
};

export function followSharedSession(target: StorageEventTarget, react: () => void): void {
  target.addEventListener('storage', (event) => {
    if (event.key === null || event.key === SESSION_STORAGE_KEY) react();
  });
}
