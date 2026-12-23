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
 * pause en cours, aucun essai en cours non expiré). L'essai est compté comme un
 * échec s'il n'aboutit pas : refus du serveur (`finishUnlock`), abandon déclaré
 * (`abortUnlock`, le client a vu localement que le code est faux), ou expiration
 * (`settleExpiredAttempt`, deux minutes sans réponse). Abandonner l'échange ne
 * rend donc AUCUN essai gratuit, et deux appareils ne devinent pas en parallèle.
 * Les conséquences (pause, courriel, destruction) ne tombent qu'à l'échec
 * CONSTATÉ : un 3e essai juste n'envoie aucun courriel.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  KERNEL_DESTROY_AT,
  kernelAttemptPolicy,
  kernelAttemptsBeforeNextConsequence,
  kernelEmailOffersDestroy,
  kernelNextFailureDestroys,
  type KernelAlertEmail,
} from '@meeshy/shared/utils/kernel-attempt-policy';
import {
  KERNEL_CATEGORIES,
  KERNEL_KEPT_FOLDER,
  isKernelCategory,
  isKernelFolder,
  type KernelCategory,
  type KernelFolder,
} from '@meeshy/shared/types/kernel-kept';
import {
  KERNEL_ITEM_SELECT,
  ensureKeptFolderKey,
  isClientItemId,
  isSealedKey,
  keptFolderKeys,
  kernelItemPage,
  readKeptFolderKey,
  partsMatchCipherSize,
  sealedManifestBytes,
  type KernelFolderKey,
  type KernelKeptFolder,
} from './kernel-kept-store';
import { KERNEL_DESTROY_TOKEN_TTL_MS, destroyTokenEpoch, eraseKernelAccess, eraseKernelItems, newDestroyToken, unset, type KernelErasure } from './kernel-erase';
import { hasOpaqueShape, kernelCredentialId, type KernelOpaqueServer } from './KernelOpaqueServer';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

export { KERNEL_CATEGORIES, isKernelCategory, isKernelFolder, type KernelCategory, type KernelFolder };
export type KernelTarget = 'VAULT' | KernelCategory;

const OBJECT_ID = /^[a-f0-9]{24}$/;
const KERNEL_ORIGIN_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** L'origine d'une action (#22450) : un jeton aléatoire du client, jamais un secret ; mal formée ⇒ ignorée. */
export function kernelOrigin(value: unknown): string | undefined {
  return typeof value === 'string' && KERNEL_ORIGIN_PATTERN.test(value) ? value : undefined;
}

export function isKernelTarget(value: unknown): value is KernelTarget {
  return value === 'VAULT' || isKernelCategory(value);
}

/** Durée de vie d'un essai OPAQUE en cours : passé ce délai, il compte comme un échec. */
export const KERNEL_PENDING_ATTEMPT_MS = 2 * 60 * 1000;
/** Session d'ouverture : 15 min glissantes. */
export const KERNEL_SESSION_TTL_MS = 15 * 60 * 1000;
/** Un dépôt non validé au-delà de 24 h est balayé. */
export const KERNEL_PENDING_ITEM_TTL_MS = 24 * 60 * 60 * 1000;
/** Taille maximale d'une part de blob. */
export const KERNEL_MAX_PART_BYTES = 8 * 1024 * 1024;
/** Nombre maximal de parts d'un élément (8 Mio × 512 = 4 Gio). */
export const KERNEL_MAX_PARTS = 512;

/** Les paliers de taille servis (aucune taille exacte ne sort du coffre). */
export function kernelSizeBucket(bytes: number): number {
  const KIB = 1024;
  if (bytes <= 0) return 0;
  let bucket = 64 * KIB;
  while (bucket < bytes) bucket *= 2;
  return bucket;
}

/** Les clés de stockage des parts d'un élément : `kernel/<coffre>/<élément>/<n>`. */
export function kernelPartKeys(item: { storageKey: string; partCount: number }): string[] {
  if (!item.storageKey) return [];
  return Array.from({ length: Math.max(0, item.partCount) }, (_, n) => `${item.storageKey}/${n}`);
}

export function hashKernelToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function newToken(): string {
  return randomBytes(32).toString('base64url');
}

// ── Contrats d'entrée / sortie ───────────────────────────────────────────────

/** Ce qui décrit l'appareil qui tente, pour le journal et les courriels. */
export interface KernelAttemptContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly deviceFingerprint: string | null;
  /** « Ville, Pays » déduit de l'IP (L6), jamais une position GPS sans consentement. */
  readonly location: string | null;
  readonly deviceLabel: string | null;
  readonly timezone: string | null;
}

export interface KernelAlertRequest {
  readonly userId: string;
  readonly vaultId: string;
  readonly email: KernelAlertEmail;
  readonly consecutiveFailures: number;
  readonly lockedUntil: Date | null;
  readonly destroyAt: number;
  readonly context: KernelAttemptContext | null;
  /** Lien « Tout supprimer maintenant » (jeton en clair, jamais stocké en clair). */
  readonly destroyToken: string | null;
  readonly at: Date;
}

