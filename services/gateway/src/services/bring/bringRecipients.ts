/**
 * L'index des expéditeurs d'un Bring, par destinataire (#14474).
 *
 * Couper « Recevoir des Bring » doit arrêter ce qui sonne déjà vers soi ; l'état d'un
 * Bring n'est indexé que par PAIRE (`bring:pair:<from>:<to>`), et retrouver les paires
 * d'un destinataire par motif exigerait un `KEYS` — qui parcourt tout Redis, bloque
 * l'adaptateur Socket.IO et les budgets qui le partagent, et rate des clés sous Redis
 * Cluster. D'où un ensemble par destinataire, à une seule clé : `SADD` à l'envoi, durée
 * de vie de la fenêtre de sonnerie, `SMEMBERS` à la coupure.
 *
 * Sans client Redis (tests, développement), un index de PROCESSUS tient le même rôle,
 * comme le repli mémoire du `CacheStore`.
 */
import type { Redis } from 'ioredis';
import type { BringPin, BringRecipientIndex } from './bringService';

const recipientKey = (toUserId: string) => `bring:to:${toUserId}`;

/**
 * Le registre des Brings vivants d'un destinataire (#23426) : un hachage SANS durée de vie, champ =
 * `<expéditeur>:<bringId>`, valeur = `<échéance en ms>:<état>`. La production tourne en `volatile-lru`, qui n'évince
 * que les clés à durée de vie : celle-ci reste, et un blocage retrouve un Bring dont la paire a disparu — chacun de
 * ceux d'un même expéditeur, puisqu'une paire évincée laisse un second appui créer un second Bring.
 *
 * Il ne garde rien au-delà de l'échéance plus un balayage : l'arrêt et le retrait retirent leur entrée, chaque
 * épinglage retire les échues du destinataire, et l'index des ÉCHÉANCES (`bring:live:due`, un ensemble trié sans
 * durée de vie, score = la plus tardive des échéances du destinataire) mène le balayage périodique aux seuls
 * destinataires dont tout est échu — y compris le Bring qui s'est tu de lui-même, sans arrêt ni retrait.
 */
const liveKey = (toUserId: string) => `bring:live:${toUserId}`;
const DUE_KEY = 'bring:live:due';
const SWEEP_BATCH = 500;

const PRUNE_SCRIPT = `
local entries = redis.call('HGETALL', KEYS[1])
for i = 1, #entries, 2 do
  local due = tonumber(string.match(entries[i + 1], '^(%d+):'))
  if due == nil or due <= tonumber(ARGV[1]) then redis.call('HDEL', KEYS[1], entries[i]) end
end
return 1`;

/** Retire le destinataire de l'index des échéances seulement si aucun épinglage ne l'a repoussé entre-temps. */
const FORGET_DUE_SCRIPT = `
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if score and tonumber(score) <= tonumber(ARGV[2]) then redis.call('ZREM', KEYS[1], ARGV[1]) return 1 end
return 0`;

const pinField = (fromUserId: string, bringId: string) => `${fromUserId}:${bringId}`;
const senderOfField = (field: string) => field.split(':')[0];
const encodePin = (entry: BringPin): string => `${Math.floor(entry.expiresAtMs)}:${entry.state}`;

/** L'état d'une valeur épinglée, s'il n'est pas échu à `nowMs`. */
function livePinState(raw: string | null | undefined, nowMs: number): string | null {
  const match = raw ? /^(\d+):([\s\S]*)$/.exec(raw) : null;
  return match && Number(match[1]) > nowMs ? match[2] : null;
}

/** Les états vivants épinglés par `fromUserId`, lus dans les entrées d'un hachage. */
const liveStatesOf = (entries: Iterable<readonly [string, string]>, fromUserId: string, nowMs: number): string[] =>
  [...entries]
    .filter(([field]) => senderOfField(field) === fromUserId)
    .map(([, raw]) => livePinState(raw, nowMs))
    .filter((state): state is string => state !== null);

