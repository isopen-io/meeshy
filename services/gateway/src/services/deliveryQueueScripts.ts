import {
  DELIVERY_QUEUE_MAX_PER_USER,
  DELIVERY_QUEUE_MESSAGE_INDEX_PREFIX,
  DELIVERY_QUEUE_PREFIX,
  DELIVERY_QUEUE_TTL_SECONDS,
  type QueuedMessagePayload,
} from '@meeshy/shared/types/delivery-queue';
import type { Redis } from 'ioredis';
import { carriesMessageText } from '../socketio/queuedEventContract';
import { normalizedEventType } from './deliveryQueueOrdering';

/**
 * Les scripts que la file hors ligne joue DANS Redis, et les clés qu'ils
 * touchent. Redis exécute un script à la fois : ce qu'un script coûte, tous les
 * autres clients de Redis l'attendent.
 */

/**
 * L'index d'identités d'une file (#26458) : une clé HORS de
 * `DELIVERY_QUEUE_PREFIX`, que `cleanup()` balaie comme des listes.
 */
const DELIVERY_QUEUE_IDENTITIES_PREFIX = 'delivery:identities:';

export function queueKey(userId: string): string {
  return `${DELIVERY_QUEUE_PREFIX}${userId}`;
}

const identitiesKeyOf = (key: string): string =>
  `${DELIVERY_QUEUE_IDENTITIES_PREFIX}${key.slice(DELIVERY_QUEUE_PREFIX.length)}`;

/**
 * La clé de l'index inverse d'un message (#16706).
 *
 * Son préfixe est DÉLIBÉRÉMENT hors de `DELIVERY_QUEUE_PREFIX` : `cleanup()`
 * balaie `SCAN MATCH ${DELIVERY_QUEUE_PREFIX}*` et fait un `LRANGE` sur chaque
 * clé appariée. Un `SET` y répondrait `WRONGTYPE`, l'exception tomberait dans le
 * `catch` du balayage, et le nettoyage de TOUTES les files s'arrêterait — un
 * index posé pour empêcher le clair de survivre 48 h aurait désarmé la seule
 * unité qui le fait expirer. Détail : `DELIVERY_QUEUE_MESSAGE_INDEX_PREFIX`.
 */
export function messageIndexKey(messageId: string): string {
  return `${DELIVERY_QUEUE_MESSAGE_INDEX_PREFIX}${messageId}`;
}

/**
 * La marque d'un message détruit (#26458) : une prise rendue après sa destruction, par n'importe quelle passerelle, ne
 * ramène pas son texte. Une prise vit au plus le temps d'un rejeu ; dix minutes le dépassent largement.
 */
const DESTROYED_MARK_TTL_SECONDS = 600;
const destroyedKeyOf = (messageId: string): string => `delivery:destroyed:${messageId}`;

/** Marque le message détruit, PUIS rend les comptes dont la file peut le porter. */
export async function markDestroyed(redis: Redis, messageId: string): Promise<string[]> {
  const [, holders] = await Promise.all([
    redis.set(destroyedKeyOf(messageId), '1', 'EX', DESTROYED_MARK_TTL_SECONDS),
    redis.smembers(messageIndexKey(messageId)),
  ]);
  return holders;
}

// L'INDEX D'IDENTITÉS — ce qui rend le coût d'une mise en file indépendant de
// la longueur de la file. Chercher un doublon relisait et décodait TOUTE la
// file à chaque ajout : jusqu'à 500 entrées, pour un message vers un salon de
// 490 absents, 490 fois de suite.
//
// Un HASH : un champ par (eventType, dedup identity) présent, et le champ vide
// `''` pour le NOMBRE d'entrées que l'index couvre. Tant que ce nombre égale
// `LLEN`, l'index dit vrai ; sinon — file d'avant ce lot, script d'une version
// précédente, clé évincée seule — il est reconstruit depuis la file, qui reste
// l'unique vérité. Un index faux ne perd donc jamais d'entrée : au pire un
// doublon entre, et le drain le replie (`collapseCrossSliceDuplicates`).
// `'\\n'` : un seul antislash couperait la chaîne Lua en deux dans ce gabarit, et
// Redis refuserait le script ENTIER.
const IDENTITY_INDEX_LUA = `
local function identityOf(raw)
  local ok, decoded = pcall(cjson.decode, raw)
  if not ok or type(decoded) ~= 'table' then return nil end
  return tostring(decoded.eventType or 'new') .. '\\n' .. tostring(decoded.dedupKey or decoded.messageId)
end
`.trim();

