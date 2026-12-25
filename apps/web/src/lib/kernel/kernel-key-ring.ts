import { bytesOf, wipe, type Bytes } from './bytes';
import type { KernelCategory } from './kernel-wire';

export type KernelKeys = { readonly masterKey: Bytes; readonly categories: ReadonlyMap<KernelCategory, Bytes> };

/**
 * Les clés du coffre, EN MÉMOIRE seulement : aucun stockage du navigateur ne les reçoit. Chaque lecture rend une COPIE,
 * que l'appelant efface : une sortie efface les originaux sur-le-champ sans qu'une opération en vol ne scelle sous une clé
 * remise à zéro. L'époque avance à chaque sortie, et tout ce qui a commencé avant est refusé.
 */
export function createKernelKeyRing() {
  let masterKey: Bytes | null = null;
  let categories = new Map<KernelCategory, Bytes>();
  let token: string | null = null;
  let expiresAt = 0;
  let epoch = 0;

  const erase = (): void => {
    wipe(masterKey, ...categories.values());
    masterKey = null;
    categories = new Map();
  };

  return {
    epoch: (): number => epoch,
    isOpen: (): boolean => masterKey !== null && token !== null,
    isReadable: (category: KernelCategory): boolean => categories.has(category),
    readable: (): readonly KernelCategory[] => [...categories.keys()],
    session: (now: number): string | null => (expiresAt > now ? token : null),
    /** L'échéance de la session en cours : l'écran sort à cet instant plutôt qu'au prochain geste. */
    expiresAt: (): number | null => (token === null ? null : expiresAt),
    masterKey: (): Bytes | null => (masterKey === null ? null : bytesOf(masterKey)),
    categoryKey: (category: KernelCategory): Bytes | null => {
      const key = categories.get(category);
      return key === undefined ? null : bytesOf(key);
    },
    /** `null` si une sortie a eu lieu depuis `at` ; sinon la session remplacée, à révoquer. */
    adopt(at: number, session: { readonly token: string; readonly expiresAt: number }, keys: KernelKeys): { readonly previous: string | null } | null {
      if (epoch !== at) return null;
      const previous = token === session.token ? null : token;
      erase();
      masterKey = bytesOf(keys.masterKey);
      categories = new Map([...keys.categories].map(([category, key]) => [category, bytesOf(key)]));
      token = session.token;
      expiresAt = session.expiresAt;
      return { previous };
    },
    addCategory(at: number, category: KernelCategory, key: Bytes, until: number): boolean {
      if (epoch !== at || token === null || masterKey === null) return false;
      wipe(categories.get(category));
      categories.set(category, bytesOf(key));
      expiresAt = until;
      return true;
    },
    close(closed: readonly KernelCategory[]): void {
      closed.forEach((category) => {
        wipe(categories.get(category));
        categories.delete(category);
      });
    },
    /** Efface tout ; rend le jeton de la session qu'il faut révoquer. */
    forget(): string | null {
      epoch += 1;
      const previous = token;
      erase();
      token = null;
      expiresAt = 0;
      return previous;
    },
  };
}

export type KernelKeyRing = ReturnType<typeof createKernelKeyRing>;
