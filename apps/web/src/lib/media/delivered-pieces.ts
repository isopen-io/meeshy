import { sessionStore, type SessionStoreApi } from '@/lib/api/session';
import { eraseSavedRows, idbGallerySavedRegistry } from '@/lib/gallery/saved-registry';

/**
 * CE QUE MEESHY A LIVRÉ À UN COMPTE (#25951) — téléchargement ou feuille de
 * partage. La question « Enregistrer une copie ? » en dépend hors de la galerie.
 *
 * Sur un navigateur partagé, un compte n'apprend pas ce qu'un autre a
 * enregistré : la clé porte le COMPTE. Ses lignes partent à sa
 * déconnexion, forcée comprise (`account-caches.ts#forgetAccountCaches`), et au
 * changement de compte, que ce chemin-là ne voit pas (`bindDeliveredPieces`) ;
 * celles des autres comptes restent (#8682).
 *
 * Sans compte (invité, visiteur), rien n'est lu ni écrit.
 */
export const DELIVERED_DB_NAME = 'meeshy-delivered';

export type DeliveredPieces = {
  readonly knows: (key: string) => Promise<boolean>;
  readonly remember: (keys: readonly string[]) => Promise<void>;
};

type Place = { readonly session?: SessionStoreApi; readonly factory?: IDBFactory | undefined };

const browserFactory = (): IDBFactory | undefined => (typeof indexedDB === 'undefined' ? undefined : indexedDB);

const accountOf = (session: SessionStoreApi): string | null => {
  const current = session.getState().session;
  return current.status === 'authenticated' ? current.user.id : null;
};

/** Le compte est celui du DÉBUT du geste : parti entre-temps, il ne laisse rien derrière lui. */
export function deliveredPieces({ session = sessionStore, factory = browserFactory() }: Place = {}): DeliveredPieces {
  const saved = idbGallerySavedRegistry(factory, DELIVERED_DB_NAME);
  const owner = accountOf(session);
  const present = (): boolean => owner !== null && accountOf(session) === owner;
  const rowOf = (key: string): string => `${owner}:${key}`;
  return {
    knows: async (key) => present() && (await saved.lookup(rowOf(key))) !== null,
    remember: async (keys) => {
      if (present()) await Promise.all(keys.map((key) => saved.mark(rowOf(key), null)));
    },
  };
}

/** Le compte finit sur l'appareil : ses lignes partent, celles des autres restent ; rejette si la base refuse (#8682). */
export const forgetDeliveredTo = (account: string, factory: IDBFactory): Promise<void> =>
  eraseSavedRows({ factory, database: DELIVERED_DB_NAME }, (key) => key.startsWith(`${account}:`));

/** Posé avec les crochets du cache de l'application (`app-cache-hooks.ts`). */
export function bindDeliveredPieces({ session = sessionStore, factory = browserFactory() }: Place = {}): () => void {
  let account = accountOf(session);
  return session.subscribe(() => {
    const arriving = accountOf(session);
    if (arriving === account) return;
    const leaving = account;
    account = arriving;
    if (leaving === null || factory === undefined) return;
    void forgetDeliveredTo(leaving, factory).catch(() => undefined);
  });
}
