/**
 * My Kernel — le coffre privé chiffré de bout en bout (conception § 4 à § 6).
 *
 * Ce service est le SEUL site qui compte un essai d'ouverture, pose une pause,
 * déclenche un courriel ou détruit un coffre. L'échelle elle-même vient de la
 * loi partagée `kernelAttemptPolicy` ; ce service l'APPLIQUE.
 *
 * Ce que le serveur voit : l'existence du coffre, son état, le compteur, les
 * tailles chiffrées, les dates. Jamais le code (OPAQUE), jamais un nom, un type
 * ou un contenu (manifestes et blobs chiffrés sur l'appareil).
 *
 * ── Un essai à la fois par coffre (§ 6.3) ─────────────────────────────────────
 * `startUnlock` réserve l'essai par une écriture CONDITIONNELLE unique (aucune
 * pause en cours, aucun essai en cours). Un code VÉRIFIÉ faux est un échec :
 * refus du serveur (`finishUnlock`) ou abandon déclaré (`abortUnlock`, le client
 * a vu localement que le code est faux). Deux minutes sans réponse sont une
 * INTERRUPTION (`settleExpiredAttempt`, #26124) : elle a son compteur et ses
 * pauses, et ne détruit jamais. Abandonner l'échange ne rend donc aucun essai
 * sans limite, et deux appareils ne devinent pas en parallèle.
 * Les conséquences (pause, courriel, destruction) ne tombent qu'à l'échec
 * CONSTATÉ : un 3e essai juste n'envoie aucun courriel.
 *
 * Tout cela ne vaut que pour la porte du KERNEL (#26902). Le code d'un dossier se
 * vérifie et occupe la même place, mais ne compte pour rien (`kernel-folder-attempt.ts`).
 */
import {
  KERNEL_DESTROY_AT,
  kernelAttemptsBeforeNextConsequence,
  kernelEmailOffersDestroy,
  kernelNextFailureDestroys,
} from '@meeshy/shared/utils/kernel-attempt-policy';
import {
  KERNEL_CATEGORIES,
  KERNEL_KEPT_FOLDERS,
  isKernelCategory,
  isKernelFolder,
  isKernelSeparateFolder,
  type KernelCategory,
  type KernelFolder,
  type KernelKeptFolder,
  type KernelSeparateFolder,
} from '@meeshy/shared/types/kernel-kept';
import {
  ensureKeptFolderKey,
  folderStates,
  isSealedKey,
  kernelItemPage,
  kernelItemServed,
  readFolderKey,
  readableStates,
  type KernelServedFolderKey,
} from './kernel-kept-store';
import {
  KERNEL_DESTROY_TOKEN_TTL_MS,
  NO_DEPOSIT_SETTING,
  NO_PENDING_ATTEMPT,
  KERNEL_PENDING_ATTEMPT_MS,
  closeFolderElsewhere,
  closeVault,
  openFolderHere,
  destroyTokenEpoch,
  eraseKernelEpoch,
  kernelPartKeys,
  newDestroyToken,
  resetKernelLedger,
  withdrawAttempt,
  type KernelErasure,
} from './kernel-erase';
import { announceErasedOrLater } from './kernel-erasure-notice';
import { KERNEL_SESSION_TTL_MS, openKernelSession, type KernelOpener, type KernelSession } from './kernel-session';
import { conditionalWrite, settledWrite, unset, type KernelPrisma, type KernelTx } from './kernel-writes';
import { afterInterruption, interruptionRetryAt, interruptionsAreMany, interruptionsAreNotified, sameInterruptions, type KernelInterruptions } from './kernel-interruptions';
import { consentedPosition, writeAlertConsent } from './kernel-alert-position';
import { countFailedAttempt, isDoomed } from './kernel-failed-attempt';
import type { KernelAttemptContext, KernelSideEffects } from './kernel-notices';
import { KERNEL_VAULT_QUOTA } from './kernel-quota';
import {
  commitSessionItem,
  createSessionItem,
  depositGrant,
  depositStatus,
  kernelDepositsEnabled,
  readSessionItem,
  requireFolderReady,
  type SessionItemInput,
} from './kernel-deposit-store';
import { openedFolderKey, recodableFolderKey } from './kernel-folder-access';
import { doorOf, refuseFolderCode } from './kernel-folder-attempt';
import { keepRecoveryKey, readRecovering, readRecoveryKey, recoverFolderHere, recoverableState, withRecoveredDeposits, type KernelFolderRecovery } from './kernel-folder-recovery';
import { moveKeptItems, readItemMove, type KernelItemMoveReply } from './kernel-item-move';
import { requireCodeTrial, startCodeTrial, type KernelCodeProof, type KernelCodeTrial } from './kernel-code-trial';
import { readCodeKind, readSetupKeys, servedCodeKind, type KernelCodeInput, type KernelCodeKind, type KernelSetupInput } from './kernel-setup-input';
import { KernelServiceError, orAskAgain, refusalOrRetry, type KernelError } from './kernel-errors';
import { attemptLost, attemptRead, releaseAttempt } from './kernel-attempt-release';
import type { KernelExportRight } from './kernel-export-right';
import { attemptRecordHash, hashKernelToken, newKernelToken } from './kernel-tokens';
import { kernelLine, kernelTurns } from './kernel-turns';
import { unlockGrant } from './kernel-unlock-grant';
import { hasOpaqueShape, kernelCredentialId, type KernelOpaqueServer } from './KernelOpaqueServer';
import type { KernelDepositGrant, KernelDepositStatus } from '@meeshy/shared/types/kernel-deposit';
import type { KernelItem } from '@meeshy/shared/prisma/client';

export { KERNEL_CATEGORIES, isKernelCategory, isKernelFolder, type KernelCategory, type KernelFolder };
export { KERNEL_PENDING_ATTEMPT_MS, KERNEL_VAULT_QUOTA, KernelServiceError, hashKernelToken, kernelPartKeys };
export type { KernelError, KernelPrisma };
export type { KernelAlertRequest, KernelAttemptContext, KernelInterruptedNotice, KernelNotices, KernelSideEffects } from './kernel-notices';
export type KernelTarget = 'VAULT' | KernelCategory | KernelSeparateFolder;

