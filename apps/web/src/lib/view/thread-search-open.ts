import { useSyncExternalStore } from 'react';

const openIds = new Set<string>();
const listeners = new Set<() => void>();

export function setThreadSearchOpen(conversationId: string, open: boolean): void {
  if (openIds.has(conversationId) === open) return;
  if (open) openIds.add(conversationId);
  else openIds.delete(conversationId);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useThreadSearchOpen(conversationId: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => conversationId !== undefined && openIds.has(conversationId),
    () => false,
  );
}
