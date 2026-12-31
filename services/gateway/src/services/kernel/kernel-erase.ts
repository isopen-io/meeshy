/**
 * Effacer UNE époque d'un coffre (#26091, audit R1).
 *
 * Un coffre détruit se recrée sur la même ligne, à l'époque suivante. Deux
 * effacements peuvent se croiser (double appui, app et courriel, reprise après
 * un redémarrage) et le second finir après une recréation : tout ce qui
 * s'efface ici se borne donc à l'époque lue au départ, jamais au seul coffre.
 *
 * Éléments, clés et sessions portent leur époque. Le compteur d'essais n'en a
 * pas : il se borne à l'instant de l'effacement, avant lequel rien du coffre
 * suivant n'existe. Un lien de courriel porte la sienne DANS le jeton.
 */
import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { KERNEL_NOTICE_LEASE_MS, type KernelErasureNotice } from './kernel-erasure-notice';
import { settledWrite, unset, type KernelPrisma, type KernelTx } from './kernel-writes';

export type KernelErasure = { readonly vaultId: string; readonly userId: string; readonly epoch: number; readonly erasedAt: Date; readonly reason: string };

type RemoveFiles = (keys: readonly string[]) => Promise<void>;

/** Durée de vie d'un essai OPAQUE en cours : passé ce délai, c'est une ouverture interrompue (#26124). */
export const KERNEL_PENDING_ATTEMPT_MS = 2 * 60 * 1000;
/** Aucun essai en cours. */
export const NO_PENDING_ATTEMPT = { pendingLoginId: null, pendingExpiresAt: null, pendingServerState: null, pendingTarget: null, pendingRecordHash: null } as const;
/** Le lien « Tout supprimer maintenant » vit 7 jours. */
export const KERNEL_DESTROY_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Le réglage appartient à une époque : la ligne du coffre lui survit, il s'efface avec elle. */
export const NO_DEPOSIT_SETTING = { depositRequiresCodeAt: null, depositSettingSeal: null, depositSettingVersion: null } as const;

/** `époque.aléa` : couverte par l'empreinte stockée, l'époque ne se falsifie pas. */
export function newDestroyToken(epoch: number): string {
  return `${epoch}.${randomBytes(32).toString('base64url')}`;
}

/** Un jeton émis avant ce format ne dit pas son époque : `null`, il reste accepté jusqu'à son expiration. */
export function destroyTokenEpoch(token: string): number | null {
  const [, epoch] = /^(\d{1,9})\./.exec(token) ?? [];
  return epoch === undefined ? null : Number(epoch);
}

/** Les clés de stockage des parts d'un élément : `kernel/<coffre>/<élément>/<n>`. */
export function kernelPartKeys(item: { storageKey: string; partCount: number }): string[] {
  if (!item.storageKey) return [];
  return Array.from({ length: Math.max(0, item.partCount) }, (_, n) => `${item.storageKey}/${n}`);
}

/**
 * L'effacement cryptographique : le code et la clé maîtresse disparaissent, l'ajout sans code aussi. Borné à l'époque ;
 * dès cette écriture la reprise finit le reste, quoi qu'il arrive à la passerelle.
 */
export function closeVault(tx: KernelTx, { vaultId, epoch, erasedAt, reason }: Omit<KernelErasure, 'userId'>): Promise<{ count: number }> {
  return tx.kernelVault.updateMany({
    where: { id: vaultId, epoch, state: { in: ['ACTIVE', 'DESTROYING'] } },
    data: { state: 'DESTROYING', opaqueRecord: null, wrappedMasterKey: null, codeKind: null, alertPositionSince: null, destroyedAt: erasedAt, destroyedReason: reason, ...NO_DEPOSIT_SETTING },
  });
}

/** Les clés, les sessions et les liens de l'époque effacée. */
async function eraseKernelAccess(prisma: KernelPrisma, { vaultId, epoch, erasedAt }: KernelErasure): Promise<void> {
  const upToEpoch = { vaultId, epoch: { lte: epoch } };
  await prisma.kernelCategoryKey.deleteMany({ where: upToEpoch });
  await prisma.kernelSession.deleteMany({ where: upToEpoch });
  await prisma.kernelDestroyToken.deleteMany({ where: { vaultId, expiresAt: { lte: new Date(erasedAt.getTime() + KERNEL_DESTROY_TOKEN_TTL_MS) } } });
}

/** Les éléments de l'époque effacée, fichiers d'abord. */
async function eraseKernelItems(
  prisma: KernelPrisma,
  { vaultId, epoch }: KernelErasure,
  removeFiles: RemoveFiles
): Promise<void> {
  for (;;) {
    const batch = await prisma.kernelItem.findMany({ where: { vaultId, epoch: { lte: epoch } }, take: 200, select: { id: true, storageKey: true, partCount: true } });
    if (batch.length === 0) return;
    for (const item of batch) await removeFiles(kernelPartKeys(item));
    await prisma.kernelItem.deleteMany({ where: { id: { in: batch.map(({ id }) => id) } } });
  }
}

/**
 * Remet le compteur à zéro, borné à ce qui existait à `asOf` : un effacement
 * en retard ne rend pas ses essais à qui devine le code du coffre suivant.
 */
