/**
 * Un code de dossier faux ne coûte rien au Kernel (#26902) ; il ne doit pas pour autant s'essayer à la chaîne. Un seau par
 * COMPTE, propre aux dossiers : l'épuiser fait attendre les dossiers, jamais le Kernel, son compteur ni ses pauses.
 *
 * Il se prend à `unlock/start` : l'appareil sait dès cette réponse si le code est juste. Un dossier ouvert rend sa place,
 * un essai qui n'a pas commencé aussi. Compteur illisible ⇒ on redemande, le code n'est pas essayé.
 *
 * Le refus est une attente chiffrée (`ATTEMPT_IN_PROGRESS`, `retryAt`), que les clients livrés savent déjà dire.
 */
import type { Redis } from 'ioredis';
import { createCustomRateLimiter, rateLimitDisabled } from '../../utils/rate-limiter';
import { KernelServiceError, kernelRetryLater } from './kernel-errors';
import type { KernelTarget } from './KernelVaultService';

/** Plus qu'une personne n'en tape ; un code à six chiffres demande alors des années. */
export const KERNEL_FOLDER_TRIES_PER_HOUR = 30;

export function createKernelFolderThrottle(redis?: Redis) {
  const tries = createCustomRateLimiter({ max: KERNEL_FOLDER_TRIES_PER_HOUR, windowMs: 60 * 60 * 1000, keyPrefix: 'kernel:folder-try' }, redis);
  const giveBack = async (userId: string, target: KernelTarget): Promise<void> => {
    if (target !== 'VAULT') await tries.refund(userId);
  };
  return {
    giveBack,
    async around<T>(userId: string, target: KernelTarget, start: () => Promise<T>): Promise<T> {
      if (target === 'VAULT') return start();
      const place = await tries.consume(userId, 1);
      if (!place && !rateLimitDisabled()) throw kernelRetryLater();
      if (place?.retryAfter !== undefined) {
        const retryAt = new Date(Date.now() + Math.max(1, place.retryAfter) * 1000).toISOString();
        throw new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt, reason: 'folder-tries' });
      }
      return start().catch(async (error: unknown) => {
        await giveBack(userId, target);
        throw error;
      });
    },
  };
}
