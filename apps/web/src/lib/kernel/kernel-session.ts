
import { createKernelAdding, type KernelAddingQueue } from './kernel-adding';
import type { KernelStateNews, KernelVault } from './kernel-vault';

type Listening = { addEventListener(type: string, listener: () => void): void; removeEventListener(type: string, listener: () => void): void };

export type KernelSessionDeps = {
  readonly createVault: () => KernelVault;
  readonly identity: () => string | null;
  readonly watchIdentity: (listener: () => void) => () => void;
  readonly watchState: (listener: (news: KernelStateNews | null) => void) => () => void;
  readonly document: Listening & { readonly visibilityState: DocumentVisibilityState };
  readonly window: Listening;
};

export type KernelSession = {
  readonly adding: KernelAddingQueue;
  /** L'écran entre : le coffre du compte courant, et la sortie à appeler quand il se démonte. */
  enter(): { readonly vault: KernelVault; readonly exit: () => void };
};

/**
 * La vie du coffre dans l'onglet (#24420) : un seul par compte, et quatre choses le referment sur-le-champ, session
 * serveur comprise — quitter l'écran, masquer l'onglet, fermer la page, changer de compte. Une page rendue par le cache
 * arrière revient donc fermée.
 */
export function createKernelSession(deps: KernelSessionDeps): KernelSession {
  let current: { readonly owner: string | null; readonly vault: KernelVault } | null = null;
  const adding = createKernelAdding(() => (current !== null && current.vault.store.getState().phase.kind === 'open' ? current.vault : null));

  const drop = (): void => {
    void current?.vault.leave();
    current = null;
    adding.clear();
  };
  deps.watchIdentity(() => {
    if (current !== null && current.owner !== deps.identity()) drop();
  });

  const vaultNow = (): KernelVault => {
    const owner = deps.identity();
    if (current !== null && current.owner !== owner) drop();
    current ??= { owner, vault: deps.createVault() };
    return current.vault;
  };

  return {
    adding,
    enter() {
      const vault = vaultNow();
      const visibility = (): void => (deps.document.visibilityState === 'hidden' ? vault.hidden() : vault.shown());
      const pageHidden = (): void => vault.hidden();
      const stopState = deps.watchState(vault.stateChanged);
      const stopAdding = vault.store.subscribe(({ readable }, before) => {
        if (readable !== before.readable) void adding.run();
      });
      deps.document.addEventListener('visibilitychange', visibility);
      deps.window.addEventListener('pagehide', pageHidden);
      deps.window.addEventListener('pageshow', visibility);
      visibility();
      return {
        vault,
        exit() {
          stopState();
          stopAdding();
          deps.document.removeEventListener('visibilitychange', visibility);
          deps.window.removeEventListener('pagehide', pageHidden);
          deps.window.removeEventListener('pageshow', visibility);
          void vault.leave();
        },
      };
    },
  };
}