export interface KernelSideEffects {
  sendAlert(request: KernelAlertRequest): Promise<void>;
  recordSecurityEvent(event: {
    userId: string;
    eventType: string;
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    status: 'SUCCESS' | 'FAILED' | 'BLOCKED';
    description: string;
    metadata?: Record<string, unknown>;
    context: KernelAttemptContext | null;
  }): Promise<void>;
  /**
   * `origin` : le jeton opaque que l'appareil qui agit a joint à sa requête,
   * rendu tel quel pour qu'il reconnaisse SON écho ; absent ⇒ tout appareil verrouille.
   */
  emitState(userId: string, reason: 'locked' | 'destroyed' | 'code-changed' | 'category-code-changed' | 'created', epoch: number, origin?: string): void;
  /** Efface les parts d'un blob ; idempotent (une clé absente ne lève pas). */
  removeBlobs(keys: readonly string[]): Promise<void>;
}

/**
 * Ce que CETTE passerelle sait garder hors des quatre catégories (#26055). Constant, servi dans les trois états : on
 * apprend qu'on pourrait garder un message avant d'avoir un Kernel, et rien sur l'état d'un dossier, que `folders` seul dit.
 * Absent chez une passerelle plus ancienne.
 */
const SUPPORTED_FOLDERS: readonly KernelKeptFolder[] = [KERNEL_KEPT_FOLDER];

export type KernelStatus = KernelVaultStatus & { readonly supportedFolders: readonly KernelKeptFolder[] };

type KernelVaultStatus =
  | { readonly state: 'NONE' }
  | { readonly state: 'DESTROYED'; readonly destroyedAt: string | null; readonly reason: string | null; readonly epoch: number }
  | {
      readonly state: 'ACTIVE';
      readonly vaultId: string;
      readonly epoch: number;
      readonly ready: boolean;
      readonly consecutiveFailures: number;
      readonly lockedUntil: string | null;
      readonly attemptInProgress: boolean;
      readonly attemptsBeforeNextConsequence: number;
      readonly nextConsequence: 'pause' | 'destroy';
      readonly nextPauseMs: number;
      readonly nextFailureDestroys: boolean;
      readonly destroyAt: number;
      readonly categories: ReadonlyArray<{ category: KernelCategory; mode: 'INHERITED' | 'OWN_CODE'; itemCount: number }>;
      /** Les dossiers hors des quatre catégories (#26055), dans un champ À PART : un client livré refuse toute valeur neuve de `categories`. */
      readonly folders: ReadonlyArray<{ folder: KernelKeptFolder; ready: boolean; itemCount: number }>;
    };

export type KernelError =
  | 'NO_VAULT'
  | 'VAULT_EXISTS'
  | 'VAULT_DESTROYED'
  | 'LOCKED'
  | 'ATTEMPT_IN_PROGRESS'
  | 'NO_ATTEMPT'
  | 'WRONG_CODE'
  | 'CATEGORY_NOT_OWN_CODE'
  | 'SESSION_REQUIRED'
  | 'INVALID_INPUT';

export class KernelServiceError extends Error {
  constructor(
    readonly code: KernelError,
    readonly details: Record<string, unknown> = {}
  ) {
    super(code);
  }
}

// ── Accès aux données (sous-ensemble de PrismaClient, pour les tests) ───────

type KernelModels = 'kernelVault' | 'kernelCategoryKey' | 'kernelItem' | 'kernelAttemptLedger' | 'kernelDestroyToken' | 'kernelSession';
type KernelTx = Pick<PrismaClient, KernelModels>;
export type KernelPrisma = Pick<PrismaClient, KernelModels | '$transaction'>;

/** P2034 : MongoDB a annulé la transaction sur un conflit d'écriture — une autre requête a gagné. */
function isWriteConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2034';
}

export interface KernelVaultServiceOptions {
  readonly prisma: KernelPrisma;
  readonly opaque: KernelOpaqueServer;
  readonly effects: KernelSideEffects;
  readonly destroyAt?: number;
  readonly now?: () => Date;
}

export interface KernelSessionGrant {
  readonly sessionToken: string;
  readonly expiresAt: string;
  readonly epoch: number;
}

export interface KernelUnlockSuccess extends KernelSessionGrant {
  readonly target: KernelTarget;
  /** Clé maîtresse enveloppée (ouverture du coffre seulement). */
  readonly wrappedMasterKey: string | null;
  /** Clés de catégorie servies : les héritées à l'ouverture du coffre, celle de la catégorie à son ouverture. */
  readonly categories: ReadonlyArray<{ category: KernelCategory; mode: 'INHERITED' | 'OWN_CODE'; wrappedKey: string | null }>;
  /** Les clés de dossier, à l'ouverture du coffre seulement. */
  readonly folders: readonly KernelFolderKey[];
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

