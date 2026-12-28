/**
 * La position GPS dans les courriels d'alerte (#22777). Désactivée par défaut : l'appareil ne la joint, et la passerelle
 * ne la retient, que si le propriétaire l'a autorisée, coffre ouvert. Elle va dans le courriel et nulle part ailleurs :
 * ni base, ni journal.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

export interface KernelAlertPosition {
  readonly latitude: number;
  readonly longitude: number;
  /** En mètres. */
  readonly accuracy: number | null;
}

const within = (value: unknown, limit: number): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** Une position illisible se lit comme une absence : l'essai se compte de la même façon. */
export function readAlertPosition(value: unknown): KernelAlertPosition | null {
  const { latitude, longitude, accuracy } = (value ?? {}) as Record<string, unknown>;
  if (!within(latitude, 90) || !within(longitude, 180)) return null;
  return { latitude, longitude, accuracy: within(accuracy, 100_000) && accuracy >= 0 ? accuracy : null };
}

/** `since` : l'accord, que répéter ne redate pas. `null` : son retrait. */
export async function writeAlertConsent(prisma: KernelPrisma, { vaultId, epoch, since }: { readonly vaultId: string; readonly epoch: number; readonly since: Date | null }): Promise<void> {
  await settledWrite(prisma, (tx) => tx.kernelVault.updateMany({
    where: { id: vaultId, epoch, state: 'ACTIVE', ...(since ? unset('alertPositionSince') : {}) },
    data: { alertPositionSince: since },
  }));
}

/** Le consentement se relit à l'envoi : un appareil qui joindrait une position sans lui n'obtient rien. */
export async function consentedPosition(
  prisma: Pick<PrismaClient, 'kernelVault'>, vaultId: string, position: KernelAlertPosition | null | undefined
): Promise<KernelAlertPosition | null> {
  if (!position) return null;
  const vault = await prisma.kernelVault.findUnique({ where: { id: vaultId }, select: { alertPositionSince: true } });
  return vault?.alertPositionSince ? position : null;
}

/** Cinq décimales, soit un mètre environ. */
export function alertPositionText({ latitude, longitude, accuracy }: KernelAlertPosition): string {
  const point = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  return accuracy === null ? point : `${point} (± ${Math.round(accuracy)} m)`;
}
