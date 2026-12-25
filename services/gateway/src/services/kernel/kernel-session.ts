/** La session d'ouverture du Kernel : ce qui la pose, et ce qu'une app relancée referme derrière elle (#22782). */
import { hashKernelToken, newKernelToken } from './kernel-tokens';
import type { KernelTx } from './kernel-writes';

/** 15 minutes glissantes : la durée COURTE qui borne une session dont la révocation n'est jamais partie. */
export const KERNEL_SESSION_TTL_MS = 15 * 60 * 1000;

export interface KernelSession {
  readonly sessionToken: string;
  readonly expiresAt: string;
  readonly epoch: number;
}

/** L'appareil qui ouvre : sa session de compte, et s'il ouvre pour la première fois depuis le lancement de l'app. */
export interface KernelOpener {
  readonly accountSessionId: string | null;
  readonly firstSinceLaunch: boolean;
}

type Opening = { readonly vaultId: string; readonly userId: string; readonly epoch: number; readonly now: Date };

/**
 * Une app tuée emporte son jeton : sa session reste ouverte et plus personne ne peut la nommer. La première ouverture
 * après un lancement referme donc celles de la même session de compte. Seulement la première : une app ouvre
 * plusieurs sessions à la fois (son Kernel, une feuille d'ajout, un ajout en arrière-plan), et aucune ne ferme l'autre.
 */
export async function openKernelSession(db: KernelTx, { vaultId, userId, epoch, now }: Opening, opener: KernelOpener | null): Promise<KernelSession> {
  const accountSessionId = opener?.accountSessionId ?? null;
  if (accountSessionId && opener?.firstSinceLaunch) await db.kernelSession.deleteMany({ where: { vaultId, accountSessionId } });
  const token = newKernelToken();
  const expiresAt = new Date(now.getTime() + KERNEL_SESSION_TTL_MS);
  await db.kernelSession.create({
    data: { tokenHash: hashKernelToken(token), vaultId, userId, epoch, accountSessionId, openedCategories: [], expiresAt },
  });
  return { sessionToken: token, expiresAt: expiresAt.toISOString(), epoch };
}
