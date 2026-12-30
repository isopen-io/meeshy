import type { DeviceBase, DeviceRows } from './device-records';
import type { OutboxEntry, OutboxState } from './outbox-store';

/**
 * LA FILE DU FIL SUR L'APPAREIL (#14698), **UNE LIGNE PAR MESSAGE** (#8682) —
 * réécrite entière depuis la mémoire d'un onglet, elle perdait le message posé
 * hors ligne dans un autre, fermé depuis. Chaque onglet n'écrit que ce qu'IL
 * change, et ne ressuscite pas ce qu'un autre a retiré.
 */
export const outboxRecordKey = (viewerId: string): string => `thread-outbox:${viewerId}`;

export type StoredOutbox = Readonly<Record<string, readonly OutboxEntry[]>>;
export type StoredSend = {
  readonly conversationId: string;
  readonly entry: OutboxEntry;
  /** Sa place parmi les envois : l'appareil rend ses lignes par clé, et deux messages naissent dans la même milliseconde. */
  readonly rank?: number;
};

const isStoredSend = (row: unknown): row is StoredSend => {
  if (typeof row !== 'object' || row === null) return false;
  const { conversationId, entry } = row as { readonly conversationId?: unknown; readonly entry?: { readonly message?: { readonly clientMessageId?: unknown } } | null };
  return typeof conversationId === 'string' && typeof entry?.message?.clientMessageId === 'string';
};

const idOf = (row: unknown): string | null => (isStoredSend(row) ? row.entry.message.clientMessageId : null);

/** L'ancienne file : un objet, la liste des envois sous chaque conversation. */
const rowsIn = (list: unknown): readonly unknown[] => {
  if (Array.isArray(list)) return list;
  if (typeof list !== 'object' || list === null) return [];
  return Object.entries(list).flatMap(([conversationId, entries]: [string, unknown]) => (Array.isArray(entries) ? entries.map((entry: unknown, rank) => ({ conversationId, entry, rank })) : []));
};

export const outboxRowsOf = (records: DeviceBase, viewerId: string): DeviceRows =>
  records.rows({ prefix: `thread-send:${viewerId}:`, legacyKey: outboxRecordKey(viewerId), idOf, rowsIn });

const rankOf = ({ rank }: StoredSend): number => (typeof rank === 'number' ? rank : -1);

const listed = async (rows: DeviceRows): Promise<readonly StoredSend[]> => (await rows.list()).filter(isStoredSend).sort((a, b) => rankOf(a) - rankOf(b));

const byConversation = (sends: readonly StoredSend[]): StoredOutbox | undefined =>
  sends.length === 0 ? undefined : sends.reduce<StoredOutbox>((held, { conversationId, entry }) => ({ ...held, [conversationId]: [...(held[conversationId] ?? []), entry] }), {});

export const readStoredOutbox = async (records: DeviceBase, viewerId: string): Promise<StoredOutbox | undefined> => byConversation(await listed(outboxRowsOf(records, viewerId)));

/**
 * Rien de ce compte ne reste : ses lignes, puis l'ancienne liste SANS CONDITION. Un onglet d'une version antérieure la
 * réécrit avec des envois déjà repris, que la lecture tait ; sa clé n'est qu'à ce compte.
 */
export async function eraseStoredOutbox(records: DeviceBase, viewerId: string): Promise<void> {
  const rows = outboxRowsOf(records, viewerId);
  try {
    await rows.remove((await listed(rows)).map(({ entry }) => entry.message.clientMessageId));
  } finally {
    await records.save(outboxRecordKey(viewerId), undefined);
  }
}

export type OutboxFollower = {
  readonly viewerId: string;
  /** La file rangée, sans ce que cet onglet en a déjà retiré ; tout ce qu'elle nomme est connu de lui. */
  readonly load: () => Promise<StoredOutbox | undefined>;
  /** Ce qui vient d'être relu est déjà écrit. */
  readonly settle: (state: OutboxState) => void;
  /** Les écritures que ce nouvel état demande, une par envoi changé ou parti. */
  readonly follow: (sends: readonly StoredSend[]) => readonly (() => Promise<void>)[];
  /** Un autre onglet a pu le mener à bout, ou l'effacer avec son compte. */
  readonly holds: (clientMessageId: string) => Promise<boolean>;
};

export function followOutbox(records: DeviceBase, viewerId: string, stored: (entry: OutboxEntry) => OutboxEntry): OutboxFollower {
  const rows = outboxRowsOf(records, viewerId);
  const onDevice = new Set<string>();
  const seen = new Map<string, OutboxEntry>();
  const departed = new Set<string>();
  const ranks = new Map<string, number>();
  const rankFor = (id: string): number => {
    const known = ranks.get(id);
    if (known !== undefined) return known;
    const next = Math.max(-1, ...ranks.values()) + 1;
    ranks.set(id, next);
    return next;
  };
  return {
    viewerId,
    load: async () => {
      const sends = (await listed(rows)).filter(({ entry }) => !departed.has(entry.message.clientMessageId));
      sends.forEach((send) => {
        onDevice.add(send.entry.message.clientMessageId);
        ranks.set(send.entry.message.clientMessageId, rankOf(send));
      });
      return byConversation(sends);
    },
    settle: (state) =>
      Object.values(state.entries)
        .flat()
        .filter(({ message }) => onDevice.has(message.clientMessageId))
        .forEach((entry) => seen.set(entry.message.clientMessageId, entry)),
    follow: (sends) => {
      const kept = new Set(sends.map(({ entry }) => entry.message.clientMessageId));
      const gone = [...seen.keys()].filter((id) => !kept.has(id));
      const changed = sends.filter(({ entry }) => seen.get(entry.message.clientMessageId) !== entry);
      gone.forEach((id) => {
        seen.delete(id);
        ranks.delete(id);
        departed.add(id);
      });
      changed.forEach(({ entry }) => {
        seen.set(entry.message.clientMessageId, entry);
        departed.delete(entry.message.clientMessageId);
        rankFor(entry.message.clientMessageId);
      });
      const removal = async (): Promise<void> => {
        await rows.remove(gone);
        gone.forEach((id) => onDevice.delete(id));
      };
      return [
        ...(gone.length === 0 ? [] : [removal]),
        ...changed.map(({ conversationId, entry }) => async (): Promise<void> => {
          const id = entry.message.clientMessageId;
          const row: StoredSend = { conversationId, entry: stored(entry), rank: rankFor(id) };
          if (onDevice.has(id)) return rows.update(id, row);
          await rows.add(id, row);
          onDevice.add(id);
        }),
      ];
    },
    holds: async (id) => !onDevice.has(id) || (await rows.get(id)) !== undefined,
  };
}
