import { KERNEL_KEPT_FOLDER } from '@meeshy/shared/types/kernel-kept';

import type { KernelDepositRing } from './kernel-deposit-ring';
import { isOfFolder } from './kernel-separate-shelves';
import { moveKept, type KernelKeptMove, type KernelKeptMoved, type KernelMovingHost } from './kernel-kept-moving';
import { KernelApartNotEmptied, KernelCategoryClosed, type KernelProblem } from './kernel-laws';
import type { KernelService } from './kernel-service';
import type { KernelFolder, KernelSeparateFolder, KernelStatus } from './kernel-wire';

/** Ce qui a empêché un rangement, dossier par dossier. */
export type KernelApartProblems = ReadonlyMap<KernelSeparateFolder, KernelProblem>;

/** Ce que le rangement demande au coffre et à sa bibliothèque. */
export type KernelApartHost = KernelMovingHost & {
  status(): KernelStatus | null;
  isReadable(folder: KernelFolder): boolean;
  /** Sa liste est à relire depuis le début. */
  isStale(folder: KernelFolder): boolean;
  /** Le dossier commun existe et sa clé est tenue. */
  ensureKept(): Promise<void>;
  /** Un dossier sans code propre et sa clé, créés s'ils manquent ; `false` : il a déjà son code. */
  ensureSeparate(folder: KernelSeparateFolder): Promise<boolean>;
  refresh(): Promise<void>;
  handle(error: unknown): KernelProblem;
  /** Ces éléments sont désormais là : les listes tenues le suivent. */
  relocated(ids: readonly string[], to: KernelFolder): void;
  /** Nul ne sait où en sont ces dossiers : leurs listes se relisent. */
  unsettled(folders: readonly KernelFolder[]): void;
  readonly deposits: KernelDepositRing | null;
};

/**
 * **Les genres gardés à part, sous leur propre code (#26896)** : ce qui va et vient entre eux et le dossier commun, mêmes règles que
 * `KernelApartFolders` d'iOS. Un ajout va TOUJOURS au dossier commun, pour que garder ne demande jamais ce code ; il rejoint son
 * dossier quand celui-ci s'ouvre. Un genre sans code propre n'a rien à tenir à part : ce qu'on y trouve revient.
 */
export function createKernelApart(service: KernelService, host: KernelApartHost) {
  /** Ce que comptait le dossier commun au dernier rangement : un ajout le change. */
  let tidiedAt: ReadonlyMap<KernelSeparateFolder, number> = new Map();
  /** Sans code propre, et pourtant pas vidés : on ne recommence pas tant que leur compte ne bouge pas. */
  let stuckAt: ReadonlyMap<KernelSeparateFolder, number> = new Map();
  let queue: Promise<unknown> = Promise.resolve();

  const common = (): number => host.status()?.kept?.itemCount ?? 0;

  /** Un rangement à la fois : deux de front se disputeraient les mêmes lignes. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };

  const move = async (moving: KernelKeptMove): Promise<KernelKeptMoved> => {
    const startedAt = host.epoch();
    try {
      const moved = await moveKept(service, host, moving);
      if (moved.ids.length > 0) {
        host.relocated(moved.ids, moving.to);
        await host.refresh();
      }
      return moved;
    } catch (error) {
      // Coupé à mi-chemin, une partie a pu passer de l'autre côté : les deux listes se relisent.
      if (host.epoch() === startedAt) {
        host.unsettled([moving.from, moving.to]);
        await host.refresh();
      }
      throw error;
    }
  };

  /** Ce que le dossier commun tient de ce genre vient ici. */
  const tidy = async (folder: KernelSeparateFolder): Promise<void> => {
    const { deposits } = host;
    const session = host.session();
    // Un message dont le retrait est dû s'efface où qu'il soit, le dossier commun fût-il vide ; tant qu'il l'est, il ne se range nulle part.
    if ((await deposits?.withdraw((itemId) => service.deleteItem(itemId, session))) === true) await host.refresh();
    if (common() > 0) {
      await host.ensureKept();
      // Un ajout sans code ne change de dossier qu'une fois remis sous la clé du dossier commun.
      if ((host.status()?.deposit?.unconverted ?? 0) > 0) await deposits?.convert();
      const owed = deposits?.owed() ?? [];
      await move({ from: KERNEL_KEPT_FOLDER, to: folder, belongs: ({ id }, reading) => !owed.includes(id) && isOfFolder(folder, reading) });
    }
    if (host.isReadable(folder)) tidiedAt = new Map([...tidiedAt, [folder, common()]]);
  };

  const bringBack = async (folder: KernelSeparateFolder): Promise<void> => {
    if (!(await host.ensureSeparate(folder))) return;
    await host.ensureKept();
    const { left } = await move({ from: folder, to: KERNEL_KEPT_FOLDER });
    if (left > 0) stuckAt = new Map([...stuckAt, [folder, left]]);
  };

  const settle = async (startedAt: number): Promise<KernelApartProblems> => {
    const problems = new Map<KernelSeparateFolder, KernelProblem>();
    const isHere = (): boolean => host.epoch() === startedAt;
    for (const { folder, mode, itemCount } of host.status()?.apart ?? []) {
      if (!isHere()) break;
      const isOwn = mode === 'OWN_CODE';
      const isDue = isOwn ? host.isReadable(folder) && (tidiedAt.get(folder) !== common() || host.isStale(folder)) : itemCount > 0 && stuckAt.get(folder) !== itemCount;
      if (!isDue) continue;
      await (isOwn ? tidy(folder) : bringBack(folder)).catch((error: unknown) => {
        // Refermé pendant qu'il se rangeait : il n'y a plus rien à en dire, et rien d'autre ne se ferme.
        if (isHere() && !(isOwn && !host.isReadable(folder))) problems.set(folder, host.handle(error));
      });
    }
    return isHere() ? problems : new Map();
  };

  return {
    /** Range ce qui doit l'être ; rend ce qui l'a empêché. */
    settle(): Promise<KernelApartProblems> {
      const startedAt = host.epoch();
      return inTurn(() => settle(startedAt));
    },
    /** Tout revient au dossier commun avant que le code se retire, quoi que dise le compte servi. Lève si quelque chose reste. */
    async empty(folder: KernelSeparateFolder): Promise<void> {
      if (!host.isReadable(folder)) throw new KernelCategoryClosed();
      await inTurn(async () => {
        tidiedAt = new Map([...tidiedAt].filter(([tidied]) => tidied !== folder));
        await host.ensureKept();
        const { left } = await move({ from: folder, to: KERNEL_KEPT_FOLDER });
        host.unsettled([folder, KERNEL_KEPT_FOLDER]);
        if (left > 0) throw new KernelApartNotEmptied();
      });
    },
    closed(folders: readonly KernelFolder[]): void {
      tidiedAt = new Map([...tidiedAt].filter(([folder]) => !folders.includes(folder)));
    },
    forget(): void {
      tidiedAt = new Map();
      stuckAt = new Map();
      queue = Promise.resolve();
    },
  };
}