export function redisBringRecipients(client: Redis, now: () => number = Date.now): BringRecipientIndex {
  return {
    add: async (toUserId, fromUserId, ttlSeconds) => {
      const replies = await client.multi().sadd(recipientKey(toUserId), fromUserId).expire(recipientKey(toUserId), ttlSeconds).exec();
      const failure = (replies ?? []).find(([error]) => error !== null)?.[0];
      if (replies === null || failure) throw failure ?? new Error('bring recipient index not written');
    },
    senders: async (toUserId) => {
      const [indexed, pinned] = await Promise.all([client.smembers(recipientKey(toUserId)), client.hkeys(liveKey(toUserId))]);
      return [...new Set([...indexed, ...pinned.map(senderOfField)])];
    },
    pin: async (entry) => {
      const key = liveKey(entry.toUserId);
      await client.hset(key, pinField(entry.fromUserId, entry.bringId), encodePin(entry));
      await client.zadd(DUE_KEY, 'GT', Math.floor(entry.expiresAtMs), entry.toUserId);
      await client.eval(PRUNE_SCRIPT, 1, key, String(now()));
    },
    pinned: async (toUserId, fromUserId) => liveStatesOf(Object.entries(await client.hgetall(liveKey(toUserId))), fromUserId, now()),
    unpin: async (toUserId, fromUserId, bringId) => {
      await client.hdel(liveKey(toUserId), pinField(fromUserId, bringId));
    },
    sweep: async () => {
      const at = now();
      const due = await client.zrangebyscore(DUE_KEY, '-inf', at, 'LIMIT', 0, SWEEP_BATCH);
      for (const toUserId of due) {
        await client.eval(PRUNE_SCRIPT, 1, liveKey(toUserId), String(at));
        await client.eval(FORGET_DUE_SCRIPT, 1, DUE_KEY, toUserId, String(at));
      }
      return due.length;
    },
  };
}

const SWEEP_ABOVE = 1000;

export function memoryBringRecipients(now: () => number = Date.now): BringRecipientIndex {
  const index = new Map<string, Map<string, number>>();
  const pins = new Map<string, Map<string, string>>();
  const pinsOf = (toUserId: string): Map<string, string> => pins.get(toUserId) ?? new Map<string, string>();
  const live = (toUserId: string): Map<string, number> => {
    const senders = index.get(toUserId) ?? new Map<string, number>();
    const at = now();
    [...senders].filter(([, expiresAt]) => expiresAt <= at).forEach(([fromUserId]) => senders.delete(fromUserId));
    if (senders.size === 0) index.delete(toUserId);
    return senders;
  };
  return {
    add: async (toUserId, fromUserId, ttlSeconds) => {
      if (index.size > SWEEP_ABOVE) [...index.keys()].forEach(live);
      const senders = live(toUserId);
      senders.set(fromUserId, now() + ttlSeconds * 1000);
      index.set(toUserId, senders);
    },
    senders: async (toUserId) => [...new Set([...live(toUserId).keys(), ...[...pinsOf(toUserId).keys()].map(senderOfField)])],
    pin: async (entry) => {
      const at = now();
      const kept = [...pinsOf(entry.toUserId)].filter(([, raw]) => livePinState(raw, at) !== null);
      pins.set(entry.toUserId, new Map([...kept, [pinField(entry.fromUserId, entry.bringId), encodePin(entry)]]));
    },
    pinned: async (toUserId, fromUserId) => liveStatesOf(pinsOf(toUserId), fromUserId, now()),
    unpin: async (toUserId, fromUserId, bringId) => {
      const left = [...pinsOf(toUserId)].filter(([field]) => field !== pinField(fromUserId, bringId));
      if (left.length === 0) pins.delete(toUserId);
      else pins.set(toUserId, new Map(left));
    },
    sweep: async () => {
      const at = now();
      const swept = [...pins].filter(([, entries]) => [...entries.values()].every((raw) => livePinState(raw, at) === null));
      swept.forEach(([toUserId]) => pins.delete(toUserId));
      return swept.length;
    },
  };
}

const processIndex = memoryBringRecipients();

/** L'index que sert le magasin : son ensemble Redis s'il en a un, sinon celui du processus. */
export function bringRecipientsOf(store: { readonly getNativeClient?: () => Redis | null }): BringRecipientIndex {
  const client = typeof store.getNativeClient === 'function' ? store.getNativeClient() : null;
  return client ? redisBringRecipients(client) : processIndex;
}