// Atomically read-all + delete in a single Redis round-trip.
// Using eval (Lua) instead of pipeline prevents duplicate delivery
// when two workers race to drain the same key simultaneously.
const DRAIN_LUA = `
local entries = redis.call('LRANGE', KEYS[1], 0, -1)
redis.call('DEL', KEYS[1], KEYS[2])
return entries
`.trim();

// Idempotent-vs-superseding enqueue, keyed on (dedup identity, eventType).
// The dedup identity is the entry's `dedupKey` if set, else its `messageId` —
// a queued 'new' must NOT block a later 'edited' or 'deleted' for the same
// message — those are distinct events that must all replay on drain, in FIFO
// order, so the recipient's final state matches the sender's (edit/delete
// after an offline 'new' must not be dropped). Reactions set `dedupKey` to
// something finer than messageId (see QueuedMessagePayload.dedupKey) so two
// different reactors on the same message don't collapse into one entry.
//
// 'new' is the only truly IMMUTABLE eventType (a retry of an identical event) —
// a matching 'new' is dropped (return 0), keeping the first entry. Every other
// eventType ('edited'/'deleted'/'reaction-added'/'reaction-removed') is
// MUTABLE: the LATEST payload must win. A message edited twice while a
// recipient is offline enqueues two 'edited' entries under the same dedup
// identity; keeping the first would replay stale intermediate content on
// drain. So a matching mutable entry is SUPERSEDED (return 2) rather than
// dropped — preserving the one-entry-per-(dedup identity, eventType) invariant
// the drain/prune paths rely on while carrying the newest content and
// enqueuedAt.
//
// The superseded entry is REMOVED from its old slot and re-pushed at the TAIL,
// rather than overwritten in place. The two are equivalent for the drain, which
// re-sorts by `enqueuedAt` — but only the tail form keeps slot order equal to
// arrival order, and that equality is what makes the bound below correct: an
// entry superseded in place carries the NEWEST enqueuedAt while sitting at the
// OLDEST slot, so a slot-ordered trim would evict the freshest edit/delete/
// reaction and strand the recipient on stale content. (Exactly the array-slot-
// vs-enqueuedAt divergence the memory path documents at its own eviction.)
// The value is unique per (dedup identity, eventType) — the invariant this
// script maintains and PRUNE_STALE_LUA already relies on — so `LREM … 1 entry`
// removes precisely the entry being superseded.
//
// The list is bounded to DELIVERY_QUEUE_MAX_PER_USER after every push, from the
// HEAD: the newest N arrivals stay. See DELIVERY_QUEUE_MAX_PER_USER for the
// three costs this bounds. The supersede path needs no trim — it removes one
// entry and pushes one, leaving the length unchanged. LPOP rather than LTRIM:
// each evicted entry also leaves the identity index (IDENTITY_INDEX_LUA).
//
// #16706 — l'INDEX INVERSE `messageId -> clés de file` s'écrit ICI, dans le
// MÊME script, et c'est tout l'argument de cette piste : le tableau de coûts de
// l'issue la chiffrait à « une écriture Redis de plus par destinataire hors
// ligne, sur le chemin le plus chaud », ce qui est vrai d'une COMMANDE et faux
// d'un ALLER-RETOUR. Deux `redis.call` de plus dans un script déjà en vol ne
// coûtent pas une latence réseau ; un `sadd` séparé en coûterait une, et
// DOUBLERAIT le chemin d'enfilage, qui fait déjà une passe par destinataire.
//
// Il n'est écrit que pour les familles qui portent du TEXTE (ARGV[6] === '1',
// décidé par `carriesMessageText` côté TypeScript) : une suppression, une
// épingle ou une réaction n'a pas de clair à purger, donc rien à indexer.
//
// Il est écrit sur les TROIS issues, y compris le dédoublonnage (`return 0`) où
// rien d'autre n'est écrit. Ce n'est pas une symétrie décorative : la seule
// chose que `return 0` prouve est que l'entrée EST déjà en file, et un index qui
// aurait expiré pendant que son entrée survit est exactement l'état où le clair
// redevient introuvable. Deux commandes sur un chemin rare achètent la seule
// propriété qui compte — l'index ne meurt pas avant ce qu'il désigne.
//
// Returns a PAIR — `{code, lengthAfterPush}`. The code is what it always was:
// 1 when pushed as a new entry, 0 when an identical 'new' was deduped, 2 when a
// mutable entry was superseded. The second element is the length `RPUSH` just
// returned, and it exists so the eviction at the bound above stops being
// INVISIBLE (#18733): everything else on this path logs — dedup, supersede,
// memory fallback, map full, malformed entry — while the trim that DESTROYS
// replay for a recipient said nothing, with the value already in hand. It costs
// no extra command: RPUSH returns the length anyway.
//
// It is a second element rather than a fourth code VALUE so that `1` keeps
// meaning « pushed » whatever the bound did. It is 0 on the two branches that
// trim nothing — dedup pushes nothing, supersede removes one and pushes one, so
// neither destroys anything — and TypeScript reads 0 as « not measured », never
// as « the queue is empty » (see `readBoundedPushReply`).
// KEYS[1] = queue key, KEYS[2] = message index key, KEYS[3] = identity index key,
// ARGV[1] = serialized entry, ARGV[2] = dedup id,
// ARGV[3] = TTL, ARGV[4] = normalized eventType, ARGV[5] = max entries per user,
// ARGV[6] = '1' when the entry carries message text, ARGV[7] = queue key (index member),
// ARGV[8] = the dedup id as it reads inside a serialized entry
const ENQUEUE_DEDUP_LUA = `
${IDENTITY_INDEX_LUA}
local ttl, cap = tonumber(ARGV[3]), tonumber(ARGV[5])
local identity = ARGV[4] .. '\\n' .. ARGV[2]
local function indexHolder()
  if ARGV[6] == '1' then
    redis.call('SADD', KEYS[2], ARGV[7])
    redis.call('EXPIRE', KEYS[2], ttl)
  end
end
local function rebuildIdentities(covered)
  redis.call('DEL', KEYS[3])
  for i, entry in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do
    local known = identityOf(entry)
    if known then redis.call('HSET', KEYS[3], known, '1') end
  end
  redis.call('HSET', KEYS[3], '', covered)
  redis.call('EXPIRE', KEYS[3], ttl)
end
local function alreadyQueued()
  if redis.call('HEXISTS', KEYS[3], identity) == 0 then return nil end
  for i, entry in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do
    if string.find(entry, ARGV[8], 1, true) and identityOf(entry) == identity then return entry end
  end
  return nil
end
local queued = redis.call('LLEN', KEYS[1])
if tonumber(redis.call('HGET', KEYS[3], '') or '0') ~= queued then rebuildIdentities(queued) end
local twin = alreadyQueued()
if twin and ARGV[4] == 'new' then
  indexHolder()
  return {0, 0}
end
if twin then
  redis.call('LREM', KEYS[1], 1, twin)
  redis.call('RPUSH', KEYS[1], ARGV[1])
  redis.call('EXPIRE', KEYS[1], ttl)
  redis.call('EXPIRE', KEYS[3], ttl)
  indexHolder()
  return {2, 0}
end
local len = redis.call('RPUSH', KEYS[1], ARGV[1])
for i = 1, len - cap do
  local evicted = identityOf(redis.call('LPOP', KEYS[1]))
  if evicted then redis.call('HDEL', KEYS[3], evicted) end
end
redis.call('HSET', KEYS[3], identity, '1', '', math.min(len, cap))
redis.call('EXPIRE', KEYS[1], ttl)
redis.call('EXPIRE', KEYS[3], ttl)
indexHolder()
return {1, len}
`.trim();