const OBJECT_ID = /^[a-f0-9]{24}$/;
const KERNEL_ORIGIN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** L'origine d'une action (#22450) : un jeton aléatoire du client, jamais un secret ; mal formée ⇒ ignorée. */
export function kernelOrigin(value: unknown): string | undefined {
  return typeof value === 'string' && KERNEL_ORIGIN_PATTERN.test(value) ? value : undefined;
}

export function isKernelTarget(value: unknown): value is KernelTarget {
  return value === 'VAULT' || isKernelCategory(value) || isKernelSeparateFolder(value);
}

/** Taille maximale d'une part de blob. */
export const KERNEL_MAX_PART_BYTES = 8 * 1024 * 1024;

// ── Contrats d'entrée / sortie ───────────────────────────────────────────────

/**
 * Ce que CETTE passerelle sait garder hors des quatre catégories (#26055). Constant, servi dans les trois états : on
 * apprend qu'on pourrait garder un message avant d'avoir un Kernel, et rien sur l'état d'un dossier, que `folders` seul dit.
 * Absent chez une passerelle plus ancienne.
 */
const SUPPORTED_FOLDERS: readonly KernelKeptFolder[] = KERNEL_KEPT_FOLDERS;

export type KernelStatus = KernelVaultStatus & {
  readonly supportedFolders: readonly KernelKeptFolder[];
  /** Ce compte peut exporter hors du Kernel (#26949). Absent d'une passerelle plus ancienne : l'app n'offre rien. */
  readonly mayExport: boolean;
};

type KernelVaultStatus =
  | { readonly state: 'NONE' }
  | { readonly state: 'DESTROYED'; readonly destroyedAt: string | null; readonly reason: string | null; readonly epoch: number }
  | {
      readonly state: 'ACTIVE';
      readonly vaultId: string;
      readonly epoch: number;
      readonly ready: boolean;
      /** La forme du code (#22929) ; absente si l'appareil qui l'a posé ne l'a pas dite. */
      readonly codeKind?: KernelCodeKind;
      readonly alertPosition: boolean;
      readonly consecutiveFailures: number;
      readonly lockedUntil: string | null;
      /** La fin d'une pause due à des ouvertures interrompues (#26124), jamais à des codes faux. */
      readonly unlockRetryAt: string | null;
      readonly attemptInProgress: boolean;
      readonly attemptsBeforeNextConsequence: number;
      readonly nextConsequence: 'pause' | 'destroy';
      readonly nextPauseMs: number;
      readonly nextFailureDestroys: boolean;
      readonly destroyAt: number;
      /** `recoverable` : sur un dossier à code propre seulement, son code se remplace avec celui du Kernel (#26902). */
      readonly categories: ReadonlyArray<{ category: KernelCategory; mode: 'INHERITED' | 'OWN_CODE'; itemCount: number; recoverable?: boolean }>;
      /** Les dossiers hors des quatre catégories (#26055), dans un champ À PART : un client livré refuse toute valeur neuve de `categories`. */
      readonly folders: ReturnType<typeof folderStates>;
      /** L'ajout sans code (#25158) ; absent d'un coffre pas encore prêt, et d'une passerelle plus ancienne. */
      readonly deposit?: KernelDepositStatus;
    };

// ── Accès aux données (sous-ensemble de PrismaClient, pour les tests) ───────

export interface KernelVaultServiceOptions {
  readonly prisma: KernelPrisma;
  readonly opaque: KernelOpaqueServer;
  readonly effects: KernelSideEffects;
  readonly destroyAt?: number;
  readonly now?: () => Date;
  readonly depositsEnabled?: () => boolean;
  /** Sans lui, personne n'exporte. */
  readonly mayExport?: KernelExportRight;
}

export interface KernelSessionGrant extends KernelSession {
  /** Le coffre, l'époque et les paires que l'appareil éprouve avant d'ajouter sans code (#25158). */
  readonly deposit: KernelDepositGrant;
}

export interface KernelUnlockSuccess extends KernelSessionGrant {
  readonly target: KernelTarget;
  /** Clé maîtresse enveloppée (ouverture du coffre seulement). */
  readonly wrappedMasterKey: string | null;
  /** Clés de catégorie servies : les héritées à l'ouverture du coffre, celle de la catégorie à son ouverture. */
  readonly categories: ReadonlyArray<{ category: KernelCategory; mode: 'INHERITED' | 'OWN_CODE'; wrappedKey: string | null; recoverable?: boolean }>;
  /** Les clés de dossier, à l'ouverture du coffre seulement. */
  readonly folders: readonly KernelServedFolderKey[];
  /** Le dossier que cette ouverture demandait à rendre (#26902) ; absent s'il n'a pas de copie. */
  readonly recovery?: KernelFolderRecovery;
}

export interface KernelUnlockFailure {
  readonly consecutiveFailures: number;
  readonly lockedUntil: string | null;
  readonly destroyed: boolean;
  readonly attemptsBeforeNextConsequence: number;
  readonly nextFailureDestroys: boolean;
}

export class KernelVaultService {
  private readonly prisma: KernelPrisma;
  private readonly opaque: KernelOpaqueServer;
  private readonly effects: KernelSideEffects;
  readonly destroyAt: number;
  private readonly now: () => Date;
  private readonly depositsEnabled: () => boolean;
  private readonly mayExport: KernelExportRight;
  private readonly line = kernelLine();
  private readonly turns = kernelTurns();

  constructor(options: KernelVaultServiceOptions) {
    this.prisma = options.prisma;
    this.opaque = options.opaque;
    this.effects = options.effects;
    this.destroyAt = options.destroyAt ?? KERNEL_DESTROY_AT;
    this.now = options.now ?? (() => new Date());
    this.depositsEnabled = options.depositsEnabled ?? kernelDepositsEnabled;
    this.mayExport = options.mayExport ?? (async () => false);
  }

  // ── Lecture ────────────────────────────────────────────────────────────────

  /** `deposits` : ce client sait lire un dépôt ; les comptes sont ceux des lignes qu'IL recevrait. */
  async status(userId: string, deposits = false): Promise<KernelStatus> {
    const [vault, mayExport] = await Promise.all([this.vaultStatus(userId, deposits), this.mayExport(userId)]);
    return { ...vault, supportedFolders: SUPPORTED_FOLDERS, mayExport };
  }

  private async vaultStatus(userId: string, deposits: boolean): Promise<KernelVaultStatus> {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault) return { state: 'NONE' };
    if (vault.state !== 'ACTIVE') {
      return { state: 'DESTROYED', destroyedAt: vault.destroyedAt?.toISOString() ?? null, reason: vault.destroyedReason ?? null, epoch: vault.epoch };
    }
    await this.settleExpiredAttempt(vault.id, userId);
    const fresh = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!fresh || fresh.state !== 'ACTIVE') return this.vaultStatus(userId, deposits);
    const ledger = await this.ledgerFor(fresh.id);
    const now = this.now();
    const lockedUntil = ledger.lockedUntil && ledger.lockedUntil > now ? ledger.lockedUntil : null;
    const before = kernelAttemptsBeforeNextConsequence(ledger.consecutiveFailures, this.destroyAt);
    const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: fresh.id } });
    const counts = await this.prisma.kernelItem.groupBy({
      by: ['category'],
      where: { vaultId: fresh.id, state: { in: readableStates(deposits) }, epoch: fresh.epoch },
      _count: { _all: true },
    });
    const ready = Boolean(fresh.opaqueRecord && fresh.wrappedMasterKey);
    const itemCountOf = (folder: KernelFolder) => counts.find((c) => c.category === folder)?._count._all ?? 0;
    return {
      state: 'ACTIVE',
      vaultId: fresh.id,
      epoch: fresh.epoch,
      ready,
      ...servedCodeKind(fresh.codeKind),
      alertPosition: Boolean(fresh.alertPositionSince),
      consecutiveFailures: ledger.consecutiveFailures,
      lockedUntil: lockedUntil?.toISOString() ?? null,
      unlockRetryAt: interruptionRetryAt(ledger, now)?.toISOString() ?? null,
      attemptInProgress: Boolean(ledger.pendingLoginId && ledger.pendingExpiresAt && ledger.pendingExpiresAt > now),
      attemptsBeforeNextConsequence: before.attempts,
      nextConsequence: before.consequence,
      nextPauseMs: before.lockForMs,
      nextFailureDestroys: kernelNextFailureDestroys(ledger.consecutiveFailures, this.destroyAt),
      destroyAt: this.destroyAt,
      categories: KERNEL_CATEGORIES.map((category) => {
        const key = keys.find((k: { category: string }) => k.category === category);
        return {
          category,
          mode: (key?.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED') as 'INHERITED' | 'OWN_CODE',
          itemCount: itemCountOf(category),
          ...recoverableState(key),
        };
      }),
      folders: folderStates(keys, fresh.epoch, itemCountOf),
      ...(ready ? { deposit: await depositStatus(this.prisma, fresh, keys, this.depositsEnabled()) } : {}),
    };
  }

  // ── Création ───────────────────────────────────────────────────────────────

  /**
   * Étape 1 de la création : rend la réponse d'enregistrement OPAQUE. Crée le
   * coffre (ou en ouvre une nouvelle époque après une destruction). Un coffre
   * ACTIF déjà prêt refuse : changer le code passe par `startCodeChange`.
   */
  async startSetup(userId: string, registrationRequest: string): Promise<{ registrationResponse: string; epoch: number }> {
    if (!hasOpaqueShape('registrationRequest', registrationRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'registrationRequest' });
    let vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (vault && vault.state === 'ACTIVE' && vault.opaqueRecord) throw new KernelServiceError('VAULT_EXISTS');
    if (vault && vault.state === 'DESTROYING') throw new KernelServiceError('VAULT_DESTROYED');
    if (!vault) {
      vault = await this.prisma.kernelVault.create({ data: { userId, state: 'ACTIVE', epoch: 1 } });
    } else if (vault.state === 'DESTROYED') {
      const destroyed = vault;
      // Conditionnelle : un autre appareil a pu recréer le coffre depuis la lecture, et ses clés ne s'effacent pas ici.
      await conditionalWrite(this.prisma, (tx) => tx.kernelVault.updateMany({
        where: { id: destroyed.id, state: 'DESTROYED', epoch: destroyed.epoch },
        data: { state: 'ACTIVE', epoch: destroyed.epoch + 1, destroyedAt: null, destroyedReason: null, opaqueRecord: null, wrappedMasterKey: null, codeKind: null, alertPositionSince: null, ...NO_DEPOSIT_SETTING },
      }));
      vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
      if (!vault || vault.state !== 'ACTIVE') throw new KernelServiceError('VAULT_DESTROYED');
      if (vault.opaqueRecord) throw new KernelServiceError('VAULT_EXISTS');
    }
    await this.ledgerFor(vault.id);
    const registrationResponse = await this.registrationResponse(kernelCredentialId(vault.id, vault.epoch, 'VAULT'), registrationRequest);
    return { registrationResponse, epoch: vault.epoch };
  }

  /** Tout ce qu'une création dépose, vérifié avant d'être essayé ou écrit. */
  private async readSetup(userId: string, input: KernelSetupInput) {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault || vault.state !== 'ACTIVE') throw new KernelServiceError('NO_VAULT');
    if (vault.opaqueRecord) throw new KernelServiceError('VAULT_EXISTS');
    // L'enregistrement est lié à l'époque rendue par `startSetup` : posé sur une autre, il ne s'ouvrirait jamais. Un ancien client ne la nomme pas.
    if (input.epoch !== undefined && input.epoch !== vault.epoch) throw new KernelServiceError('INVALID_INPUT', { reason: 'epoch' });
    await this.requireReadableRecord(input.registrationRecord);
    const keys = readSetupKeys(input);
    return { vault, ...keys, proposal: { credentialId: kernelCredentialId(vault.id, vault.epoch, 'VAULT'), registrationRecord: input.registrationRecord, sealed: keys.sealed } };
  }

  /** L'ouverture d'essai d'une création (#26067) : rien n'est posé. */
  async trySetup(userId: string, input: KernelSetupInput, startLoginRequest: string): Promise<KernelCodeTrial> {
    const { proposal, byCategory } = await this.readSetup(userId, input);
    const categories = KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: byCategory.get(category)! }));
    return { ...(await startCodeTrial(this.opaque, proposal, startLoginRequest, this.now())), categories };
  }

  /**
   * Étape 2 : dépôt de l'enregistrement OPAQUE, de la clé maîtresse enveloppée
   * et des quatre clés de catégorie (enveloppées par MK, mode hérité).
   */
  async finishSetup(userId: string, input: KernelSetupInput & { origin?: string; proof?: KernelCodeProof; opener?: KernelOpener; context?: KernelAttemptContext | null }): Promise<KernelSessionGrant> {
    const { vault, byCategory, kept, proposal } = await this.readSetup(userId, input);
    await requireCodeTrial(this.opaque, proposal, input.proof, this.now());
    const now = this.now();
    // Écriture conditionnelle : deux appareils qui finissent ensemble, un seul gagne.
    const count = await conditionalWrite(this.prisma, (tx) => tx.kernelVault.updateMany({
      where: { id: vault.id, state: 'ACTIVE', epoch: vault.epoch, AND: [unset('opaqueRecord')] },
      data: { opaqueRecord: input.registrationRecord, wrappedMasterKey: input.wrappedMasterKey, codeChangedAt: now, codeKind: readCodeKind(input.codeKind) },
    }));
    if (count !== 1) throw new KernelServiceError('VAULT_EXISTS');
    await this.prisma.kernelCategoryKey.deleteMany({ where: { vaultId: vault.id, epoch: { lte: vault.epoch } } });
    for (const category of KERNEL_CATEGORIES) {
      await this.prisma.kernelCategoryKey.create({
        data: { vaultId: vault.id, category, mode: 'INHERITED', wrappedKey: byCategory.get(category)!, epoch: vault.epoch },
      });
    }
    if (kept) await ensureKeptFolderKey(this.prisma, { vaultId: vault.id, epoch: vault.epoch }, kept);
    await this.ledgerFor(vault.id);
    await resetKernelLedger(this.prisma, vault.id, now);
    this.effects.emitState(userId, 'created', vault.epoch, kernelOrigin(input.origin));
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_CREATED', severity: 'LOW', status: 'SUCCESS', description: 'My Kernel created', context: input.context ?? null,
    });
    const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: vault.id } });
    const opened = await openKernelSession(this.prisma, { vaultId: vault.id, userId, epoch: vault.epoch, now: this.now() }, input.opener ?? null);
    return { ...opened, deposit: depositGrant(vault, keys, 'VAULT') };
  }

  // ── Ouverture ──────────────────────────────────────────────────────────────

  async startUnlock(
    userId: string,
    target: KernelTarget,
    startLoginRequest: string,
    sessionToken: string | null
  ): Promise<{ loginId: string; loginResponse: string; expiresAt: string }> {
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!hasOpaqueShape('startLoginRequest', startLoginRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'startLoginRequest' });
    const { vault, now, known } = await orAskAgain(this.readBeforeReserving(userId, target, sessionToken));
    // Les pauses des ouvertures interrompues sont celles du Kernel : un dossier n'en pose pas et n'en subit pas.
    const counts = target === 'VAULT';
    if (counts && interruptionRetryAt(known, now)) throw this.busy(known, now);
    const loginId = newKernelToken();
    const expiresAt = new Date(now.getTime() + KERNEL_PENDING_ATTEMPT_MS);
    const attempt = { vaultId: vault.id, loginId };
    // Rien n'est parti : ce que la base manque à partir d'ici, réservation comprise, rend la place.
    const lost = (error: unknown) => attemptLost(this.prisma, attempt, error, { expiresAt });
    // LA réservation, en UNE écriture conditionnelle : ni pause, ni essai en place. Un essai échu ne se recouvre pas :
    // il se constate d'abord, sinon il échapperait au compte.
    const count = await conditionalWrite(this.prisma, (tx) => tx.kernelAttemptLedger.updateMany({
      where: {
        vaultId: vault.id,
        AND: [
          { OR: [...unset('lockedUntil').OR, { lockedUntil: { lte: now } }] },
          unset('pendingLoginId'),
          ...(counts ? [sameInterruptions(known)] : []),
        ],
      },
      data: { pendingLoginId: loginId, pendingExpiresAt: expiresAt, pendingTarget: target, pendingServerState: null },
    })).catch(lost);
    if (count !== 1) throw this.busy(await orAskAgain(this.ledgerFor(vault.id)), now, counts);

    // Lu APRÈS la réservation (#26097) : un changement de code retire l'essai en place, donc ce qui se prouvera ici est
    // toujours le code en vigueur, ou l'essai n'est plus là pour l'entendre.
    const record = await this.recordInForce(vault, target).catch(lost);
    if (!record) {
      await releaseAttempt(this.prisma, attempt);
      throw new KernelServiceError(target === 'VAULT' ? 'VAULT_DESTROYED' : 'CATEGORY_NOT_OWN_CODE');
    }
    let started: { loginResponse: string; serverLoginState: string };
    try {
      started = await this.opaque.startLogin(kernelCredentialId(vault.id, vault.epoch, target), record, startLoginRequest);
    } catch {
      // Aucune réponse n'est partie : rien n'a pu être vérifié, la place est rendue sans compter.
      await releaseAttempt(this.prisma, attempt);
      throw new KernelServiceError('INVALID_INPUT', { reason: 'opaque' });
    }
    // Sans cette écriture, la réponse permettrait un essai que rien ne compte : elle ne part que si la place est encore à lui.
    const kept = await settledWrite(this.prisma, (tx) => tx.kernelAttemptLedger.updateMany({
      where: { vaultId: vault.id, pendingLoginId: loginId, pendingExpiresAt: { gt: this.now() } },
      data: { pendingServerState: started.serverLoginState, pendingRecordHash: attemptRecordHash(loginId, record) },
    })).catch(lost);
    if (kept !== 1) throw new KernelServiceError('NO_ATTEMPT', { reason: 'expired' });
    return { loginId, loginResponse: started.loginResponse, expiresAt: expiresAt.toISOString() };
  }

  /** Tout ce qu'une ouverture lit avant de prendre sa place ; un essai échu s'y constate. */
  private async readBeforeReserving(userId: string, target: KernelTarget, sessionToken: string | null) {
    const vault = await this.activeVault(userId);
    if (target !== 'VAULT') {
      // Une catégorie à code propre ne s'ouvre que dans un coffre déjà ouvert : sa clé exige MK.
      await this.requireSession(userId, sessionToken);
      if (!(await this.recordInForce(vault, target))) throw new KernelServiceError('CATEGORY_NOT_OWN_CODE');
    }

    await this.settleExpiredAttempt(vault.id, userId);
    const live = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!live || live.state !== 'ACTIVE') throw new KernelServiceError('VAULT_DESTROYED');

    const now = this.now();
    const known = await this.ledgerFor(vault.id);
    return { vault, now, known };
  }

  /** L'enregistrement que le code de cette porte doit prouver, tel qu'il est MAINTENANT ; `null` si elle n'en a plus. */
  private async recordInForce({ id, epoch }: { id: string; epoch: number }, target: KernelTarget, db: KernelTx = this.prisma): Promise<string | null> {
    if (target !== 'VAULT') {
      const key = await db.kernelCategoryKey.findFirst({ where: { vaultId: id, category: target } });
      return key?.mode === 'OWN_CODE' ? key.opaqueRecord ?? null : null;
    }
    const vault = await db.kernelVault.findUnique({ where: { id } });
    return vault?.state === 'ACTIVE' && vault.epoch === epoch ? vault.opaqueRecord ?? null : null;
  }

  /**
   * Dans la transaction qui ouvre : le coffre est actif et l'essai a prouvé le code en vigueur, quel que soit le nœud qui
   * l'aurait changé. Coffre et dossier s'ÉCRIVENT d'une valeur neuve : lus seulement, un effacement ou un changement au même
   * instant n'entrerait pas en conflit.
   */
  private async holdDoor(tx: KernelTx, vault: { id: string; epoch: number }, target: KernelTarget, proven: { loginId: string; hash: string | null }): Promise<void> {
    const live = await tx.kernelVault.findUnique({ where: { id: vault.id } });
    if (!live || live.state !== 'ACTIVE' || live.epoch !== vault.epoch) throw new KernelServiceError('VAULT_DESTROYED');
    const fresh = (row: { updatedAt: Date }) => ({ updatedAt: new Date(Math.max(this.now().getTime(), row.updatedAt.getTime() + 1)) });
    await tx.kernelVault.updateMany({ where: { id: vault.id }, data: fresh(live) });
    if (target !== 'VAULT') {
      const key = await tx.kernelCategoryKey.findFirst({ where: { vaultId: vault.id, category: target } });
      if (key) await tx.kernelCategoryKey.updateMany({ where: { id: key.id }, data: fresh(key) });
    }
    const record = await this.recordInForce(vault, target, tx);
    if (!record || proven.hash !== attemptRecordHash(proven.loginId, record)) throw new KernelServiceError('NO_ATTEMPT', { reason: 'code-changed' });
  }

  async finishUnlock(
    userId: string,
    loginId: string,
    finishLoginRequest: string,
    context: KernelAttemptContext | null,
    sessionToken: string | null,
    opener: KernelOpener | null = null,
    recover?: unknown
  ): Promise<{ ok: true; grant: KernelUnlockSuccess } | { ok: false; failure: KernelUnlockFailure }> {
    if (!loginId) throw new KernelServiceError('INVALID_INPUT', { reason: 'loginId' });
    if (!hasOpaqueShape('finishLoginRequest', finishLoginRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'finishLoginRequest' });
    const recovering = readRecovering(recover);
    const { vault, ledger } = await this.vaultInAttempt(userId);
    const now = this.now();
    if (ledger.pendingLoginId !== loginId || !ledger.pendingServerState) throw new KernelServiceError('NO_ATTEMPT');
    if (!ledger.pendingExpiresAt || ledger.pendingExpiresAt <= now) {
      await this.settleExpiredAttempt(vault.id, userId);
      throw new KernelServiceError('NO_ATTEMPT', { reason: 'expired' });
    }
    const target = doorOf(ledger.pendingTarget);
    const proven = await this.opaque.finishLogin(ledger.pendingServerState, finishLoginRequest);
    if (!proven) return { ok: false, failure: await this.refuseCode(vault.id, userId, { loginId, target }, context) };

    // Le code est juste : quoi qui empêche d'ouvrir ensuite, cet essai n'est pas une interruption, et sa place se rend.
    const held = { expiresAt: ledger.pendingExpiresAt, ...(target === 'VAULT' ? { counting: ledger } : {}) };
    const release = (error: unknown) => attemptLost(this.prisma, { vaultId: vault.id, loginId }, error, held);
    const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: vault.id } }).catch(release);
    const session = target === 'VAULT' && !recovering ? null : await this.requireSession(userId, sessionToken).catch(release);
    // Le code du Kernel remet SON compteur à zéro ; celui d'un dossier n'y touche pas (#26902). La porte s'ouvre
    // en UNE écriture conditionnée par CET essai. Un changement de code retire l'essai dans SA transaction : l'ancien code n'ouvre rien après lui (#26097).
    let opened: KernelSession | null = null;
    let recovery: KernelFolderRecovery | null = null;
    const count = await settledWrite(this.prisma, async (tx) => {
      const consumed = await tx.kernelAttemptLedger.updateMany({
        where: { vaultId: vault.id, pendingLoginId: loginId, pendingExpiresAt: { gt: this.now() } },
        data: { ...(target === 'VAULT' ? { consecutiveFailures: 0, lockedUntil: null, interruptedOpenings: 0 } : {}), ...NO_PENDING_ATTEMPT },
      });
      if (consumed.count !== 1) return consumed;
      await this.holdDoor(tx, vault, target, { loginId, hash: ledger.pendingRecordHash });
      if (!session) {
        opened = await openKernelSession(tx, { vaultId: vault.id, userId, epoch: vault.epoch, now: this.now() }, opener);
        return consumed;
      }
      if (target === 'VAULT') recovery = recovering && (await recoverFolderHere(tx, session, recovering, this.now()));
      else if (!(await openFolderHere(tx, session.id, target))) throw new KernelServiceError('SESSION_REQUIRED');
      return consumed;
    }).catch(release);
    if (count !== 1) throw new KernelServiceError('NO_ATTEMPT');
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_UNLOCKED', severity: 'LOW', status: 'SUCCESS', description: `My Kernel opened (${target})`, metadata: { target, ...(recovering ? { recover: recovering } : {}) }, context,
    });
    const openedHere: KernelSession = session ? { sessionToken: sessionToken!, expiresAt: session.expiresAt.toISOString(), epoch: vault.epoch } : opened!;
    const grant = unlockGrant(openedHere, { vault, keys, target });
    return { ok: true, grant: recovery ? { ...grant, recovery, deposit: withRecoveredDeposits(grant.deposit, vault, keys, recovery) } : grant };
  }

  /**
   * Le client a vu localement que le code est faux (`finishClientLogin` sans
   * résultat) : l'échec est compté tout de suite, pour un retour immédiat.
   */
  async abortUnlock(userId: string, loginId: string, context: KernelAttemptContext | null): Promise<KernelUnlockFailure> {
    const { vault, ledger } = await this.vaultInAttempt(userId);
    if (ledger.pendingLoginId !== loginId) throw new KernelServiceError('NO_ATTEMPT');
    return this.refuseCode(vault.id, userId, { loginId, target: doorOf(ledger.pendingTarget) }, context);
  }

  /** Un code vu faux : seul celui du Kernel se compte (#26902). */
  private refuseCode(vaultId: string, userId: string, { loginId, target }: { loginId: string; target: KernelTarget }, context: KernelAttemptContext | null): Promise<KernelUnlockFailure> {
    if (target === 'VAULT') return this.recordFailure(vaultId, userId, loginId, context);
    return refuseFolderCode(this.prisma, this.effects, { vaultId, userId, loginId, target, destroyAt: this.destroyAt, context });
  }

  /** Le coffre et son registre, quand la réponse à une ouverture arrive. */
  private vaultInAttempt(userId: string) {
    return attemptRead(async () => {
      const vault = await this.activeVault(userId);
      return { vault, ledger: await this.ledgerFor(vault.id) };
    });
  }

  /** Ce qui empêche une ouverture maintenant : la pause de l'échelle, celle des interruptions, ou un essai en place. */
  private busy(
    ledger: KernelInterruptions & { lockedUntil: Date | null; consecutiveFailures: number; pendingExpiresAt: Date | null },
    now: Date,
    counts = true
  ): KernelServiceError {
    if (ledger.lockedUntil && ledger.lockedUntil > now) {
      return new KernelServiceError('LOCKED', { lockedUntil: ledger.lockedUntil.toISOString(), consecutiveFailures: ledger.consecutiveFailures });
    }
    const retryAt = counts ? interruptionRetryAt(ledger, now) : null;
    if (retryAt) return new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt: retryAt.toISOString(), reason: 'interrupted' });
    return new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt: ledger.pendingExpiresAt?.toISOString() ?? null });
  }

  /**
   * Un essai réservé et resté sans suite au-delà de son délai est une ouverture
   * interrompue, comptée à part. Si sa réponse n'est jamais partie (arrêt de la
   * passerelle), ou s'il visait un dossier (#26902), la place est rendue sans compter. L'écriture porte sur l'essai
   * LU, état compris : deux constats simultanés n'en comptent qu'un. Le journal
   * ne nomme aucun appareil : celui qui constate n'est pas celui qui s'est tu.
   */
  async settleExpiredAttempt(vaultId: string, userId: string): Promise<void> {
    // Le coffre d'abord : un compteur lu après lui n'est jamais celui d'une époque plus ancienne.
    const vault = await this.prisma.kernelVault.findUnique({ where: { id: vaultId } });
    const ledger = await this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    const now = this.now();
    if (vault && isDoomed(vault, ledger, this.destroyAt)) return this.destroy(userId, 'FAILURES', null, { epoch: vault.epoch });
    if (!ledger?.pendingLoginId || (ledger.pendingExpiresAt && ledger.pendingExpiresAt > now)) return;
    const { pendingLoginId, pendingServerState } = ledger;
    const interrupted = pendingServerState && doorOf(ledger.pendingTarget) === 'VAULT' ? afterInterruption(ledger, ledger.pendingExpiresAt ?? now) : null;
    const count = await settledWrite(this.prisma, (tx) => tx.kernelAttemptLedger.updateMany({
      where: { vaultId, pendingLoginId, AND: [pendingServerState ? { pendingServerState } : unset('pendingServerState'), sameInterruptions(ledger)] },
      data: { ...NO_PENDING_ATTEMPT, ...interrupted },
    }));
    if (count !== 1 || !interrupted) return;
    const { interruptedOpenings, interruptedInWindow } = interrupted;
    const retryAt = interruptionRetryAt(interrupted, now);
    await this.effects.recordSecurityEvent({
      userId,
      eventType: 'KERNEL_UNLOCK_INTERRUPTED',
      severity: interruptionsAreMany(interrupted) ? 'MEDIUM' : 'LOW',
      status: 'FAILED',
      description: 'My Kernel: opening interrupted',
      metadata: { interruptedOpenings, interruptedInWindow, retryAt: retryAt?.toISOString() ?? null },
      context: null,
    });
    if (interruptionsAreNotified(interrupted)) await this.effects.sendInterruptedNotice?.({ userId, interruptions: interruptedInWindow, retryAt, at: now });
  }

  /**
   * Compte UN échec du code du KERNEL pour l'essai `loginId` et applique l'échelle. L'écriture est
   * conditionnée par `pendingLoginId` : un même essai ne se compte qu'une fois,
   * même si l'abandon et le refus arrivent ensemble.
   */
  private async recordFailure(
    vaultId: string,
    userId: string,
    loginId: string,
    context: KernelAttemptContext | null
  ): Promise<KernelUnlockFailure> {
    const now = this.now();
    const epoch = await attemptRead(() => this.currentEpoch(userId));
    // Pas compté : l'essai tient encore sa place, et la même demande se refait. Sans délai maximal : compté après la
    // réponse, l'échec n'aurait ni courriel ni ligne au journal.
    const counted = await countFailedAttempt(this.prisma, { vaultId, epoch: epoch ?? 0, loginId, now, destroyAt: this.destroyAt }).catch((error: unknown) => { throw refusalOrRetry(error); });
    if (!counted) return this.failureView(await this.ledgerFor(vaultId), false);
    const { failures, outcome, lockedUntil } = counted;
    await this.effects.recordSecurityEvent({
      userId,
      eventType: 'KERNEL_UNLOCK_FAILED',
      severity: failures >= 7 ? 'CRITICAL' : failures >= 3 ? 'HIGH' : 'MEDIUM',
      status: 'FAILED',
      description: `My Kernel: failed attempt ${failures}/${this.destroyAt}`,
      metadata: { consecutiveFailures: failures, destroyAt: this.destroyAt },
      context,
    });

    if (outcome.destroy) {
      await this.destroy(userId, 'FAILURES', context, { epoch });
      return { consecutiveFailures: failures, lockedUntil: null, destroyed: true, attemptsBeforeNextConsequence: 0, nextFailureDestroys: false };
    }

    if (lockedUntil) {
      this.effects.emitState(userId, 'locked', epoch ?? 0);
      await this.effects.recordSecurityEvent({
        userId, eventType: 'KERNEL_LOCKED', severity: 'HIGH', status: 'BLOCKED',
        description: `My Kernel paused until ${lockedUntil.toISOString()}`, metadata: { consecutiveFailures: failures, lockedUntil: lockedUntil.toISOString() }, context,
      });
    }
    if (outcome.email) {
      const destroyToken = kernelEmailOffersDestroy(outcome.email)
        ? await this.issueDestroyToken(vaultId, userId, epoch ?? 0)
        : null;
      await this.effects.sendAlert({
        userId, vaultId, email: outcome.email, consecutiveFailures: failures, lockedUntil, destroyAt: this.destroyAt, context, destroyToken, at: now,
        position: await consentedPosition(this.prisma, vaultId, context?.position),
      });
    }
    return this.failureView({ consecutiveFailures: failures, lockedUntil }, false);
  }

  private failureView(ledger: { consecutiveFailures: number; lockedUntil: Date | null }, destroyed: boolean): KernelUnlockFailure {
    const now = this.now();
    return {
      consecutiveFailures: ledger.consecutiveFailures,
      lockedUntil: ledger.lockedUntil && ledger.lockedUntil > now ? ledger.lockedUntil.toISOString() : null,
      destroyed,
      attemptsBeforeNextConsequence: kernelAttemptsBeforeNextConsequence(ledger.consecutiveFailures, this.destroyAt).attempts,
      nextFailureDestroys: kernelNextFailureDestroys(ledger.consecutiveFailures, this.destroyAt),
    };
  }

  // ── Sessions ───────────────────────────────────────────────────────────────

  /** Vérifie et PROLONGE (15 min glissantes) la session d'ouverture. */
  async requireSession(userId: string, sessionToken: string | null) {
    if (!sessionToken) throw new KernelServiceError('SESSION_REQUIRED');
    const session = await this.prisma.kernelSession.findUnique({ where: { tokenHash: hashKernelToken(sessionToken) } });
    const now = this.now();
    if (!session || session.userId !== userId || session.expiresAt <= now) throw new KernelServiceError('SESSION_REQUIRED');
    const [vault, ledger] = await Promise.all([
      this.prisma.kernelVault.findUnique({ where: { userId } }),
      this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId: session.vaultId }, select: { lockedUntil: true } }),
    ]);
    // La pause ferme toute session, avant même que sa ligne soit effacée (#21491).
    const paused = Boolean(ledger?.lockedUntil && ledger.lockedUntil > now);
    if (!vault || vault.state !== 'ACTIVE' || vault.epoch !== session.epoch || vault.id !== session.vaultId || paused) {
      throw new KernelServiceError('SESSION_REQUIRED');
    }
    const expiresAt = new Date(now.getTime() + KERNEL_SESSION_TTL_MS);
    // Révoquée entre ces lectures : le coffre lu est peut-être celui d'après un changement de code.
    const { count } = await this.prisma.kernelSession.updateMany({ where: { id: session.id }, data: { expiresAt } });
    if (count !== 1) throw new KernelServiceError('SESSION_REQUIRED');
    return { ...session, expiresAt, vault } as {
      id: string; vaultId: string; epoch: number; openedCategories: string[]; expiresAt: Date; vault: { id: string; epoch: number; userId: string; opaqueRecord: string | null };
    };
  }

  async lock(userId: string, sessionToken: string | null): Promise<void> {
    if (!sessionToken) return;
    await this.prisma.kernelSession.deleteMany({ where: { tokenHash: hashKernelToken(sessionToken), userId } });
  }

  /** Permet ou retire la position GPS dans les courriels d'alerte ; la date reste celle du premier accord (#22777). */
  async allowAlertPosition(userId: string, sessionToken: string | null, enabled: boolean): Promise<void> {
    const { vaultId, epoch } = await this.requireSession(userId, sessionToken);
    await writeAlertConsent(this.prisma, { vaultId, epoch, since: enabled ? this.now() : null });
  }

  /** Une catégorie à code propre exige que la session l'ait ouverte. */
  async requireCategoryAccess(userId: string, sessionToken: string | null, category: KernelFolder) {
    const session = await this.requireSession(userId, sessionToken);
    await openedFolderKey(this.prisma, session, category);
    return session;
  }

  // ── Changement de code ─────────────────────────────────────────────────────

  async startCodeChange(userId: string, sessionToken: string | null, target: KernelTarget, registrationRequest: string): Promise<{ registrationResponse: string }> {
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!hasOpaqueShape('registrationRequest', registrationRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'registrationRequest' });
    const session = await this.requireSession(userId, sessionToken);
    if (target !== 'VAULT') await recodableFolderKey(this.prisma, session, target);
    const registrationResponse = await this.registrationResponse(kernelCredentialId(session.vaultId, session.epoch, target), registrationRequest);
    return { registrationResponse };
  }

  /** Une requête que la bibliothèque refuse est une entrée fausse, pas une panne. */
  private async registrationResponse(credentialId: string, registrationRequest: string): Promise<string> {
    return this.opaque.createRegistrationResponse(credentialId, registrationRequest).catch(() => {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'registrationRequest' });
    });
  }

  private async requireReadableRecord(record: string | null | undefined): Promise<void> {
    if (!hasOpaqueShape('registrationRecord', record) || !(await this.opaque.canReadRecord(record))) {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'registrationRecord' });
    }
  }

  /** Un code proposé, vérifié avant d'être essayé ou écrit. Sans enregistrement, un dossier rend son code propre : seule sa clé s'essaie (#26438). */
  private async readCodeChange(userId: string, sessionToken: string | null, input: KernelCodeInput) {
    if (!isKernelTarget(input.target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!isSealedKey(input.wrappedKey)) throw new KernelServiceError('INVALID_INPUT', { reason: 'wrappedKey' });
    const session = await this.requireSession(userId, sessionToken);
    if (input.target !== 'VAULT') await recodableFolderKey(this.prisma, session, input.target);
    const credentialId = kernelCredentialId(session.vaultId, session.epoch, input.target);
    if (input.target !== 'VAULT' && input.mode !== 'OWN_CODE') return { session, proposal: { credentialId, registrationRecord: '', sealed: [input.wrappedKey] } };
    await this.requireReadableRecord(input.registrationRecord);
    const recoveryKey = input.target === 'VAULT' ? null : readRecoveryKey(input.recoveryKey);
    return { session, proposal: { credentialId, registrationRecord: input.registrationRecord!, sealed: [input.wrappedKey, ...(recoveryKey ? [recoveryKey] : [])] } };
  }

  /** L'ouverture d'essai d'un nouveau code (#26067) : l'ancien reste en place, et rien n'est compté. */
  async tryCodeChange(userId: string, sessionToken: string | null, input: KernelCodeInput, startLoginRequest: string): Promise<KernelCodeTrial> {
    const { proposal } = await this.readCodeChange(userId, sessionToken, input);
    return startCodeTrial(this.opaque, proposal, startLoginRequest, this.now());
  }

  /**
   * Fin du changement :
   * - `VAULT` : nouvel enregistrement + MK ré-enveloppée (aucun fichier rechiffré) ;
   * - catégorie, `OWN_CODE` : enregistrement de la catégorie + CK ré-enveloppée sous HKDF(MK ‖ export_key) ;
   * - catégorie, `INHERITED` : retrait du code propre, CK ré-enveloppée sous MK.
   */
  async finishCodeChange(userId: string, sessionToken: string | null, input: KernelCodeInput & { origin?: string; proof?: KernelCodeProof; context?: KernelAttemptContext | null }): Promise<void> {
    const { session, proposal } = await this.readCodeChange(userId, sessionToken, input);
    // Un essai qui n'a pas ouvert ne touche à rien : l'ancien code reste.
    await requireCodeTrial(this.opaque, proposal, input.proof, this.now());
    const now = this.now();
    if (input.target === 'VAULT') {
      // Bornée à l'époque de la session ET au code qu'elle a ouvert : jamais sur un coffre en cours d'effacement ou
      // remplacé, ni par-dessus le code qu'un autre appareil vient de poser. Les autres appareils reverrouillent dans
      // la même transaction : aucun ne passe entre le nouveau code et sa révocation.
      const changed = await settledWrite(this.prisma, async (tx) => {
        // La session se relit par une ÉCRITURE, d'une valeur NEUVE : reposer la même ne compterait pas comme une écriture
        // pour MongoDB, et la refermer au même instant n'entrerait pas en conflit.
        const alive = await tx.kernelSession.updateMany({ where: { id: session.id }, data: { expiresAt: new Date(session.expiresAt.getTime() + 1) } });
        if (alive.count !== 1) return alive;
        const written = await tx.kernelVault.updateMany({
          where: { id: session.vaultId, state: 'ACTIVE', epoch: session.epoch, opaqueRecord: session.vault.opaqueRecord },
          data: { opaqueRecord: input.registrationRecord, wrappedMasterKey: input.wrappedKey, codeChangedAt: now, codeKind: readCodeKind(input.codeKind) },
        });
        if (written.count !== 1) return written;
        await tx.kernelSession.deleteMany({ where: { vaultId: session.vaultId, NOT: { id: session.id } } });
        if (!(await withdrawAttempt(tx, session.vaultId, 'VAULT', now))) throw new KernelServiceError('SESSION_REQUIRED');
        return written;
      });
      if (changed !== 1) throw new KernelServiceError('SESSION_REQUIRED');
      this.effects.emitState(userId, 'code-changed', session.epoch, kernelOrigin(input.origin));
      await this.effects.recordSecurityEvent({ userId, eventType: 'KERNEL_CODE_CHANGED', severity: 'MEDIUM', status: 'SUCCESS', description: 'My Kernel code changed', context: input.context ?? null });
      return;
    }
    const mode = input.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED';
    // Retirer ou changer un code propre exige d'avoir ouvert cette catégorie.
    const key = await openedFolderKey(this.prisma, session, input.target);
    if (!key) throw new KernelServiceError('NO_VAULT');
    const recoded = await settledWrite(this.prisma, async (tx) => {
      // Comme pour le coffre : une session refermée au même instant ne change plus rien.
      const alive = await tx.kernelSession.updateMany({ where: { id: session.id }, data: { expiresAt: new Date(session.expiresAt.getTime() + 1) } });
      if (alive.count !== 1) throw new KernelServiceError('SESSION_REQUIRED');
      const written = await tx.kernelCategoryKey.updateMany({
        // Le code LU, pas seulement la ligne : celui qu'un autre appareil vient de poser ne s'écrase pas.
        where: { id: key.id, mode: key.mode, AND: [key.opaqueRecord ? { opaqueRecord: key.opaqueRecord } : unset('opaqueRecord')] },
        // La copie suit la clé : non redonnée, elle s'efface (#26902).
        data: { mode, wrappedKey: input.wrappedKey, opaqueRecord: mode === 'OWN_CODE' ? input.registrationRecord : null, recoveryKey: mode === 'OWN_CODE' ? readRecoveryKey(input.recoveryKey) : null },
      });
      if (written.count !== 1) return written;
      if (!(await withdrawAttempt(tx, session.vaultId, input.target, now))) throw new KernelServiceError('SESSION_REQUIRED');
      await closeFolderElsewhere(tx, session, input.target);
      // L'appareil qui pose le code tient déjà la clé du dossier : il y reste.
      if (mode === 'OWN_CODE') await openFolderHere(tx, session.id, input.target);
      return written;
    });
    if (recoded !== 1) throw new KernelServiceError('SESSION_REQUIRED', { category: input.target });
    this.effects.emitState(userId, 'category-code-changed', session.epoch, kernelOrigin(input.origin));
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_CATEGORY_CODE_CHANGED', severity: 'MEDIUM', status: 'SUCCESS',
      description: `My Kernel category ${input.target} → ${mode}`, metadata: { category: input.target, mode }, context: input.context ?? null,
    });
  }

  /** Dépose la copie d'une clé de dossier que son code propre protège déjà (#26902). */
  async keepRecoveryKey(userId: string, sessionToken: string | null, input: Parameters<typeof keepRecoveryKey>[2]) {
    return keepRecoveryKey(this.prisma, await this.requireSession(userId, sessionToken), input);
  }

  // ── Destruction ────────────────────────────────────────────────────────────

  /** L'époque du coffre en place : à lire AU DÉPART d'une demande d'effacement, avant toute attente. */
  async currentEpoch(userId: string): Promise<number | null> {
    return (await this.prisma.kernelVault.findUnique({ where: { userId } }))?.epoch ?? null;
  }

  /**
   * Destruction idempotente (§ 6.3) : ACTIVE → DESTROYING en effaçant d'abord
   * les enregistrements OPAQUE et les clés enveloppées (effacement
   * cryptographique, instantané), puis les blobs, puis DESTROYED. Bornée à
   * l'époque demandée : un coffre recréé entre-temps n'est jamais touché.
   */
  async destroy(
    userId: string,
    reason: 'FAILURES' | 'USER_REQUEST' | 'EMAIL_LINK',
    context: KernelAttemptContext | null,
    { epoch }: { readonly epoch?: number | null } = {}
  ): Promise<void> {
    const now = this.now();
    const erasure = await this.beginErasure(userId, reason, epoch, now);
    if (!erasure) return;
    this.effects.emitState(userId, 'destroyed', erasure.epoch);
    const notice = await eraseKernelEpoch(this.prisma, erasure, (keys) => this.effects.removeBlobs(keys), this.now);
    if (!notice) return;
    // Le Kernel EST effacé : une annonce qui échoue reste due, elle ne fait pas échouer la demande.
    await announceErasedOrLater(this.prisma, this.effects, notice, { context, destroyAt: this.destroyAt, now: this.now() });
  }

  /** L'effacement cryptographique, conditionné à l'époque. `null` : il n'y a plus rien à effacer de cette époque. */
  private async beginErasure(userId: string, reason: string, asked: number | null | undefined, erasedAt: Date): Promise<KernelErasure | null> {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault || vault.state === 'DESTROYED' || vault.epoch !== (asked === undefined ? vault.epoch : asked)) return null;
    const erasure = { vaultId: vault.id, userId, epoch: vault.epoch, erasedAt, reason };
    return (await settledWrite(this.prisma, (tx) => closeVault(tx, erasure))) === 1 ? erasure : null;
  }

  private async issueDestroyToken(vaultId: string, userId: string, epoch: number): Promise<string> {
    const token = newDestroyToken(epoch);
    await this.prisma.kernelDestroyToken.create({
      data: { tokenHash: hashKernelToken(token), vaultId, userId, expiresAt: new Date(this.now().getTime() + KERNEL_DESTROY_TOKEN_TTL_MS) },
    });
    return token;
  }

  /**
   * Page W1 : le lien seul ne détruit rien. Il faut ÊTRE CONNECTÉ au compte
   * propriétaire et en donner le mot de passe (la route exige les deux, #26091)
   * ET un jeton vivant de ce coffre, émis à SON époque. C'est l'effacement qui
   * supprime le lien : s'il échoue, le lien vaut encore (#26093).
   */
  async destroyWithEmailToken(userId: string, token: string, context: KernelAttemptContext | null): Promise<void> {
    if (!token) throw new KernelServiceError('INVALID_INPUT');
    // Lue AVANT le jeton : une recréation efface les liens d'avant, celui-ci ne se trouverait plus.
    const epoch = await this.currentEpoch(userId);
    const row = await this.prisma.kernelDestroyToken.findUnique({ where: { tokenHash: hashKernelToken(token) } });
    const now = this.now();
    const issuedAt = destroyTokenEpoch(token);
    if (issuedAt !== null && issuedAt !== epoch) throw new KernelServiceError('INVALID_INPUT', { reason: 'token' });
    if (!row || row.userId !== userId || row.usedAt || row.expiresAt <= now) throw new KernelServiceError('INVALID_INPUT', { reason: 'token' });
    await this.destroy(userId, 'EMAIL_LINK', context, { epoch });
  }

  // ── Éléments ───────────────────────────────────────────────────────────────

  /** Pose la clé d'un dossier sur un coffre qui ne l'a pas encore ; rend toujours la clé en place. */
  async createFolder(userId: string, sessionToken: string | null, input: { folder: string; wrappedKey: string }): Promise<KernelServedFolderKey> {
    const key = readFolderKey(input);
    if (!key) throw new KernelServiceError('INVALID_INPUT', { reason: 'folder' });
    const session = await this.requireSession(userId, sessionToken);
    return ensureKeptFolderKey(this.prisma, session, key);
  }

  /** Range des éléments gardés dans un autre dossier d'éléments gardés (#26896), les deux ouverts dans cette session. */
  async moveItems(userId: string, sessionToken: string | null, input: Readonly<Record<string, unknown>>): Promise<KernelItemMoveReply> {
    const move = readItemMove(input);
    return moveKeptItems(this.prisma, await this.requireSession(userId, sessionToken), move);
  }

  async createItem(userId: string, sessionToken: string | null, input: SessionItemInput): Promise<KernelItem> {
    const item = readSessionItem(input);
    return this.line(userId, async () => {
      const session = await this.requireCategoryAccess(userId, sessionToken, item.category);
      await requireFolderReady(this.prisma, session, item.category);
      return this.turns(session.vaultId, () => createSessionItem(this.prisma, session, item, (keys) => this.effects.removeBlobs(keys)));
    });
  }

  async itemForWrite(userId: string, sessionToken: string | null, itemId: string) {
    const item = await this.itemOf(userId, sessionToken, itemId);
    if (item.state !== 'PENDING') throw new KernelServiceError('INVALID_INPUT', { reason: 'committed' });
    if (item.depositKeyId) throw new KernelServiceError('INVALID_INPUT', { reason: 'deposit' });
    return item;
  }

  async commitItem(userId: string, sessionToken: string | null, itemId: string, partsPresent: (item: { storageKey: string; partCount: number }) => Promise<boolean>) {
    return commitSessionItem(this.prisma, await this.itemOf(userId, sessionToken, itemId), this.now(), partsPresent);
  }

  async listItems(userId: string, sessionToken: string | null, category: KernelFolder, cursor: string | null, limit: number, deposits = false) {
    const { vaultId, epoch } = await this.requireCategoryAccess(userId, sessionToken, category);
    return kernelItemPage(this.prisma, { vaultId, epoch, category }, { cursor, limit, deposits });
  }

  /** Une ligne gardée, dans la forme de la liste ; un ajout en cours répond comme un élément absent. */
  async keptItem(userId: string, sessionToken: string | null, itemId: string, deposits: boolean) {
    const { id } = await this.itemOf(userId, sessionToken, itemId);
    const item = await kernelItemServed(this.prisma, id, deposits);
    if (!item) throw new KernelServiceError('INVALID_INPUT', { reason: 'not-found' });
    return item;
  }

  /** Un élément du coffre de l'appelant, dans une catégorie qu'il a le droit d'ouvrir. */
  async itemOf(userId: string, sessionToken: string | null, itemId: string) {
    const session = await this.requireSession(userId, sessionToken);
    const item = OBJECT_ID.test(itemId)
      ? await this.prisma.kernelItem.findFirst({ where: { id: itemId, vaultId: session.vaultId, epoch: session.epoch } })
      : null;
    if (!item) throw new KernelServiceError('INVALID_INPUT', { reason: 'not-found' });
    if (!isKernelFolder(item.category)) throw new KernelServiceError('INVALID_INPUT', { reason: 'category' });
    await this.requireCategoryAccess(userId, sessionToken, item.category);
    return item;
  }

  async deleteItem(userId: string, sessionToken: string | null, itemId: string): Promise<void> {
    const item = await this.itemOf(userId, sessionToken, itemId);
    // La ligne d'abord, comme au balayage : servie sans ses fichiers, elle passerait pour une copie encore bonne.
    await settledWrite(this.prisma, (tx) => tx.kernelItem.deleteMany({ where: { id: item.id } }));
    await this.effects.removeBlobs(kernelPartKeys(item));
  }

  // ── Interne ────────────────────────────────────────────────────────────────

  /** Le coffre en place et prêt : seul il s'ouvre, et seul il reçoit un dépôt. */
  async activeVault(userId: string) {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault) throw new KernelServiceError('NO_VAULT');
    if (vault.state !== 'ACTIVE') throw new KernelServiceError('VAULT_DESTROYED');
    if (!vault.opaqueRecord) throw new KernelServiceError('NO_VAULT');
    return vault;
  }

  private async ledgerFor(vaultId: string) {
    const ledger = await this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    if (ledger) return ledger;
    try {
      return await this.prisma.kernelAttemptLedger.create({ data: { vaultId, consecutiveFailures: 0 } });
    } catch (error) {
      const written = await this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
      if (!written) throw refusalOrRetry(error);
      return written;
    }
  }
}
