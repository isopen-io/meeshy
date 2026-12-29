import { sessionStore } from './session';

const readerOf = (): string | null => {
  const { session } = sessionStore.getState();
  return session.status === 'authenticated' ? session.user.id : null;
};

/** Ce qui ne se garde qu'en mémoire s'oublie quand le compte change : déconnexion ou bascule. */
export function onReaderChange(forget: () => void): () => void {
  let reader = readerOf();
  return sessionStore.subscribe(() => {
    const next = readerOf();
    if (next === reader) return;
    reader = next;
    forget();
  });
}
