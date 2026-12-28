import type { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { IDENTITIES_BATCH, type PersonIdentitiesLoad } from '@/lib/api/person-identities';
import type { SocketClient } from '@/lib/net/socket';
import { safeLocalStorage, type SafeStorage } from '@/lib/storage';

import type { KnownPeopleStore, KnownPersonEntry } from './known-people-store';

/**
 * **AU RETOUR EN LIGNE, LES INTERLOCUTEURS DES DIRECTES SONT RELUS** (#23311,
 * miroir d'`InterlocutorIdentityRepainter.revalidate` iOS).
 *
 * `user:identity-updated` n'atteint qu'un client CONNECTÉ : un nom, une photo
 * ou un contour changés pendant qu'il était hors ligne n'arrivent par aucun
 * événement, et le delta de liste ne resert pas une conversation dont seule
 * l'identité d'un participant a changé. À chaque authentification du socket
 * (et à la liaison elle-même), les interlocuteurs des directes de la liste en
 * cache sont relus par lot (`users.identities`) quelle que soit la version
 * tenue, au plus {@link REVALIDATION_LIMIT}, au plus une fois par
 * {@link REVALIDATION_INTERVAL_MS} — que la capacité `identity-ref` soit
 * annoncée ou non. Le budget de la route compte les identifiants DISTINCTS du
 * jour : relire les mêmes ne coûte rien.
 *
 * Seule une rangée EN RETARD est repeinte (`repaint`, que l'application
 * remplit de `repaintKnownIdentity` — la loi de `user:identity-updated`,
 * injectée pour que ce module chargé à la demande n'importe pas le chunk
 * `realtime`) : une liste déjà juste garde son identité, aucun rendu inutile.
 * Un échec de la route ne touche à rien et n'est pas rejoué.
 *
 * La date de la dernière relecture RÉUSSIE se garde sur l'appareil, par compte (#26652) : recharger la page dans les cinq
 * minutes ne relit pas les mêmes personnes. Un autre compte, une date à venir (horloge reculée) ou un stockage refusé
 * relisent comme avant.
 */
export const REVALIDATION_LIMIT = 300;
export const REVALIDATION_INTERVAL_MS = 300_000;

const CONVERSATIONS_KEY = ['conversations'] as const;

type Loose = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const rowsOf = (data: unknown): readonly unknown[] => {
  if (Array.isArray(data)) return data;
  if (!isRecord(data) || !Array.isArray(data['pages'])) return [];
  return data['pages'].flatMap((page: unknown) => (isRecord(page) && Array.isArray(page['conversations']) ? page['conversations'] : []));
};

const participantsOf = (row: unknown): readonly unknown[] => (isRecord(row) && Array.isArray(row['participants']) ? row['participants'] : []);

const peerOf = (row: unknown, viewerId: string): string | null => {
  if (!isRecord(row) || row['type'] !== 'direct') return null;
  const ids = participantsOf(row).map((participant) => (isRecord(participant) ? text(participant['userId']) : null));
  return ids.find((id): id is string => id !== null && id !== viewerId) ?? null;
};

/** Les interlocuteurs des directes d'une liste en cache, dans l'ordre de la liste, une fois chacun, au plus `limit`. */
export function directPeerIds(data: unknown, viewerId: string, limit: number = REVALIDATION_LIMIT): readonly string[] {
  const ids = rowsOf(data).flatMap((row) => {
    const peer = peerOf(row, viewerId);
    return peer === null ? [] : [peer];
  });
  return [...new Set(ids)].slice(0, limit);
}

const accountsOf = (data: unknown, id: string): readonly Loose[] =>
  rowsOf(data).flatMap((row) =>
    participantsOf(row).flatMap((participant) =>
      isRecord(participant) && participant['userId'] === id && isRecord(participant['user']) ? [participant['user']] : [],
    ),
  );

/** La liste montre-t-elle de `person` autre chose que son identité servie ? */
const listLags = (data: unknown, person: KnownPersonEntry): boolean =>
  accountsOf(data, person.id).some(
    (account) =>
      account['username'] !== person.username || (account['displayName'] ?? null) !== person.displayName || (account['avatar'] ?? null) !== person.avatar,
  );

const batchesOf = (ids: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(ids.length / IDENTITIES_BATCH) }, (_, index) => ids.slice(index * IDENTITIES_BATCH, (index + 1) * IDENTITIES_BATCH));

