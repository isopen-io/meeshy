import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelText } from '@/lib/i18n-kernel';
import type { KernelSession } from '@/lib/kernel/kernel-session';

type Shown = StoreApi<{ readonly text: KernelText | null }>;

const screens = new WeakMap<KernelSession, Shown>();

/** L'écran du Kernel montré maintenant, et sa langue ; `null` : aucun. */
const shownOf = (session: KernelSession): Shown => {
  const known = screens.get(session) ?? createStore(() => ({ text: null }) as { readonly text: KernelText | null });
  screens.set(session, known);
  return known;
};

/** L'écran paraît ; rend de quoi le dire parti. */
export const showKernel = (session: KernelSession, text: KernelText): (() => void) => {
  const shown = shownOf(session);
  shown.setState({ text });
  return () => (shown.getState().text === text ? shown.setState({ text: null }) : undefined);
};

/** Ce qui doit se dire attend l'écran présent, ou le prochain : quitter le Kernel n'emporte pas la fin d'un ajout. */
export const whenKernelShown = (session: KernelSession): Promise<KernelText> =>
  new Promise((resolve) => {
    const shown = shownOf(session);
    const { text } = shown.getState();
    if (text !== null) return resolve(text);
    const stop = shown.subscribe((now) => {
      if (now.text === null) return;
      stop();
      resolve(now.text);
    });
  });
