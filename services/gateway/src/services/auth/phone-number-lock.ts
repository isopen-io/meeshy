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
const NUMBER_LOCK_SECONDS = 30;
const WAIT_STEP_MS = 50;
const WAIT_ATTEMPTS = 100;

export type PhoneNumberLockStore = Pick<CacheStore, 'setnxStrict' | 'delIfStrict'>;

/** Le préfixe date de la vérification par WhatsApp (#24088), première à le prendre : deux versions servies ensemble s'excluent. */
export const phoneNumberLockKey = (phoneNumber: string): string => `whatsapp-verification:lock:${phoneNumber}`;

/** Le verrou n'a pas été pris : rien n'est écrit, et le même geste se rejoue plus tard. */
export class PhoneNumberLockUnavailable extends Error {
  constructor(message = 'phone number lock unavailable', options?: ErrorOptions) {
    super(message, options);
    this.name = 'PhoneNumberLockUnavailable';
  }
}

/** Un autre geste tient ce numéro depuis trop longtemps. */
export class PhoneNumberBusy extends PhoneNumberLockUnavailable {
  constructor() {
    super('phone number busy');
    this.name = 'PhoneNumberBusy';
  }
}

/** Pris par un jeton que lui seul connaît, le verrou n'est rendu que par lui : expiré, il a pu passer à un autre. */
export async function takePhoneNumberLock(
  phoneNumber: string,
  options: { readonly store?: PhoneNumberLockStore; readonly attempts?: number } = {},
): Promise<{ readonly release: () => Promise<void> }> {
  const { store = getCacheStore(), attempts = WAIT_ATTEMPTS } = options;
  const key = phoneNumberLockKey(phoneNumber);
  const owner = crypto.randomUUID();
  const release = async () => {
    try {
      await store.delIfStrict(key, owner);
    } catch (error) {
      logger.warn('verrou de numéro non levé, il expirera seul', { error: error instanceof Error ? error.name : typeof error });
    }
  };

  const claim = async (): Promise<boolean> => {
    try {
      return await store.setnxStrict(key, owner, NUMBER_LOCK_SECONDS);
    } catch (error) {
      throw new PhoneNumberLockUnavailable(undefined, { cause: error });
    }
  };

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (await claim()) return { release };
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
  }
  throw new PhoneNumberBusy();
}

export async function withPhoneNumberLock<T>(phoneNumber: string, task: () => Promise<T>, store?: PhoneNumberLockStore): Promise<T> {
  const lock = await takePhoneNumberLock(phoneNumber, { store });
  try {
    return await task();
  } finally {
    await lock.release();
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