// Atomically remove specific expired entries by exact value in a single
// round-trip. Only the entries the caller identified as stale (passed as ARGV)
// are removed; a message enqueued concurrently — AFTER the caller's LRANGE
// snapshot — is a DIFFERENT value and is never touched. The previous
// DEL + RPUSH(fresh) rebuild wiped the whole key then restored only the stale
// snapshot, silently dropping any message enqueued between the read and the
// rewrite (the very read-modify-write race the DRAIN_LUA comment warns about).
// (dedupId, eventType) dedup at enqueue guarantees each raw value is unique,
// so LREM with count 0 removes exactly the intended entry. Returns the count
// actually removed.
// The identity index follows entry by entry: rebuilding it instead would cost a
// whole scan per recipient of every destroyed message.
// KEYS[1] = queue key, KEYS[2] = identity index key,
// ARGV[1..N] = raw serialized entries to remove
const PRUNE_STALE_LUA = `
${IDENTITY_INDEX_LUA}
local removed = 0
for i = 1, #ARGV do
  local gone = redis.call('LREM', KEYS[1], 0, ARGV[i])
  local identity = gone > 0 and identityOf(ARGV[i])
  if identity then redis.call('HDEL', KEYS[2], identity) end
  removed = removed + gone
end
if removed > 0 and redis.call('HEXISTS', KEYS[2], '') == 1 then
  redis.call('HINCRBY', KEYS[2], '', -removed)
end
return removed
`.trim();

