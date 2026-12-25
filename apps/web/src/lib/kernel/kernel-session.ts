
import { createKernelAdding, type KernelAddingQueue } from './kernel-adding';
import { createKernelLeftover, type KernelLeftover } from './kernel-leftover';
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

export type KernelHold = { readonly vault: KernelVault; readonly exit: () => void };

export type KernelSession = {
  readonly adding: KernelAddingQueue;
  /** Ce que le dernier lot arrêté n'a pas gardé, à reprendre. */
  readonly leftover: KernelLeftover;
  /** Le compte connecté maintenant : à relever au geste, et à remettre avec ce qu'on garde (`adding.add`). */
  account(): string | null;
  /** Dit chaque compte qui prend la place : une feuille ouverte pour un autre se ferme. */
  watchAccount(listener: (account: string | null) => void): () => void;
  /** L'écran entre : le coffre du compte courant, et la sortie à appeler quand il se démonte. */
  enter(): KernelHold;
  /** Un lot à garder entre : il n'affiche rien du coffre, et sa sortie ne referme pas celui d'un écran. */
  keep(): KernelHold;
};

/**
 * La vie du coffre dans l'onglet (#24420) : un seul par compte, et quatre choses le referment sur-le-champ, session
 * serveur comprise — quitter l'écran, masquer l'onglet, fermer la page, changer de compte. Une page rendue par le cache
 * arrière revient donc fermée. Au changement de compte, la file se vide qu'un coffre existe ou non, et l'ancien coffre est
 * RETIRÉ : un écran qui le tiendrait encore ne peut plus rien en ouvrir.
 */
export function createKernelSession(deps: KernelSessionDeps): KernelSession {
  let owner = deps.identity();
  let current: KernelVault | null = null;
  const leftover = createKernelLeftover();
  const listeners = new Set<(account: string | null) => void>();

  const followAccount = (): void => {
    const account = deps.identity();
    if (account === owner) return;
    owner = account;
    current?.retire();
    current = null;
    adding.clear();
    leftover.clear();
    [...listeners].forEach((listener) => listener(account));
  };
  const openVault = (): KernelVault | null => {
    followAccount();
    return current !== null && current.store.getState().phase.kind === 'open' ? current : null;
  };
  const adding = createKernelAdding(openVault, deps.identity);
  deps.watchIdentity(followAccount);

  const vaultNow = (): KernelVault => {
    followAccount();
    current ??= deps.createVault();
    return current;
  };

  let screens = 0;
  let keeps = 0;
  const hold = (release: (vault: KernelVault) => void): KernelHold => {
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
    let isHeld = true;
    return {
      vault,
      exit() {
        if (!isHeld) return;
        isHeld = false;
        stopState();
        stopAdding();
        deps.document.removeEventListener('visibilitychange', visibility);
        deps.window.removeEventListener('pagehide', pageHidden);
        deps.window.removeEventListener('pageshow', visibility);
        release(vault);
      },
    };
  };

  return {
    adding,
    leftover,
    account: deps.identity,
    watchAccount(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    enter() {
      // Un lot qui finit sans sa feuille tient le coffre ouvert : un écran qui LIT n'en profite pas, il redemande le code.
      if (current !== null && screens === 0 && keeps > 0) void current.leave();
      screens += 1;
      vaultNow().reads(true);
      return hold((vault) => {
        screens -= 1;
        if (screens === 0) vault.reads(false);
        void vault.leave();
      });
    },
    keep() {
      keeps += 1;
      const held = hold((vault) => {
        keeps -= 1;
        if (screens + keeps === 0) void vault.leave();
      });
      return {
        vault: held.vault,
        /** Laisse finir les clés de dépôt en route, pour que le prochain ajout ne redemande pas le code ; tout le reste veille encore. */
        exit() {
          const pending = held.vault.deposits?.settling() ?? null;
          if (pending === null) held.exit();
          else void pending.finally(held.exit);
        },
      };
    },
  };
}