export async function resetKernelLedger(prisma: KernelPrisma, vaultId: string, asOf: Date): Promise<void> {
  await settledWrite(prisma, (tx) => tx.kernelAttemptLedger.updateMany({
    where: {
      vaultId,
      AND: [
        { OR: [...unset('lastFailureAt').OR, { lastFailureAt: { lte: asOf } }] },
        { OR: [...unset('interruptedAt').OR, { interruptedAt: { lte: asOf } }] },
        { OR: [...unset('pendingExpiresAt').OR, { pendingExpiresAt: { lte: new Date(asOf.getTime() + KERNEL_PENDING_ATTEMPT_MS) } }] },
      ],
    },
    data: {
      consecutiveFailures: 0, lastFailureAt: null, lockedUntil: null, ...NO_PENDING_ATTEMPT,
      interruptedOpenings: 0, interruptedAt: null, interruptedWindowAt: null, interruptedInWindow: 0,
    },
  }));
}

/**
 * Un code vient de changer : l'essai en place sur CETTE porte prouverait l'ancien (#26097), il est retiré sans
 * compter. Un essai sur une autre porte reste, et celui du Kernel se comptera : sinon changer le code d'un dossier
 * rendrait des essais à qui devine celui du Kernel. La ligne s'écrit TOUJOURS d'une valeur neuve : un essai réservé au même instant entre
 * alors en conflit, et l'un des deux se rejoue. `false` : une pause vient d'être posée, elle ferme la session qui change ce code.
 */
export async function withdrawAttempt(tx: KernelTx, vaultId: string, door: string, now: Date): Promise<boolean> {
  const ledger = await tx.kernelAttemptLedger.findUnique({ where: { vaultId } });
  if (!ledger) return true;
  if (ledger.lockedUntil && ledger.lockedUntil > now) return false;
  await tx.kernelAttemptLedger.updateMany({
    where: { vaultId },
    data: {
      ...((ledger.pendingTarget ?? 'VAULT') === door ? NO_PENDING_ATTEMPT : {}),
      updatedAt: new Date(Math.max(Date.now(), ledger.updatedAt.getTime() + 1)),
    },
  });
  return true;
}

/** Ouvre un dossier dans cette session, relue ICI : un autre dossier refermé entre-temps ne se rouvre pas. `false` : session disparue. */
export async function openFolderHere(tx: KernelTx, sessionId: string, folder: string): Promise<boolean> {
  const current = await tx.kernelSession.findUnique({ where: { id: sessionId }, select: { openedCategories: true } });
  if (!current) return false;
  const openedCategories = Array.from(new Set([...(current.openedCategories ?? []), folder]));
  return (await tx.kernelSession.updateMany({ where: { id: sessionId }, data: { openedCategories } })).count === 1;
}

/** Le code d'un dossier vient de changer : les autres appareils, qui l'avaient ouvert avec l'ancien, le redemandent. */
export async function closeFolderElsewhere(tx: KernelTx, session: { readonly id: string; readonly vaultId: string }, folder: string): Promise<void> {
  const others = await tx.kernelSession.findMany({ where: { vaultId: session.vaultId, NOT: { id: session.id } }, select: { id: true, openedCategories: true } });
  for (const { id, openedCategories } of others.filter((other) => other.openedCategories.includes(folder))) {
    await tx.kernelSession.updateMany({ where: { id }, data: { openedCategories: openedCategories.filter((opened) => opened !== folder) } });
  }
}

/**
 * Tout ce qui reste d'une époque en DESTROYING, puis DESTROYED. Rejouable : c'est aussi la reprise d'un effacement
 * interrompu. Rend l'annonce due à celui qui l'a CLOS, et à lui seul : elle naît dans la même transaction, donc
 * aucun arrêt ne la perd (#26096).
 */
export async function eraseKernelEpoch(prisma: KernelPrisma, erasure: KernelErasure, removeFiles: RemoveFiles, clock: () => Date): Promise<KernelErasureNotice | null> {
  await eraseKernelAccess(prisma, erasure);
  await resetKernelLedger(prisma, erasure.vaultId, erasure.erasedAt);
  await eraseKernelItems(prisma, erasure, removeFiles);
  // L'heure se lit ICI : effacer les fichiers a pu durer plus que le délai laissé à celui qui annonce.
  const notice: KernelErasureNotice = {
    ...erasure, id: new ObjectId().toHexString(), tries: 0, dueAt: new Date(clock().getTime() + KERNEL_NOTICE_LEASE_MS),
  };
  const closed = await settledWrite(prisma, async (tx) => {
    const vault = await tx.kernelVault.updateMany({
      where: { id: erasure.vaultId, epoch: erasure.epoch, state: 'DESTROYING' },
      data: { state: 'DESTROYED' },
    });
    if (vault.count === 1) await tx.kernelErasureNotice.create({ data: { ...notice } });
    return vault;
  });
  return closed === 1 ? notice : null;
}

/** Les effacements commencés avant `before` et jamais finis, les plus anciens d'abord. */
export async function interruptedErasures(prisma: KernelPrisma, before: Date): Promise<readonly KernelErasure[]> {
  const vaults = await prisma.kernelVault.findMany({
    where: { state: 'DESTROYING', OR: [...unset('destroyedAt').OR, { destroyedAt: { lte: before } }] },
    orderBy: { destroyedAt: 'asc' },
    take: 50,
  });
  return vaults.map(({ id, userId, epoch, destroyedAt, destroyedReason }) => ({
    vaultId: id, userId, epoch, erasedAt: destroyedAt ?? before, reason: destroyedReason ?? 'UNKNOWN',
  }));
}