// #12822 (M3) — remet en tête de file les entrées scellées qu'un drain n'a pas
// pu rouvrir pour une raison PASSAGÈRE. Une entrée n'est remise que si aucune
// entrée de même identité (dedup identity + eventType) n'est arrivée entre le
// drain et la remise : la plus récente gagne toujours, jamais la remise.
// LPUSH dans l'ordre inverse : la tête garde l'ordre chronologique (le drain
// retrie de toute façon par `enqueuedAt`), et le LTRIM borne par la queue,
// comme à l'enfilage.
//
// Et il ÉVINCE comme à l'enfilage, donc il le DIT comme à l'enfilage (#18733) :
// ce `LTRIM` détruit des entrées scellées qu'un drain n'a pas pu rouvrir — du
// rejeu perdu, exactement comme au plafond de l'enfilage, et dans le même
// silence. Le script rend donc `{restored, len}`, où `len` est la longueur que
// le DERNIER `LPUSH` a rendue : aucune commande de plus, sur un chemin qui en
// fait déjà une par entrée remise. `len` reste 0 quand rien n'a été remis,
// c'est-à-dire quand aucun `LTRIM` n'a tourné.
// L'index d'identités est jeté : la remise est rare, la mise en file suivante le
// reconstruit.
// KEYS[1] = queue key, KEYS[2] = identity index key, ARGV[1] = TTL, ARGV[2] = max entries per user,
// ARGV[3..] = serialized entries, oldest first, KEYS[i] = la marque de destruction du message d'ARGV[i] ('' : une entrée
// sans texte, qui revient toujours). La marque se lit DANS le script : la purge la pose avant de lire les files.
const RESTORE_LUA = `
${IDENTITY_INDEX_LUA}
local present = {}
for i, entry in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do
  local identity = identityOf(entry)
  if identity then present[identity] = true end
end
local restored = 0
local len = 0
for i = #ARGV, 3, -1 do
  local identity = identityOf(ARGV[i])
  local destroyed = KEYS[i] ~= '' and redis.call('EXISTS', KEYS[i]) == 1
  if identity and not present[identity] and not destroyed then
    len = redis.call('LPUSH', KEYS[1], ARGV[i])
    restored = restored + 1
  end
end
if restored > 0 then
  redis.call('LTRIM', KEYS[1], -tonumber(ARGV[2]), -1)
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  redis.call('DEL', KEYS[2])
end
return {restored, len}
`.trim();

/** Ce qu'une mise en file dit à Redis : l'entrée, et ce qui la distingue des autres. */
type QueuedWrite = { readonly userId: string; readonly entry: QueuedMessagePayload; readonly serialized: string; readonly indexed: boolean };

export function pushToQueue(redis: Redis, { userId, entry, serialized, indexed }: QueuedWrite): Promise<unknown> {
  const key = queueKey(userId);
  const dedupId = entry.dedupKey ?? entry.messageId;
  return redis.eval(
    ENQUEUE_DEDUP_LUA, 3, key, messageIndexKey(entry.messageId), identitiesKeyOf(key),
    serialized, dedupId, String(DELIVERY_QUEUE_TTL_SECONDS), normalizedEventType(entry),
    String(DELIVERY_QUEUE_MAX_PER_USER), indexed ? '1' : '0', userId, JSON.stringify(dedupId),
  );
}

export function takeWholeQueue(redis: Redis, userId: string): Promise<unknown> {
  const key = queueKey(userId);
  return redis.eval(DRAIN_LUA, 2, key, identitiesKeyOf(key));
}

/** Rend le nombre d'entrées réellement retirées. `key` : la clé de la file, telle que `SCAN` la rend. */
export async function removeFromQueue(redis: Redis, key: string, raws: readonly string[]): Promise<number> {
  const removed = await redis.eval(PRUNE_STALE_LUA, 2, key, identitiesKeyOf(key), ...raws);
  return typeof removed === 'number' ? removed : raws.length;
}

export function putBackInQueue(redis: Redis, userId: string, entries: readonly QueuedMessagePayload[]): Promise<unknown> {
  const key = queueKey(userId);
  const marks = entries.map((entry) => (carriesMessageText(entry.eventType) ? destroyedKeyOf(entry.messageId) : ''));
  return redis.eval(
    RESTORE_LUA, 2 + marks.length, key, identitiesKeyOf(key), ...marks,
    String(DELIVERY_QUEUE_TTL_SECONDS), String(DELIVERY_QUEUE_MAX_PER_USER), ...entries.map((entry) => JSON.stringify(entry)),
  );
}