  constructor(options: KernelVaultServiceOptions) {
    this.prisma = options.prisma;
    this.opaque = options.opaque;
    this.effects = options.effects;
    this.destroyAt = options.destroyAt ?? KERNEL_DESTROY_AT;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * L'écriture conditionnelle ATOMIQUE du coffre (#22272, revue adversariale).
   * Hors transaction, `updateMany` de Prisma 6 sur MongoDB lit les `_id` qui
   * satisfont le filtre, puis écrit sur `{ _id: { $in } }` sans le refiltrer
   * (décision #9745) : N réservations d'essai simultanées réussissaient toutes,
   * et seul le dernier essai était compté. Dans une transaction, la seconde
   * écriture d'un même document est annulée par un conflit d'écriture : elle
   * compte alors 0, comme si elle avait trouvé la place prise.
   */
  private async conditionalWrite(write: (tx: KernelTx) => Promise<{ count: number }>): Promise<number> {
    try {
      const { count } = await this.prisma.$transaction((tx) => write(tx));
      return count;
    } catch (error) {
      if (isWriteConflict(error)) return 0;
      throw error;
    }
  }

  // ── Lecture ────────────────────────────────────────────────────────────────

  async status(userId: string): Promise<KernelStatus> {
    return { ...(await this.vaultStatus(userId)), supportedFolders: SUPPORTED_FOLDERS };
  }

  private async vaultStatus(userId: string): Promise<KernelVaultStatus> {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault) return { state: 'NONE' };
    if (vault.state !== 'ACTIVE') {
      return { state: 'DESTROYED', destroyedAt: vault.destroyedAt?.toISOString() ?? null, reason: vault.destroyedReason ?? null, epoch: vault.epoch };
    }
    await this.settleExpiredAttempt(vault.id, userId, null);
    const fresh = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!fresh || fresh.state !== 'ACTIVE') return this.vaultStatus(userId);
    const ledger = await this.ledgerFor(fresh.id);
    const now = this.now();
    const lockedUntil = ledger.lockedUntil && ledger.lockedUntil > now ? ledger.lockedUntil : null;
    const before = kernelAttemptsBeforeNextConsequence(ledger.consecutiveFailures, this.destroyAt);
    const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: fresh.id } });
    const counts = await this.prisma.kernelItem.groupBy({
      by: ['category'],
      where: { vaultId: fresh.id, state: 'COMMITTED', epoch: fresh.epoch },
      _count: { _all: true },
    });
    const itemCountOf = (folder: KernelFolder) => counts.find((c) => c.category === folder)?._count._all ?? 0;
    return {
      state: 'ACTIVE',
      vaultId: fresh.id,
      epoch: fresh.epoch,
      ready: Boolean(fresh.opaqueRecord && fresh.wrappedMasterKey),
      consecutiveFailures: ledger.consecutiveFailures,
      lockedUntil: lockedUntil?.toISOString() ?? null,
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
        };
      }),
      folders: [{ folder: KERNEL_KEPT_FOLDER, ready: keptFolderKeys(keys, fresh.epoch).length > 0, itemCount: itemCountOf(KERNEL_KEPT_FOLDER) }],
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
      await this.conditionalWrite((tx) => tx.kernelVault.updateMany({
        where: { id: destroyed.id, state: 'DESTROYED', epoch: destroyed.epoch },
        data: { state: 'ACTIVE', epoch: destroyed.epoch + 1, destroyedAt: null, destroyedReason: null, opaqueRecord: null, wrappedMasterKey: null },
      }));
      vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
      if (!vault || vault.state !== 'ACTIVE') throw new KernelServiceError('VAULT_DESTROYED');
      if (vault.opaqueRecord) throw new KernelServiceError('VAULT_EXISTS');
    }
    await this.ledgerFor(vault.id);
    const registrationResponse = await this.registrationResponse(kernelCredentialId(vault.id, vault.epoch, 'VAULT'), registrationRequest);
    return { registrationResponse, epoch: vault.epoch };
  }

  /**
   * Étape 2 : dépôt de l'enregistrement OPAQUE, de la clé maîtresse enveloppée
   * et des quatre clés de catégorie (enveloppées par MK, mode hérité).
   */
  async finishSetup(
    userId: string,
    input: { registrationRecord: string; wrappedMasterKey: string; categories: ReadonlyArray<{ category: string; wrappedKey: string }>; folders?: ReadonlyArray<{ folder: string; wrappedKey: string }>; origin?: string }
  ): Promise<KernelSessionGrant> {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault || vault.state !== 'ACTIVE') throw new KernelServiceError('NO_VAULT');
    if (vault.opaqueRecord) throw new KernelServiceError('VAULT_EXISTS');
    await this.requireReadableRecord(input.registrationRecord);
    if (!isSealedKey(input.wrappedMasterKey)) throw new KernelServiceError('INVALID_INPUT', { reason: 'wrappedMasterKey' });
    const byCategory = new Map(input.categories.map((c) => [c.category, c.wrappedKey]));
    if (!KERNEL_CATEGORIES.every((c) => isSealedKey(byCategory.get(c)))) {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'categories' });
    }
    const kept = readKeptFolderKey(input.folders ?? []);
    if (kept === undefined) throw new KernelServiceError('INVALID_INPUT', { reason: 'folders' });
    const now = this.now();
    // Écriture conditionnelle : deux appareils qui finissent ensemble, un seul gagne.
    const count = await this.conditionalWrite((tx) => tx.kernelVault.updateMany({
      where: { id: vault.id, state: 'ACTIVE', epoch: vault.epoch, AND: [unset('opaqueRecord')] },
      data: { opaqueRecord: input.registrationRecord, wrappedMasterKey: input.wrappedMasterKey, codeChangedAt: now },
    }));
    if (count !== 1) throw new KernelServiceError('VAULT_EXISTS');
    await this.prisma.kernelCategoryKey.deleteMany({ where: { vaultId: vault.id, epoch: { lte: vault.epoch } } });
    for (const category of KERNEL_CATEGORIES) {
      await this.prisma.kernelCategoryKey.create({
        data: { vaultId: vault.id, category, mode: 'INHERITED', wrappedKey: byCategory.get(category)!, epoch: vault.epoch },
      });
    }
    if (kept) await ensureKeptFolderKey(this.prisma, { vaultId: vault.id, epoch: vault.epoch }, kept);
    await this.resetLedger(vault.id, now);
    this.effects.emitState(userId, 'created', vault.epoch, kernelOrigin(input.origin));
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_CREATED', severity: 'LOW', status: 'SUCCESS', description: 'My Kernel created', context: null,
    });
    return this.openSession(vault.id, userId, vault.epoch, []);
  }

  // ── Ouverture ──────────────────────────────────────────────────────────────

  async startUnlock(
    userId: string,
    target: KernelTarget,
    startLoginRequest: string,
    context: KernelAttemptContext | null,
    sessionToken: string | null
  ): Promise<{ loginId: string; loginResponse: string; expiresAt: string }> {
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!hasOpaqueShape('startLoginRequest', startLoginRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'startLoginRequest' });
    const vault = await this.activeVault(userId);
    let record: string | null = vault.opaqueRecord;
    if (target !== 'VAULT') {
      // Une catégorie à code propre ne s'ouvre que dans un coffre déjà ouvert : sa clé exige MK.
      await this.requireSession(userId, sessionToken);
      const key = await this.prisma.kernelCategoryKey.findFirst({ where: { vaultId: vault.id, category: target } });
      if (!key || key.mode !== 'OWN_CODE' || !key.opaqueRecord) throw new KernelServiceError('CATEGORY_NOT_OWN_CODE');
      record = key.opaqueRecord;
    }
    if (!record) throw new KernelServiceError('NO_VAULT');

    await this.settleExpiredAttempt(vault.id, userId, context);
    const live = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!live || live.state !== 'ACTIVE') throw new KernelServiceError('VAULT_DESTROYED');

    const now = this.now();
    const loginId = newToken();
    const expiresAt = new Date(now.getTime() + KERNEL_PENDING_ATTEMPT_MS);
    // LA réservation, en UNE écriture conditionnelle : ni pause, ni essai vivant.
    const count = await this.conditionalWrite((tx) => tx.kernelAttemptLedger.updateMany({
      where: {
        vaultId: vault.id,
        AND: [
          { OR: [...unset('lockedUntil').OR, { lockedUntil: { lte: now } }] },
          { OR: [...unset('pendingLoginId').OR, ...unset('pendingExpiresAt').OR, { pendingExpiresAt: { lte: now } }] },
        ],
      },
      data: { pendingLoginId: loginId, pendingExpiresAt: expiresAt, pendingTarget: target, pendingServerState: null },
    }));
    if (count !== 1) {
      const ledger = await this.ledgerFor(vault.id);
      if (ledger.lockedUntil && ledger.lockedUntil > now) {
        throw new KernelServiceError('LOCKED', { lockedUntil: ledger.lockedUntil.toISOString(), consecutiveFailures: ledger.consecutiveFailures });
      }
      throw new KernelServiceError('ATTEMPT_IN_PROGRESS', { retryAt: ledger.pendingExpiresAt?.toISOString() ?? null });
    }

    let started: { loginResponse: string; serverLoginState: string };
    try {
      started = await this.opaque.startLogin(kernelCredentialId(vault.id, vault.epoch, target), record, startLoginRequest);
    } catch {
      // Une requête mal formée est un essai raté : sinon on sonderait gratuitement.
      await this.recordFailure(vault.id, userId, loginId, context);
      throw new KernelServiceError('INVALID_INPUT', { reason: 'opaque' });
    }
    await this.prisma.kernelAttemptLedger.updateMany({
      where: { vaultId: vault.id, pendingLoginId: loginId },
      data: { pendingServerState: started.serverLoginState },
    });
    return { loginId, loginResponse: started.loginResponse, expiresAt: expiresAt.toISOString() };
  }

  async finishUnlock(
    userId: string,
    loginId: string,
    finishLoginRequest: string,
    context: KernelAttemptContext | null,
    sessionToken: string | null
  ): Promise<{ ok: true; grant: KernelUnlockSuccess } | { ok: false; failure: KernelUnlockFailure }> {
    if (!loginId) throw new KernelServiceError('INVALID_INPUT', { reason: 'loginId' });
    if (!hasOpaqueShape('finishLoginRequest', finishLoginRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'finishLoginRequest' });
    const vault = await this.activeVault(userId);
    const ledger = await this.ledgerFor(vault.id);
    const now = this.now();
    if (ledger.pendingLoginId !== loginId || !ledger.pendingServerState) throw new KernelServiceError('NO_ATTEMPT');
    if (!ledger.pendingExpiresAt || ledger.pendingExpiresAt <= now) {
      await this.settleExpiredAttempt(vault.id, userId, context);
      throw new KernelServiceError('NO_ATTEMPT', { reason: 'expired' });
    }
    const target = (ledger.pendingTarget ?? 'VAULT') as KernelTarget;
    const proven = await this.opaque.finishLogin(ledger.pendingServerState, finishLoginRequest);
    if (!proven) return { ok: false, failure: await this.recordFailure(vault.id, userId, loginId, context) };

    // Succès : le compteur repart de zéro — une écriture conditionnelle sur CET essai.
    const { count } = await this.prisma.kernelAttemptLedger.updateMany({
      where: { vaultId: vault.id, pendingLoginId: loginId },
      data: { consecutiveFailures: 0, lockedUntil: null, pendingLoginId: null, pendingExpiresAt: null, pendingServerState: null, pendingTarget: null },
    });
    if (count !== 1) throw new KernelServiceError('NO_ATTEMPT');
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_UNLOCKED', severity: 'LOW', status: 'SUCCESS', description: `My Kernel opened (${target})`, metadata: { target }, context,
    });

    const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: vault.id } });
    if (target === 'VAULT') {
      const grant = await this.openSession(vault.id, userId, vault.epoch, []);
      return {
        ok: true,
        grant: {
          ...grant,
          target,
          wrappedMasterKey: vault.wrappedMasterKey,
          categories: keys.flatMap((k) => (isKernelCategory(k.category) ? [{
            category: k.category,
            mode: k.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED',
            // La clé d'une catégorie à code propre ne sort qu'à l'ouverture de CETTE catégorie.
            wrappedKey: k.mode === 'OWN_CODE' ? null : k.wrappedKey,
          }] : [])),
          folders: keptFolderKeys(keys, vault.epoch),
        },
      };
    }
    const session = await this.requireSession(userId, sessionToken);
    const opened = Array.from(new Set([...(session.openedCategories ?? []), target]));
    await this.prisma.kernelSession.update({ where: { id: session.id }, data: { openedCategories: opened } });
    const key = keys.find((k: { category: string }) => k.category === target);
    return {
      ok: true,
      grant: {
        sessionToken: sessionToken!,
        expiresAt: session.expiresAt.toISOString(),
        epoch: vault.epoch,
        target,
        wrappedMasterKey: null,
        categories: key ? [{ category: target, mode: 'OWN_CODE', wrappedKey: key.wrappedKey }] : [],
        folders: [],
      },
    };
  }

  /**
   * Le client a vu localement que le code est faux (`finishClientLogin` sans
   * résultat) : l'échec est compté tout de suite, pour un retour immédiat.
   */
  async abortUnlock(userId: string, loginId: string, context: KernelAttemptContext | null): Promise<KernelUnlockFailure> {
    const vault = await this.activeVault(userId);
    const ledger = await this.ledgerFor(vault.id);
    if (ledger.pendingLoginId !== loginId) throw new KernelServiceError('NO_ATTEMPT');
    return this.recordFailure(vault.id, userId, loginId, context);
  }

  /** Un essai réservé et resté sans suite au-delà de son délai compte comme un échec. */
  async settleExpiredAttempt(vaultId: string, userId: string, context: KernelAttemptContext | null): Promise<void> {
    const ledger = await this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    if (!ledger?.pendingLoginId || !ledger.pendingExpiresAt || ledger.pendingExpiresAt > this.now()) return;
    await this.recordFailure(vaultId, userId, ledger.pendingLoginId, context);
  }

  /**
   * Compte UN échec pour l'essai `loginId` et applique l'échelle. L'écriture est
   * conditionnée par `pendingLoginId` : un même essai ne se compte qu'une fois,
   * même si l'abandon, l'expiration et le refus arrivent ensemble.
   */
  private async recordFailure(
    vaultId: string,
    userId: string,
    loginId: string,
    context: KernelAttemptContext | null
  ): Promise<KernelUnlockFailure> {
    const now = this.now();
    const epoch = await this.currentEpoch(userId);
    const { count } = await this.prisma.kernelAttemptLedger.updateMany({
      where: { vaultId, pendingLoginId: loginId },
      data: {
        consecutiveFailures: { increment: 1 },
        lastFailureAt: now,
        pendingLoginId: null,
        pendingExpiresAt: null,
        pendingServerState: null,
        pendingTarget: null,
      },
    });
    const ledger = await this.ledgerFor(vaultId);
    if (count !== 1) return this.failureView(ledger, false);

    const failures: number = ledger.consecutiveFailures;
    const outcome = kernelAttemptPolicy(failures, this.destroyAt);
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
      await this.destroy(userId, 'FAILURES', context, { epoch, consecutiveFailures: failures });
      return { consecutiveFailures: failures, lockedUntil: null, destroyed: true, attemptsBeforeNextConsequence: 0, nextFailureDestroys: false };
    }

    let lockedUntil: Date | null = null;
    if (outcome.lockForMs > 0) {
      lockedUntil = new Date(now.getTime() + outcome.lockForMs);
      await this.prisma.kernelAttemptLedger.updateMany({ where: { vaultId }, data: { lockedUntil } });
      await this.prisma.kernelSession.deleteMany({ where: { vaultId } });
      const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
      this.effects.emitState(userId, 'locked', vault?.epoch ?? 0);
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
      });
    }
    return this.failureView({ ...ledger, lockedUntil: lockedUntil ?? ledger.lockedUntil }, false);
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

  private async openSession(vaultId: string, userId: string, epoch: number, openedCategories: string[]): Promise<KernelSessionGrant> {
    const token = newToken();
    const expiresAt = new Date(this.now().getTime() + KERNEL_SESSION_TTL_MS);
    await this.prisma.kernelSession.create({
      data: { tokenHash: hashKernelToken(token), vaultId, userId, epoch, openedCategories, expiresAt },
    });
    return { sessionToken: token, expiresAt: expiresAt.toISOString(), epoch };
  }

  /** Vérifie et PROLONGE (15 min glissantes) la session d'ouverture. */
  async requireSession(userId: string, sessionToken: string | null) {
    if (!sessionToken) throw new KernelServiceError('SESSION_REQUIRED');
    const session = await this.prisma.kernelSession.findUnique({ where: { tokenHash: hashKernelToken(sessionToken) } });
    const now = this.now();
    if (!session || session.userId !== userId || session.expiresAt <= now) throw new KernelServiceError('SESSION_REQUIRED');
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault || vault.state !== 'ACTIVE' || vault.epoch !== session.epoch || vault.id !== session.vaultId) {
      throw new KernelServiceError('SESSION_REQUIRED');
    }
    const expiresAt = new Date(now.getTime() + KERNEL_SESSION_TTL_MS);
    await this.prisma.kernelSession.update({ where: { id: session.id }, data: { expiresAt } });
    return { ...session, expiresAt, vault } as {
      id: string; vaultId: string; epoch: number; openedCategories: string[]; expiresAt: Date; vault: { id: string; epoch: number; userId: string };
    };
  }

  async lock(userId: string, sessionToken: string | null): Promise<void> {
    if (!sessionToken) return;
    await this.prisma.kernelSession.deleteMany({ where: { tokenHash: hashKernelToken(sessionToken), userId } });
  }

  /** Une catégorie à code propre exige que la session l'ait ouverte. */
  async requireCategoryAccess(userId: string, sessionToken: string | null, category: KernelFolder) {
    const session = await this.requireSession(userId, sessionToken);
    const key = await this.prisma.kernelCategoryKey.findFirst({ where: { vaultId: session.vaultId, category } });
    if (key?.mode === 'OWN_CODE' && !session.openedCategories.includes(category)) {
      throw new KernelServiceError('SESSION_REQUIRED', { category });
    }
    return session;
  }

  // ── Changement de code ─────────────────────────────────────────────────────

  async startCodeChange(userId: string, sessionToken: string | null, target: KernelTarget, registrationRequest: string): Promise<{ registrationResponse: string }> {
    if (!isKernelTarget(target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!hasOpaqueShape('registrationRequest', registrationRequest)) throw new KernelServiceError('INVALID_INPUT', { reason: 'registrationRequest' });
    const session = await this.requireSession(userId, sessionToken);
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

  /**
   * Fin du changement :
   * - `VAULT` : nouvel enregistrement + MK ré-enveloppée (aucun fichier rechiffré) ;
   * - catégorie, `OWN_CODE` : enregistrement de la catégorie + CK ré-enveloppée sous HKDF(MK ‖ export_key) ;
   * - catégorie, `INHERITED` : retrait du code propre, CK ré-enveloppée sous MK.
   */
  async finishCodeChange(
    userId: string,
    sessionToken: string | null,
    input: { target: KernelTarget; mode?: 'INHERITED' | 'OWN_CODE'; registrationRecord?: string | null; wrappedKey: string; origin?: string }
  ): Promise<void> {
    if (!isKernelTarget(input.target)) throw new KernelServiceError('INVALID_INPUT', { reason: 'target' });
    if (!isSealedKey(input.wrappedKey)) throw new KernelServiceError('INVALID_INPUT', { reason: 'wrappedKey' });
    const session = await this.requireSession(userId, sessionToken);
    const now = this.now();
    if (input.target === 'VAULT') {
      await this.requireReadableRecord(input.registrationRecord);
      // Bornée à l'époque de la session : jamais sur un coffre en cours d'effacement, ni sur celui qui l'a remplacé.
      const changed = await this.conditionalWrite((tx) => tx.kernelVault.updateMany({
        where: { id: session.vaultId, state: 'ACTIVE', epoch: session.epoch },
        data: { opaqueRecord: input.registrationRecord, wrappedMasterKey: input.wrappedKey, codeChangedAt: now },
      }));
      if (changed !== 1) throw new KernelServiceError('SESSION_REQUIRED');
      // Les autres appareils reverrouillent.
      await this.prisma.kernelSession.deleteMany({ where: { vaultId: session.vaultId, NOT: { id: session.id } } });
      this.effects.emitState(userId, 'code-changed', session.epoch, kernelOrigin(input.origin));
      await this.effects.recordSecurityEvent({ userId, eventType: 'KERNEL_CODE_CHANGED', severity: 'MEDIUM', status: 'SUCCESS', description: 'My Kernel code changed', context: null });
      return;
    }
    const mode = input.mode === 'OWN_CODE' ? 'OWN_CODE' : 'INHERITED';
    if (mode === 'OWN_CODE') await this.requireReadableRecord(input.registrationRecord);
    const key = await this.prisma.kernelCategoryKey.findFirst({ where: { vaultId: session.vaultId, category: input.target } });
    if (!key) throw new KernelServiceError('NO_VAULT');
    // Retirer ou changer un code propre exige d'avoir ouvert cette catégorie.
    if (key.mode === 'OWN_CODE' && !session.openedCategories.includes(input.target)) {
      throw new KernelServiceError('SESSION_REQUIRED', { category: input.target });
    }
    await this.prisma.kernelCategoryKey.update({
      where: { id: key.id },
      data: { mode, wrappedKey: input.wrappedKey, opaqueRecord: mode === 'OWN_CODE' ? input.registrationRecord : null },
    });
    this.effects.emitState(userId, 'category-code-changed', session.epoch, kernelOrigin(input.origin));
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_CATEGORY_CODE_CHANGED', severity: 'MEDIUM', status: 'SUCCESS',
      description: `My Kernel category ${input.target} → ${mode}`, metadata: { category: input.target, mode }, context: null,
    });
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
    { epoch, consecutiveFailures = 0 }: { readonly epoch?: number | null; readonly consecutiveFailures?: number } = {}
  ): Promise<void> {
    const now = this.now();
    const erasure = await this.beginErasure(userId, reason, epoch, now);
    if (!erasure) return;
    this.effects.emitState(userId, 'destroyed', erasure.epoch);
    await this.erase(erasure);
    await this.effects.recordSecurityEvent({
      userId, eventType: 'KERNEL_DESTROYED', severity: 'CRITICAL', status: 'SUCCESS',
      description: `My Kernel destroyed (${reason})`, metadata: { reason, consecutiveFailures }, context,
    });
    await this.effects.sendAlert({
      userId, vaultId: erasure.vaultId, email: 'destroyed', consecutiveFailures, lockedUntil: null, destroyAt: this.destroyAt, context, destroyToken: null, at: now,
    });
  }

  /**
   * L'effacement cryptographique, conditionné à l'époque. Un conflit d'écriture
   * n'est pas un effacement : on relit et on recommence, sinon la demande
   * répondrait « effacé » sur un coffre intact. `null` : il n'y a plus rien à
   * effacer de cette époque.
   */
  private async beginErasure(userId: string, reason: string, asked: number | null | undefined, erasedAt: Date): Promise<KernelErasure | null> {
    if (asked === null) return null;
    let epoch = asked;
    for (let tries = 0; tries < 6; tries++) {
      if (tries > 0) await new Promise((resolve) => setTimeout(resolve, 25 * tries));
      const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
      epoch ??= vault?.epoch;
      if (!vault || vault.epoch !== epoch || vault.state === 'DESTROYED') return null;
      const count = await this.conditionalWrite((tx) => tx.kernelVault.updateMany({
        where: { id: vault.id, epoch: vault.epoch, state: { in: ['ACTIVE', 'DESTROYING'] } },
        data: { state: 'DESTROYING', opaqueRecord: null, wrappedMasterKey: null, destroyedAt: erasedAt, destroyedReason: reason },
      }));
      if (count === 1) return { vaultId: vault.id, epoch: vault.epoch, erasedAt };
    }
    throw new Error('Kernel erasure could not start: write conflicts');
  }

  /** Tout ce qui reste de l'époque effacée ; rejouable, donc aussi la reprise d'un coffre resté en DESTROYING. */
  private async erase(erasure: KernelErasure): Promise<void> {
    await eraseKernelAccess(this.prisma, erasure);
    await this.resetLedger(erasure.vaultId, erasure.erasedAt);
    await eraseKernelItems(this.prisma, erasure, (item) => this.effects.removeBlobs(kernelPartKeys(item)));
    await this.conditionalWrite((tx) => tx.kernelVault.updateMany({
      where: { id: erasure.vaultId, epoch: erasure.epoch, state: 'DESTROYING' },
      data: { state: 'DESTROYED' },
    }));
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
   * ET un jeton vivant de ce coffre, émis à SON époque.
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
    const count = await this.conditionalWrite((tx) => tx.kernelDestroyToken.updateMany({ where: { id: row.id, AND: [unset('usedAt')] }, data: { usedAt: now } }));
    if (count !== 1) throw new KernelServiceError('INVALID_INPUT', { reason: 'token' });
    await this.destroy(userId, 'EMAIL_LINK', context, { epoch });
  }

  // ── Éléments ───────────────────────────────────────────────────────────────

  /** Pose la clé d'un dossier sur un coffre qui ne l'a pas encore ; rend toujours la clé en place. */
  async createFolder(userId: string, sessionToken: string | null, input: { folder: string; wrappedKey: string }): Promise<KernelFolderKey> {
    const key = readKeptFolderKey([input]);
    if (!key) throw new KernelServiceError('INVALID_INPUT', { reason: 'folder' });
    const session = await this.requireSession(userId, sessionToken);
    return ensureKeptFolderKey(this.prisma, session, key);
  }

  async createItem(
    userId: string,
    sessionToken: string | null,
    input: { clientItemId: string; category: string; encryptedManifest: string; wrappedDek: string; cipherSize: number; partCount: number }
  ) {
    const { category } = input;
    if (!isKernelFolder(category)) throw new KernelServiceError('INVALID_INPUT', { reason: 'category' });
    if (!isClientItemId(input.clientItemId)) throw new KernelServiceError('INVALID_INPUT', { reason: 'clientItemId' });
    if (!isSealedKey(input.wrappedDek)) throw new KernelServiceError('INVALID_INPUT', { reason: 'wrappedDek' });
    if (!Number.isInteger(input.partCount) || input.partCount < 1 || input.partCount > KERNEL_MAX_PARTS) throw new KernelServiceError('INVALID_INPUT', { reason: 'partCount' });
    if (!partsMatchCipherSize(input.partCount, input.cipherSize)) {
      throw new KernelServiceError('INVALID_INPUT', { reason: 'cipherSize' });
    }
    const manifestBytes = sealedManifestBytes(input.encryptedManifest);
    if (manifestBytes === null) throw new KernelServiceError('INVALID_INPUT', { reason: 'manifest' });
    const session = await this.requireCategoryAccess(userId, sessionToken, category);
    if (category === KERNEL_KEPT_FOLDER) {
      const keys = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId: session.vaultId, category } });
      if (keptFolderKeys(keys, session.epoch).length === 0) throw new KernelServiceError('INVALID_INPUT', { reason: 'folder-not-ready' });
    }
    const place = { vaultId: session.vaultId, clientItemId: input.clientItemId };
    const item = (await this.prisma.kernelItem.findFirst({ where: place })) ?? (await this.insertItem({
      ...place,
      category,
      storageKey: '',
      cipherSize: kernelSizeBucket(input.cipherSize),
      partCount: input.partCount,
      encryptedManifest: input.encryptedManifest,
      manifestBytes,
      wrappedDek: input.wrappedDek,
      state: 'PENDING',
      epoch: session.epoch,
    }));
    // La réponse livre la clé de l'élément : elle ne sort que par le dossier où il est rangé.
    if (item.category !== category) throw new KernelServiceError('INVALID_INPUT', { reason: 'clientItemId' });
    if (item.storageKey) return item;
    return this.prisma.kernelItem.update({ where: { id: item.id }, data: { storageKey: `kernel/${session.vaultId}/${item.id}` } });
  }

  /** Deux envois simultanés du même élément : l'unicité tranche, le perdant reçoit la ligne du gagnant. */
  private async insertItem(data: Prisma.KernelItemUncheckedCreateInput) {
    try {
      return await this.prisma.kernelItem.create({ data });
    } catch (error) {
      const winner = await this.prisma.kernelItem.findFirst({ where: { vaultId: data.vaultId, clientItemId: data.clientItemId } });
      if (winner) return winner;
      throw error;
    }
  }

  async itemForWrite(userId: string, sessionToken: string | null, itemId: string) {
    const item = await this.itemOf(userId, sessionToken, itemId);
    if (item.state !== 'PENDING') throw new KernelServiceError('INVALID_INPUT', { reason: 'committed' });
    return item;
  }

  async commitItem(userId: string, sessionToken: string | null, itemId: string, partsPresent: (item: { storageKey: string; partCount: number }) => Promise<boolean>) {
    const item = await this.itemOf(userId, sessionToken, itemId);
    if (item.state === 'COMMITTED') return item;
    if (!(await partsPresent(item))) throw new KernelServiceError('INVALID_INPUT', { reason: 'missing-parts' });
    return this.prisma.kernelItem.update({ where: { id: item.id }, data: { state: 'COMMITTED', committedAt: this.now() } });
  }

  async listItems(userId: string, sessionToken: string | null, category: KernelFolder, cursor: string | null, limit: number) {
    const { vaultId, epoch } = await this.requireCategoryAccess(userId, sessionToken, category);
    return kernelItemPage(this.prisma, { vaultId, epoch, category }, cursor, limit);
  }

  /** Une ligne validée, dans la forme de la liste ; un dépôt en cours répond comme un élément absent. */
  async committedItem(userId: string, sessionToken: string | null, itemId: string) {
    const { id } = await this.itemOf(userId, sessionToken, itemId);
    const item = await this.prisma.kernelItem.findFirst({ where: { id, state: 'COMMITTED' }, select: KERNEL_ITEM_SELECT });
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
    await this.effects.removeBlobs(kernelPartKeys(item));
    await this.prisma.kernelItem.delete({ where: { id: item.id } });
  }

  /** Balayage des dépôts restés PENDING au-delà de 24 h et des coffres restés en DESTROYING. */
  async sweep(): Promise<{ pendingItems: number; destroying: number }> {
    const cutoff = new Date(this.now().getTime() - KERNEL_PENDING_ITEM_TTL_MS);
    const stale = await this.prisma.kernelItem.findMany({ where: { state: 'PENDING', createdAt: { lt: cutoff } }, take: 500 });
    for (const item of stale) {
      await this.effects.removeBlobs(kernelPartKeys(item));
      await this.prisma.kernelItem.delete({ where: { id: item.id } });
    }
    const destroying = await this.prisma.kernelVault.findMany({ where: { state: 'DESTROYING' }, take: 50 });
    for (const vault of destroying) await this.erase({ vaultId: vault.id, epoch: vault.epoch, erasedAt: vault.destroyedAt ?? this.now() });
    await this.prisma.kernelSession.deleteMany({ where: { expiresAt: { lt: this.now() } } });
    return { pendingItems: stale.length, destroying: destroying.length };
  }

  // ── Interne ────────────────────────────────────────────────────────────────

  private async activeVault(userId: string) {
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
    } catch {
      return this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    }
  }

  /**
   * Remet le compteur à zéro, borné à ce qui existait à `asOf` : un effacement
   * en retard ne rend pas ses essais à qui devine le code du coffre suivant.
   */
  private async resetLedger(vaultId: string, asOf: Date): Promise<void> {
    await this.ledgerFor(vaultId);
    await this.prisma.kernelAttemptLedger.updateMany({
      where: {
        vaultId,
        AND: [
          { OR: [...unset('lastFailureAt').OR, { lastFailureAt: { lte: asOf } }] },
          { OR: [...unset('pendingExpiresAt').OR, { pendingExpiresAt: { lte: new Date(asOf.getTime() + KERNEL_PENDING_ATTEMPT_MS) } }] },
        ],
      },
      data: { consecutiveFailures: 0, lockedUntil: null, pendingLoginId: null, pendingExpiresAt: null, pendingServerState: null, pendingTarget: null },
    });
  }
}
