/**
 * UN NUMÉRO VÉRIFIÉ N'A QU'UN TITULAIRE (#26845).
 *
 * « Un autre compte le porte-t-il ? » puis l'écriture ne sont pas atomiques :
 * qui pose un numéro vérifié prend le verrou de ce NUMÉRO, relit les titulaires,
 * écrit, puis le rend. L'inscription, le transfert, la revendication d'adresse,
 * la vérification par SMS et celle par WhatsApp prennent la même clé.
 *
 * Fermé en cas de panne : un verrou que Redis n'a pas pris n'en est pas un, et
 * l'écriture n'a pas lieu.
 *
 * @module services/auth/phone-number-lock
 */

import crypto from 'crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { enhancedLogger } from '../../utils/logger-enhanced';
import { getCacheStore, type CacheStore } from '../CacheStore';

const logger = enhancedLogger.child({ module: 'PhoneNumberLock' });

/** Bien plus que la relecture et l'écriture qu'il couvre, bien moins qu'une attente visible après un arrêt. */
export const NUMBER_LOCK_SECONDS = 30;
const WAIT_STEP_MS = 50;
const WAIT_STEPS = 100;

export type PhoneNumberLockStore = Pick<CacheStore, 'getStrict' | 'setnxStrict' | 'del'>;

/** Le préfixe date de la vérification par WhatsApp (#24088), première à le prendre : deux versions servies ensemble s'excluent. */
export const phoneNumberLockKey = (phoneNumber: string): string => `whatsapp-verification:lock:${phoneNumber}`;

export class PhoneNumberBusy extends Error {
  constructor() {
    super('phone number busy');
    this.name = 'PhoneNumberBusy';
  }
}

async function take(store: PhoneNumberLockStore, key: string, owner: string): Promise<void> {
  for (let step = 0; step < WAIT_STEPS; step += 1) {
    if (await store.setnxStrict(key, owner, NUMBER_LOCK_SECONDS)) return;
    await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
  throw new PhoneNumberBusy();
}

/** Un verrou expiré a pu passer à un autre : on ne rend que le sien. */
async function release(store: PhoneNumberLockStore, key: string, owner: string): Promise<void> {
  try {
    if ((await store.getStrict(key)) === owner) await store.del(key);
  } catch (error) {
    logger.warn('verrou de numéro non levé, il expirera seul', { error: error instanceof Error ? error.name : typeof error });
  }
}

export async function withPhoneNumberLock<T>(
  phoneNumber: string,
  task: () => Promise<T>,
  store: PhoneNumberLockStore = getCacheStore(),
): Promise<T> {
  const key = phoneNumberLockKey(phoneNumber);
  const owner = crypto.randomUUID();
  await take(store, key, owner);
  try {
    return await task();
  } finally {
    await release(store, key, owner);
  }
}

/** Un AUTRE compte actif porte-t-il déjà ce numéro vérifié ? Deux titulaires rendraient le transfert et la réinitialisation arbitraires. */
export async function numberHeldElsewhere(
  store: Pick<PrismaClient, 'user'>,
  phoneNumber: string,
  ...accountIds: readonly string[]
): Promise<boolean> {
  const holder = await store.user.findFirst({
    where: { phoneNumber, phoneVerifiedAt: { not: null }, isActive: true, id: { notIn: [...accountIds] } },
    select: { id: true },
  });
  return holder !== null;
}