const REVALIDATED_KEY = 'meeshy.interlocutors.revalidated';

function keptRevalidation(storage: SafeStorage, account: string): number | null {
  try {
    const held: unknown = JSON.parse(storage.getItem(REVALIDATED_KEY) ?? 'null');
    return isRecord(held) && held['account'] === account && typeof held['at'] === 'number' ? held['at'] : null;
  } catch {
    return null;
  }
}

function keepRevalidation(storage: SafeStorage, account: string, at: number): void {
  try {
    storage.setItem(REVALIDATED_KEY, JSON.stringify({ account, at }));
  } catch {
    /* Stockage plein : la prochaine page relira. */
  }
}

export type InterlocutorRevalidationDeps = {
  readonly store: KnownPeopleStore;
  readonly load: PersonIdentitiesLoad;
  readonly queryClient: QueryClient;
  readonly viewerId: () => string;
  readonly repaint: (entry: KnownPersonEntry) => void;
  readonly now?: () => number;
  readonly intervalMs?: number;
  readonly storage?: SafeStorage;
};

export type InterlocutorRevalidation = {
  readonly revalidate: (options?: { readonly force?: boolean }) => Promise<void>;
};

export function createInterlocutorRevalidation(deps: InterlocutorRevalidationDeps): InterlocutorRevalidation {
  const now = deps.now ?? Date.now;
  const interval = deps.intervalMs ?? REVALIDATION_INTERVAL_MS;
  const storage = deps.storage ?? safeLocalStorage();
  let last: { readonly account: string; readonly at: number } | null = null;

  const isRecent = (account: string, at: number): boolean => {
    const held = last?.account === account ? last.at : keptRevalidation(storage, account);
    return held !== null && at >= held && at - held < interval;
  };

  const revalidateBatch = async (ids: readonly string[]): Promise<boolean> => {
    const before = new Map(ids.map((id) => [id, deps.store.person(id)?.identityVersion ?? null] as const));
    const result = await deps.load(ids).catch(() => null);
    if (result === null || !result.ok) return false;
    deps.store.remember(result.data);
    result.data.forEach((served) => {
      const entry = deps.store.person(served.id);
      if (entry === null) return;
      const stale = entry.identityVersion !== before.get(served.id) || listLags(deps.queryClient.getQueryData(CONVERSATIONS_KEY), entry);
      if (stale) deps.repaint(entry);
    });
    return true;
  };

  return {
    revalidate: async (options = {}) => {
      const at = now();
      const account = deps.viewerId();
      if (options.force !== true && isRecent(account, at)) return;
      const ids = directPeerIds(deps.queryClient.getQueryData(CONVERSATIONS_KEY), account);
      if (ids.length === 0) return;
      last = { account, at };
      const read = await Promise.all(batchesOf(ids).map(revalidateBatch));
      if (read.every((ok) => ok)) keepRevalidation(storage, account, at);
    },
  };
}

/** Chaque (ré)authentification du socket — et la liaison elle-même — relit les interlocuteurs. */
export function bindInterlocutorRevalidation(params: { readonly socket: SocketClient; readonly revalidation: InterlocutorRevalidation }): () => void {
  const { socket, revalidation } = params;
  const onAuthenticated = (): void => {
    void revalidation.revalidate().catch(() => undefined);
  };
  socket.on<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
  onAuthenticated();
  return () => socket.off<unknown>(SERVER_EVENTS.AUTHENTICATED, onAuthenticated);
}
