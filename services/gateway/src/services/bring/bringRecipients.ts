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
import type { BringRecipientIndex } from './bringService';

const recipientKey = (toUserId: string) => `bring:to:${toUserId}`;

export function redisBringRecipients(client: Redis): BringRecipientIndex {
  return {
    add: async (toUserId, fromUserId, ttlSeconds) => {
      const replies = await client.multi().sadd(recipientKey(toUserId), fromUserId).expire(recipientKey(toUserId), ttlSeconds).exec();
      const failure = (replies ?? []).find(([error]) => error !== null)?.[0];
      if (replies === null || failure) throw failure ?? new Error('bring recipient index not written');
    },
    senders: async (toUserId) => client.smembers(recipientKey(toUserId)),
  };
}

const SWEEP_ABOVE = 1000;

export function memoryBringRecipients(now: () => number = Date.now): BringRecipientIndex {
  const index = new Map<string, Map<string, number>>();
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
    senders: async (toUserId) => [...live(toUserId).keys()],
  };
}

const processIndex = memoryBringRecipients();

/** L'index que sert le magasin : son ensemble Redis s'il en a un, sinon celui du processus. */
export function bringRecipientsOf(store: { readonly getNativeClient?: () => Redis | null }): BringRecipientIndex {
  const client = typeof store.getNativeClient === 'function' ? store.getNativeClient() : null;
  return client ? redisBringRecipients(client) : processIndex;
}
