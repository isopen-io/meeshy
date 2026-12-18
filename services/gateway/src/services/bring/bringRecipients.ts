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
 * Le registre des Brings vivants d'un destinataire (#23426) : un hachage SANS durée de vie, champ = expéditeur,
 * valeur = `<échéance en ms>:<état>`. La production tourne en `volatile-lru`, qui n'évince que les clés à durée de
 * vie : celle-ci reste, et un blocage retrouve un Bring dont la paire a disparu. Il ne grossit pas : chaque
 * épinglage retire les entrées échues du même destinataire, et l'arrêt comme le retrait retirent la leur.
 */
const liveKey = (toUserId: string) => `bring:live:${toUserId}`;

const PIN_SCRIPT = `
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
local entries = redis.call('HGETALL', KEYS[1])
for i = 1, #entries, 2 do
  local due = tonumber(string.match(entries[i + 1], '^(%d+):'))
  if due == nil or due <= tonumber(ARGV[3]) then redis.call('HDEL', KEYS[1], entries[i]) end
end
return 1`;

const UNPIN_SCRIPT = `
local value = redis.call('HGET', KEYS[1], ARGV[1])
if value and string.find(value, ARGV[2], 1, true) then redis.call('HDEL', KEYS[1], ARGV[1]) return 1 end
return 0`;

const encodePin = (entry: BringPin): string => `${Math.floor(entry.expiresAtMs)}:${entry.state}`;

/** L'état d'une valeur épinglée, s'il n'est pas échu à `nowMs`. */
function livePinState(raw: string | null, nowMs: number): string | null {
  const match = raw === null ? null : /^(\d+):([\s\S]*)$/.exec(raw);
  return match && Number(match[1]) > nowMs ? match[2] : null;
}

const bringIdMarker = (bringId: string) => `"bringId":${JSON.stringify(bringId)}`;

export function redisBringRecipients(client: Redis, now: () => number = Date.now): BringRecipientIndex {
  return {
    add: async (toUserId, fromUserId, ttlSeconds) => {
      const replies = await client.multi().sadd(recipientKey(toUserId), fromUserId).expire(recipientKey(toUserId), ttlSeconds).exec();
      const failure = (replies ?? []).find(([error]) => error !== null)?.[0];
      if (replies === null || failure) throw failure ?? new Error('bring recipient index not written');
    },
    senders: async (toUserId) => {
      const [indexed, pinned] = await Promise.all([client.smembers(recipientKey(toUserId)), client.hkeys(liveKey(toUserId))]);
      return [...new Set([...indexed, ...pinned])];
    },
    pin: async (entry) => {
      await client.eval(PIN_SCRIPT, 1, liveKey(entry.toUserId), entry.fromUserId, encodePin(entry), String(now()));
    },
    pinned: async (toUserId, fromUserId) => livePinState(await client.hget(liveKey(toUserId), fromUserId), now()),
    unpin: async (toUserId, fromUserId, bringId) => {
      await client.eval(UNPIN_SCRIPT, 1, liveKey(toUserId), fromUserId, bringIdMarker(bringId));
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
    senders: async (toUserId) => [...new Set([...live(toUserId).keys(), ...pinsOf(toUserId).keys()])],
    pin: async (entry) => {
      const at = now();
      const kept = [...pinsOf(entry.toUserId)].filter(([, raw]) => livePinState(raw, at) !== null);
      pins.set(entry.toUserId, new Map([...kept, [entry.fromUserId, encodePin(entry)]]));
    },
    pinned: async (toUserId, fromUserId) => livePinState(pinsOf(toUserId).get(fromUserId) ?? null, now()),
    unpin: async (toUserId, fromUserId, bringId) => {
      const current = pinsOf(toUserId);
      if (!current.get(fromUserId)?.includes(bringIdMarker(bringId))) return;
      const left = [...current].filter(([sender]) => sender !== fromUserId);
      if (left.length === 0) pins.delete(toUserId);
      else pins.set(toUserId, new Map(left));
    },
  };
}

const processIndex = memoryBringRecipients();

/** L'index que sert le magasin : son ensemble Redis s'il en a un, sinon celui du processus. */
export function bringRecipientsOf(store: { readonly getNativeClient?: () => Redis | null }): BringRecipientIndex {
  const client = typeof store.getNativeClient === 'function' ? store.getNativeClient() : null;
  return client ? redisBringRecipients(client) : processIndex;
}
