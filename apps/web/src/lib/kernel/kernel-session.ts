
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
/** `adding` : ce que CETTE garde range, dans le coffre qu'elle tient. */
export type KernelKeepHold = KernelHold & { readonly adding: KernelAddingQueue };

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
  /** Un lot à garder entre : il n'affiche rien du coffre, et sa sortie ne referme pas celui d'un écran. Le code exigé à chaque ajout, il a son propre coffre, fermé. */
  keep(): KernelKeepHold;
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
  /** Les gardes qui ne partagent pas le coffre de l'onglet : chacune a le sien, et sa file. */
  const apart = new Set<{ readonly vault: KernelVault; readonly adding: KernelAddingQueue }>();
  const leftover = createKernelLeftover();
  const listeners = new Set<(account: string | null) => void>();

  const followAccount = (): void => {
    const account = deps.identity();
    if (account === owner) return;
    owner = account;
    current?.retire();
    current = null;
    adding.clear();
    apart.forEach((own) => {
      own.vault.retire();
      own.adding.clear();
    });
    apart.clear();
    leftover.clear();
    [...listeners].forEach((listener) => listener(account));
  };
  const queueOf = (vault: () => KernelVault | null): KernelAddingQueue =>
    createKernelAdding(() => {
      followAccount();
      const held = vault();
      return held?.store.getState().phase.kind === 'open' ? held : null;
    }, deps.identity);
  const adding = queueOf(() => current);
  deps.watchIdentity(followAccount);

  const vaultNow = (): KernelVault => {
    followAccount();
    current ??= deps.createVault();
    return current;
  };

  let screens = 0;
  let keeps = 0;
  const hold = (vault: KernelVault, queue: KernelAddingQueue, release: () => void): KernelKeepHold => {
    const visibility = (): void => (deps.document.visibilityState === 'hidden' ? vault.hidden() : vault.shown());
    const pageHidden = (): void => vault.hidden();
    const stopState = deps.watchState(vault.stateChanged);
    const stopAdding = vault.store.subscribe(({ readable }, before) => {
      if (readable !== before.readable) void queue.run();
    });
    deps.document.addEventListener('visibilitychange', visibility);
    deps.window.addEventListener('pagehide', pageHidden);
    deps.window.addEventListener('pageshow', visibility);
    visibility();
    let isHeld = true;
    return {
      vault,
      adding: queue,
      exit() {
        if (!isHeld) return;
        isHeld = false;
        stopState();
        stopAdding();
        deps.document.removeEventListener('visibilitychange', visibility);
        deps.window.removeEventListener('pagehide', pageHidden);
        deps.window.removeEventListener('pageshow', visibility);
        release();
      },
    };
  };

  /** Un code par garde (#25160) : son coffre naît fermé, à côté de celui qu'un écran ou un autre lot tient ouvert, et n'arrête ni l'un ni l'autre. */
  const keepApart = (): KernelKeepHold => {
    const vault = deps.createVault();
    const own = { vault, adding: queueOf(() => vault) };
    apart.add(own);
    return hold(vault, own.adding, () => {
      apart.delete(own);
      void vault.leave();
    });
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
      const vault = vaultNow();
      vault.reads(true);
      return hold(vault, adding, () => {
        screens -= 1;
        if (screens === 0) vault.reads(false);
        void vault.leave();
      });
    },
    keep() {
      const shared = vaultNow();
      if (shared.asksCodeOnAdd()) return keepApart();
      keeps += 1;
      const held = hold(shared, adding, () => {
        keeps -= 1;
        if (screens + keeps === 0) void shared.leave();
      });
      return {
        ...held,
        /** Laisse finir les clés de dépôt en route, pour que le prochain ajout ne redemande pas le code ; tout le reste veille encore. Le code exigé à chaque ajout, rien ne l'attend. */
        exit() {
          const pending = shared.asksCodeOnAdd() ? null : (shared.deposits?.settling() ?? null);
          if (pending === null) held.exit();
          else void pending.finally(held.exit);
        },
      };
    },
  };
}
