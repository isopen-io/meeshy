/**
 * Ajouter au Kernel SANS code (#25158, conception § 6.4, routes A à I).
 *
 * Le serveur ne voit qu'une clé d'élément scellée pour la paire du dossier :
 * lire demande toujours le code. Un dépôt n'est autorisé que par le compte ET
 * le jeton de SON élément ; l'état du coffre se relit à chaque appel. Toute
 * écriture est conditionnée à ce qui a été LU, puis relue : on répond ce que la
 * base porte.
 */
import { createHash } from 'node:crypto';
import {
  KERNEL_DEPOSIT_LIMITS,
  type KernelDepositConvertBody,
  type KernelDepositConvertReply,
  type KernelDepositCreateBody,
  type KernelDepositCreateReply,
  type KernelDepositDiscardReply,
  type KernelDepositKeyBody,
  type KernelDepositKeyReply,
  type KernelDepositPair,
  type KernelDepositSettingBody,
  type KernelDepositSettingReply,
  type KernelItemState,
  type KernelUnconvertedDeposit,
} from '@meeshy/shared/types/kernel-deposit';
import { KERNEL_FOLDERS, type KernelFolder } from '@meeshy/shared/types/kernel-kept';
import type { KernelItem, KernelVault, Prisma } from '@meeshy/shared/prisma/client';
import type { KernelDepositBudget } from '../../utils/kernel-deposit-budget';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import type { MediaObjectStore } from '../storage/objects/MediaObjectStore';
import { kernelOrigin, type KernelAttemptContext, type KernelSideEffects, type KernelVaultService } from './KernelVaultService';
import {
  UNCONVERTED,
  UNSEEN,
  depositKeyRow,
  depositPairOf,
  depositSetting,
  isPendingDeposit,
  kernelStorageKey,
  placeItem,
  untilSettled,
  type VaultEpoch,
} from './kernel-deposit-store';
import { KernelServiceError, kernelRetryLater } from './kernel-errors';
import { kernelPartKeys } from './kernel-erase';
import { partsMatchCipherSize } from './kernel-kept-store';
import { depositQuota, kernelSizeBucket } from './kernel-quota';
import { admitItem, awaitingHash, isAbandonedWait, isAwaitingRoom, requireRoom, withdrawItem, type KernelRoom, type Replaced } from './kernel-room';
import { erasePendingItem } from './kernel-sweep';
import { hashKernelToken, isKernelToken, newKernelToken } from './kernel-tokens';
import { kernelLine, kernelTurns } from './kernel-turns';
import { settledWrite, unset, type KernelPrisma } from './kernel-writes';

const logger = enhancedLogger.child({ module: 'KernelDeposits' });

/** 0x05 : le type X25519 d'une clé publique sérialisée par libsignal. */
const X25519 = 0x05;

type Options = {
  readonly prisma: KernelPrisma;
  readonly vaults: KernelVaultService;
  readonly effects: Pick<KernelSideEffects, 'emitState' | 'recordSecurityEvent' | 'removeBlobs'>;
  readonly store: MediaObjectStore;
  readonly budget: KernelDepositBudget;
  readonly enabled: () => boolean;
  readonly now?: () => Date;
};

/** Une demande de dépôt, et ce qu'elle garde d'une relecture à l'autre. */
type Asking = {
  readonly userId: string;
  readonly vault: VaultEpoch;
  readonly body: KernelDepositCreateBody;
  /** Un jeton par demande, quel que soit le nombre de relectures. */
  readonly spendToken: () => Promise<void>;
  /** Les empreintes qu'elle a trouvées en commençant, ou écrites. Toute autre est celle d'une demande plus récente. */
  readonly known: Set<string | null>;
};

/** Une ligne écrite, qui attend sa place : ce qu'elle porte, les plafonds à tenir, et comment la défaire. */
type Placed = {
  readonly item: KernelItem;
  readonly token: string;
  readonly rooms: () => readonly KernelRoom[];
  readonly withdraw: () => Promise<unknown>;
  readonly replaced?: Replaced;
};

const invalid = (reason: string) => new KernelServiceError('INVALID_INPUT', { reason });
const tokenInvalid = () => new KernelServiceError('DEPOSIT_TOKEN_INVALID');
const overBudget = (retryAfter: number) => new KernelServiceError('DEPOSIT_BUDGET_EXCEEDED', { retryAfter });
const scopeOf = (vault: KernelVault): VaultEpoch => ({ vaultId: vault.id, epoch: vault.epoch });
const requireNoCode = (vault: KernelVault): void => {
  if (vault.depositRequiresCodeAt) throw new KernelServiceError('DEPOSIT_CODE_REQUIRED');
};

export class KernelDepositService {
  private readonly prisma: KernelPrisma;
  private readonly now: () => Date;
  private readonly line = kernelLine();
  private readonly turns = kernelTurns();

  constructor(private readonly options: Options) {
    this.prisma = options.prisma;
    this.now = options.now ?? (() => new Date());
  }

  private readonly removeFiles = (keys: readonly string[]) => this.options.effects.removeBlobs(keys);

  /** L'interrupteur ferme A, C, D et E ; ce qui est déposé reste lisible, convertible et retirable. */
  requireEnabled(): void {
    if (!this.options.enabled()) throw new KernelServiceError('UNAVAILABLE');
  }

  // ── A. La paire d'un dossier ───────────────────────────────────────────────

  /** La première écriture gagne, il n'y en a pas de seconde dans l'époque ; on rend toujours la paire en place. */
  async provisionKey(userId: string, session: string | null, body: KernelDepositKeyBody): Promise<KernelDepositKeyReply> {
    const publicKey = Buffer.from(body.publicKey, 'base64url');
    if (publicKey[0] !== X25519) throw invalid('publicKey');
    const { vaultId, epoch } = await this.options.vaults.requireCategoryAccess(userId, session, body.folder);
    requireNoCode(await this.options.vaults.activeVault(userId));
    const wait = await this.options.budget.spendKeyWrite(userId);
    if (wait) throw overBudget(wait);
    const vault = { vaultId, epoch };
    const row = await depositKeyRow(this.prisma, vault, body.folder);
    if (!row) throw new KernelServiceError('DEPOSIT_NOT_READY');
    if (!depositPairOf(row)) {
      await settledWrite(this.prisma, (tx) => tx.kernelCategoryKey.updateMany({
        where: { id: row.id, vaultId, category: body.folder, epoch, AND: [unset('depositPublicKey')] },
        data: { depositPublicKey: body.publicKey, depositSealedPrivateKey: body.sealedPrivateKey, depositKeyId: createHash('sha256').update(publicKey).digest('base64url') },
      }));
    }
    const pair = depositPairOf(await depositKeyRow(this.prisma, vault, body.folder));
    if (!pair) throw kernelRetryLater();
    return { ...pair, created: pair.publicKey === body.publicKey && pair.sealedPrivateKey === body.sealedPrivateKey };
  }

  // ── B. « Demander le code à chaque ajout » ─────────────────────────────────

  async changeSetting(userId: string, sessionToken: string | null, body: KernelDepositSettingBody, context: KernelAttemptContext | null): Promise<KernelDepositSettingReply> {
    const session = await this.options.vaults.requireSession(userId, sessionToken);
    const vault = await this.options.vaults.activeVault(userId);
    const version = vault.depositSettingVersion ?? null;
    const written = body.version > (version ?? 0) && 1 === await settledWrite(this.prisma, (tx) => tx.kernelVault.updateMany({
      where: { id: vault.id, state: 'ACTIVE', epoch: session.epoch, AND: [version === null ? unset('depositSettingVersion') : { depositSettingVersion: version }] },
      data: {
        depositRequiresCodeAt: body.requiresCode ? (vault.depositRequiresCodeAt ?? this.now()) : null,
        depositSettingSeal: body.settingSeal,
        depositSettingVersion: body.version,
      },
    }));
    const current = await this.options.vaults.activeVault(userId);
    if (!written) throw new KernelServiceError('DEPOSIT_SETTING_CONFLICT', depositSetting(current));
    if (Boolean(vault.depositRequiresCodeAt) !== body.requiresCode) {
      this.options.effects.emitState(userId, 'deposit-setting-changed', session.epoch, kernelOrigin(body.origin));
      await this.options.effects.recordSecurityEvent({
        userId, eventType: 'KERNEL_DEPOSIT_SETTING_CHANGED', severity: 'MEDIUM', status: 'SUCCESS',
        description: `My Kernel: code ${body.requiresCode ? '' : 'not '}required for every addition`, metadata: { requiresCode: body.requiresCode }, context,
      });
    }
    return depositSetting(current);
  }

  // ── C. Commencer un dépôt ──────────────────────────────────────────────────

  async create(userId: string, body: KernelDepositCreateBody): Promise<KernelDepositCreateReply> {
    return this.line(userId, async () => {
      const asking = await this.openTo(userId, body);
      return this.turns(asking.vault.vaultId, () => untilSettled(() => this.placeDeposit(asking)));
    });
  }

  /** Ce que le coffre et le corps permettent, avant de demander une place. */
  private async openTo(userId: string, body: KernelDepositCreateBody): Promise<Asking> {
    const vault = await this.options.vaults.activeVault(userId);
    requireNoCode(vault);
    await this.requireNotPaused(vault.id);
    if (body.epoch !== vault.epoch) throw new KernelServiceError('DEPOSIT_KEY_MISMATCH');
    const pair = await this.pairOf(scopeOf(vault), body.folder);
    if (!pair) throw new KernelServiceError('DEPOSIT_NOT_READY');
    if (pair.keyId !== body.keyId) throw new KernelServiceError('DEPOSIT_KEY_MISMATCH');
    if (!partsMatchCipherSize(body.partCount, body.cipherSize)) throw invalid('cipherSize');
    let paid = false;
    const spendToken = async () => {
      if (paid) return;
      paid = true;
      const wait = await this.options.budget.spendToken(userId);
      if (wait) throw overBudget(wait);
    };
    return { userId, vault: scopeOf(vault), body, spendToken, known: new Set() };
  }

  /** Une ligne de la table de la route C, sur ce que la base porte maintenant ; `null` : la ligne a changé, on relit. */
  private async placeDeposit(asking: Asking): Promise<KernelDepositCreateReply | null> {
    const { vault, body, known } = asking;
    const existing = await this.prisma.kernelItem.findFirst({ where: { vaultId: vault.vaultId, clientItemId: body.clientItemId } });
    const found = existing?.depositTokenHash ?? null;
    if (known.size === 0) known.add(found);
    if (existing && existing.category !== body.folder) throw invalid('clientItemId');
    if (existing && existing.state !== 'PENDING') return { id: existing.id, state: existing.state as KernelItemState, partCount: existing.partCount };
    if (existing && !isPendingDeposit(existing)) throw new KernelServiceError('DEPOSIT_IN_PROGRESS');
    const ours = existing?.epoch === vault.epoch;
    const sameSeal = ours && existing.depositSeal === body.depositSeal;
    if (ours && this.isLive(existing) && !isAbandonedWait(existing) && !(sameSeal && known.has(found))) throw new KernelServiceError('DEPOSIT_IN_PROGRESS');
    if (sameSeal) return this.renewToken(asking, existing);

    const cipherSize = kernelSizeBucket(body.cipherSize);
    await requireRoom(this.prisma, this.depositRooms(vault), cipherSize, existing?.id);
    await asking.spendToken();
    const token = newKernelToken();
    const item = await placeItem(this.prisma, {
      ...vault,
      clientItemId: body.clientItemId,
      category: body.folder,
      cipherSize,
      partCount: body.partCount,
      encryptedManifest: body.encryptedManifest,
      manifestBytes: body.encryptedManifest.length,
      wrappedDek: '',
      depositSeal: body.depositSeal,
      depositKeyId: body.keyId,
      depositPartSizes: Array.from({ length: body.partCount }, () => 0),
      depositTokenHash: hashKernelToken(token),
      depositExpiresAt: this.leaseEnd(),
    }, existing);
    return item && this.admit(asking, {
      item, token, rooms: () => this.depositRooms(vault), withdraw: () => withdrawItem(this.prisma, item, this.removeFiles),
      // Repris entre la lecture et l'admission, il a de nouveau un écrivain vivant.
      replaced: existing ? { item: existing, sameLease: true, removeFiles: this.removeFiles } : undefined,
    });
  }

  /** Le coffre tel qu'il est au moment d'accepter, la file passée : ouvert à un ajout sans code, sans pause, à cette époque. */
  private async requireStillOpen({ userId, vault }: Asking): Promise<void> {
    const current = await this.options.vaults.activeVault(userId);
    requireNoCode(current);
    await this.requireNotPaused(current.id);
    if (current.epoch !== vault.epoch) throw new KernelServiceError('DEPOSIT_KEY_MISMATCH');
  }

  /** Le jeton ne part qu'une fois la place confirmée, et le coffre relu. */
  private async admit(asking: Asking, { item, token, rooms, withdraw, replaced }: Placed): Promise<KernelDepositCreateReply | null> {
    asking.known.add(item.depositTokenHash);
    const openRooms = async () => {
      await this.requireStillOpen(asking);
      return rooms();
    };
    const admitted = await admitItem(this.prisma, item, { tokenHash: hashKernelToken(token), rooms: openRooms, withdraw, replaced });
    return admitted && this.started(admitted, token);
  }

  /**
   * Même sceau, donc même clé d'élément : les parts déjà reçues restent, l'ancien
   * jeton meurt. Expiré, il ne comptait plus parmi les dépôts en cours : il y
   * reprend une place, ou redevient tel qu'il était. Le quota ne l'arrête plus.
   */
  private async renewToken(asking: Asking, item: KernelItem): Promise<KernelDepositCreateReply | null> {
    const { vault } = asking;
    const waiting = isAwaitingRoom(item);
    const live = this.isLive(item);
    const settled = live && !waiting;
    const rooms = () => (waiting ? this.depositRooms(vault) : this.inboxRooms(vault));
    if (settled) await this.requireStillOpen(asking);
    else await requireRoom(this.prisma, rooms(), item.cipherSize, item.id);
    await asking.spendToken();
    const token = newKernelToken();
    const tokenHash = hashKernelToken(token);
    const renewed = { ...item, depositTokenHash: settled ? tokenHash : awaitingHash(tokenHash), depositExpiresAt: this.leaseEnd(), storageKey: kernelStorageKey(item.vaultId, item.id) };
    if (!(await this.swapLease(item, renewed, { live }))) return null;
    if (settled) return this.started(renewed, token);
    return this.admit(asking, { item: renewed, token, rooms, withdraw: () => this.swapLease(renewed, item) });
  }

  /** Change le jeton d'un dépôt en cours tel qu'il a été LU ; `live` : s'il vit encore. Faux : un autre appel, ou l'échéance, est passé avant. */
  private async swapLease(read: KernelItem, { depositTokenHash, depositExpiresAt, storageKey }: KernelItem, { live = false } = {}): Promise<boolean> {
    return await settledWrite(this.prisma, (tx) => tx.kernelItem.updateMany({
      where: { id: read.id, vaultId: read.vaultId, state: 'PENDING', depositTokenHash: read.depositTokenHash, ...(live ? this.liveNow() : {}) },
      data: { depositTokenHash, depositExpiresAt, storageKey },
    })) === 1;
  }

  /** Les dépôts dont le jeton vit encore. */
  private liveNow() {
    return { depositExpiresAt: { gt: this.now() } };
  }

  private leaseEnd(): Date {
    return new Date(this.now().getTime() + KERNEL_DEPOSIT_LIMITS.tokenTtlMs);
  }

  private isLive(item: Pick<KernelItem, 'depositExpiresAt'>): boolean {
    return Boolean(item.depositExpiresAt && item.depositExpiresAt > this.now());
  }

  private started(item: KernelItem, depositToken: string): KernelDepositCreateReply {
    return { id: item.id, state: item.state as KernelItemState, partCount: item.partCount, depositToken, depositExpiresAt: item.depositExpiresAt!.toISOString() };
  }

  /** La paire que le serveur tient pour ce dossier ; plusieurs lignes ou aucune : pas de dépôt. */
  private async pairOf(vault: VaultEpoch, folder: KernelFolder): Promise<KernelDepositPair | null> {
    return depositPairOf(await depositKeyRow(this.prisma, vault, folder));
  }

  private async requireNotPaused(vaultId: string): Promise<void> {
    const ledger = await this.prisma.kernelAttemptLedger.findUnique({ where: { vaultId } });
    const lockedUntil = ledger?.lockedUntil;
    if (lockedUntil && lockedUntil > this.now()) throw new KernelServiceError('LOCKED', { lockedUntil: lockedUntil.toISOString() });
  }

  /**
   * Les dépôts en cours, tant que leur jeton vit, puis la boîte : ce qu'aucune
   * ouverture n'a encore vu. Les dépôts en cours y comptent leur taille DÉCLARÉE,
   * même expirés, sinon des déclarations sans un octet empliraient le coffre.
   */
  private inboxRooms(vault: VaultEpoch): readonly KernelRoom[] {
    const { pendingPerVault, inboxItems, inboxBytes } = KERNEL_DEPOSIT_LIMITS;
    const pending = { ...vault, ...UNSEEN, state: 'PENDING', ...this.liveNow() };
    return [
      { where: pending, limit: { items: pendingPerVault, bytes: Infinity }, full: async () => overBudget(await this.nextExpiry(pending)) },
      { where: { ...vault, ...UNSEEN }, limit: { items: inboxItems, bytes: inboxBytes }, full: async () => new KernelServiceError('DEPOSIT_INBOX_FULL') },
    ];
  }

  private depositRooms(vault: VaultEpoch): readonly KernelRoom[] {
    return [...this.inboxRooms(vault), depositQuota(vault)];
  }

  /** Dans combien de secondes le premier de ces dépôts rend sa place. */
  private async nextExpiry(where: Prisma.KernelItemWhereInput): Promise<number> {
    const first = await this.prisma.kernelItem.findFirst({ where, orderBy: { depositExpiresAt: 'asc' }, select: { depositExpiresAt: true } });
    const left = (first?.depositExpiresAt?.getTime() ?? 0) - this.now().getTime();
    return Math.max(1, Math.ceil(left / 1000));
  }

  // ── D, E, F. Écrire, valider, abandonner ───────────────────────────────────

  /** L'élément de CE compte que CE jeton écrit ; tout le reste se tait de la même façon. */
  private async itemOfToken(vaultId: string, itemId: string, token: string | null): Promise<KernelItem> {
    if (!token || !/^[a-f0-9]{24}$/.test(itemId)) throw tokenInvalid();
    const item = await this.prisma.kernelItem.findFirst({ where: { id: itemId, vaultId } });
    if (!item || !isPendingDeposit(item) || !isKernelToken(token, item.depositTokenHash) || !this.isLive(item)) throw tokenInvalid();
    return item;
  }

  /** L'état se relit à CHAQUE appel : un jeton d'avant le réglage, ou d'avant une destruction, n'écrit plus rien. */
  private async writableItem(userId: string, itemId: string, token: string | null): Promise<KernelItem> {
    const vault = await this.options.vaults.activeVault(userId);
    requireNoCode(vault);
    const item = await this.itemOfToken(vault.id, itemId, token);
    if (item.epoch !== vault.epoch) throw new KernelServiceError('DEPOSIT_KEY_MISMATCH');
    return item;
  }

  async writePart(userId: string, itemId: string, token: string | null, part: number, body: unknown): Promise<void> {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.alloc(0);
    const item = await untilSettled(async () => {
      const read = await this.writableItem(userId, itemId, token);
      if (!Number.isInteger(part) || part < 0 || part >= read.partCount) throw invalid('part');
      if (bytes.length === 0) throw invalid('body');
      const depositPartSizes = read.depositPartSizes.map((size, n) => (n === part ? bytes.length : size));
      if (depositPartSizes.reduce((total, size) => total + size, 0) > read.cipherSize) throw invalid('part-size');
      const reserved = await settledWrite(this.prisma, (tx) => tx.kernelItem.updateMany({
        where: { id: read.id, vaultId: read.vaultId, state: 'PENDING', depositTokenHash: read.depositTokenHash, ...this.liveNow(), depositPartSizes: { equals: read.depositPartSizes } },
        data: { depositPartSizes, depositExpiresAt: this.leaseEnd() },
      }));
      return reserved === 1 ? read : null;
    });
    const key = `${item.storageKey}/${part}`;
    await this.options.store.write(key, { body: bytes, size: bytes.length, contentType: 'application/octet-stream' });
    // En retard sous un `_id` vivant, c'est la même part sous la même clé : elle reste, même validée. Un `_id` disparu ne revient jamais.
    if (await this.prisma.kernelItem.findFirst({ where: { id: item.id, vaultId: item.vaultId }, select: { id: true } })) return;
    // Resté là, ce fichier se lit au journal ; l'appareil, lui, reçoit toujours son refus.
    await this.removeFiles([key]).catch((error: unknown) => logger.error('kernel part of a refused deposit not removed', loggablePrismaError(error), { key }));
    throw tokenInvalid();
  }

  async commit(userId: string, itemId: string, token: string | null, partsPresent: (item: KernelItem) => Promise<boolean>): Promise<{ id: string; state: string }> {
    const item = await this.writableItem(userId, itemId, token);
    if (!(await partsPresent(item))) throw invalid('missing-parts');
    const pair = await this.pairOf(item, item.category as KernelFolder);
    if (pair?.keyId !== item.depositKeyId) throw new KernelServiceError('DEPOSIT_KEY_MISMATCH');
    // Chercher jusqu'à 512 parts prend du temps : le droit d'écrire se relit au moment de garder.
    await this.writableItem(userId, itemId, token);
    await settledWrite(this.prisma, (tx) => tx.kernelItem.updateMany({
      where: { id: item.id, vaultId: item.vaultId, epoch: item.epoch, state: 'PENDING', depositTokenHash: item.depositTokenHash },
      data: { state: 'DEPOSITED', committedAt: this.now(), depositTokenHash: null, depositExpiresAt: null },
    }));
    const kept = await this.prisma.kernelItem.findFirst({ where: { id: item.id, vaultId: item.vaultId } });
    if (kept?.state !== 'DEPOSITED') throw tokenInvalid();
    return { id: kept.id, state: kept.state };
  }

  async abandon(userId: string, itemId: string, token: string | null): Promise<void> {
    const vault = await this.prisma.kernelVault.findUnique({ where: { userId } });
    if (!vault) throw tokenInvalid();
    const item = await this.itemOfToken(vault.id, itemId, token);
    if (!(await erasePendingItem(this.prisma, item, this.removeFiles))) throw tokenInvalid();
  }

  // ── G, H, I. Convertir, relever, retirer ───────────────────────────────────

  /** Les dépôts gardés parmi ces identifiants, après avoir vérifié l'accès à CHAQUE dossier. */
  private async depositsOf(userId: string, sessionToken: string | null, ids: readonly string[]): Promise<{ vault: VaultEpoch; rows: KernelItem[] }> {
    const { vaultId, epoch } = await this.options.vaults.requireSession(userId, sessionToken);
    const vault = { vaultId, epoch };
    const rows = await this.prisma.kernelItem.findMany({ where: { ...vault, id: { in: [...ids] }, state: 'DEPOSITED' } });
    for (const category of new Set(rows.map((row) => row.category as KernelFolder))) await this.options.vaults.requireCategoryAccess(userId, sessionToken, category);
    return { vault, rows };
  }

  async convert(userId: string, sessionToken: string | null, { items, unreadable }: KernelDepositConvertBody): Promise<KernelDepositConvertReply> {
    const { vault, rows } = await this.depositsOf(userId, sessionToken, [...items.map(({ id }) => id), ...unreadable]);
    const converted: string[] = [];
    for (const { id, wrappedDek } of items) {
      const row = rows.find((candidate) => candidate.id === id);
      if (!row?.depositKeyId) continue;
      const count = await settledWrite(this.prisma, (tx) => tx.kernelItem.updateMany({
        where: { ...vault, id, state: 'DEPOSITED', depositKeyId: row.depositKeyId },
        data: { wrappedDek, depositSeal: null, depositKeyId: null, depositUnreadableAt: null },
      }));
      if (count === 1) converted.push(id);
    }
    const missed = rows.map(({ id }) => id).filter((id) => unreadable.includes(id));
    if (missed.length > 0) {
      await settledWrite(this.prisma, (tx) => tx.kernelItem.updateMany({ where: { ...vault, id: { in: missed }, state: 'DEPOSITED', ...UNSEEN }, data: { depositUnreadableAt: this.now() } }));
    }
    const asked = items.map(({ id }) => id).filter((id) => !converted.includes(id));
    const already = await this.prisma.kernelItem.findMany({ where: { ...vault, id: { in: asked }, state: 'DEPOSITED', AND: [unset('depositKeyId')] }, select: { id: true } });
    return { converted, already: already.map(({ id }) => id) };
  }

  /** Une page vide dit « plus rien pour cette session ». */
  async unconverted(userId: string, sessionToken: string | null, { after, limit }: { readonly after: string | null; readonly limit: number }): Promise<KernelUnconvertedDeposit[]> {
    const { vaultId, epoch, openedCategories } = await this.options.vaults.requireSession(userId, sessionToken);
    const ownCode = await this.prisma.kernelCategoryKey.findMany({ where: { vaultId, epoch, mode: 'OWN_CODE' }, select: { category: true } });
    const closed = ownCode.map(({ category }) => category).filter((category) => !openedCategories.includes(category));
    const rows = await this.prisma.kernelItem.findMany({
      where: { vaultId, epoch, state: 'DEPOSITED', ...UNCONVERTED, category: { in: KERNEL_FOLDERS.filter((folder) => !closed.includes(folder)) }, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true, category: true, clientItemId: true, depositSeal: true, depositKeyId: true, depositUnreadableAt: true },
    });
    return rows.map(({ id, category, clientItemId, depositSeal, depositKeyId, depositUnreadableAt }) => ({
      id, folder: category as KernelFolder, clientItemId, depositSeal: depositSeal!, depositKeyId: depositKeyId!, unreadable: Boolean(depositUnreadableAt),
    }));
  }

  /** Ne retire que des dépôts non convertis ET marqués illisibles, la ligne avant ses parts. */
  async discard(userId: string, sessionToken: string | null, ids: readonly string[]): Promise<KernelDepositDiscardReply> {
    const { vault, rows } = await this.depositsOf(userId, sessionToken, ids);
    const discarded: string[] = [];
    for (const row of rows) {
      if (!row.depositKeyId || !row.depositUnreadableAt) continue;
      const count = await settledWrite(this.prisma, (tx) => tx.kernelItem.deleteMany({
        where: { ...vault, id: row.id, state: 'DEPOSITED', depositKeyId: row.depositKeyId, depositUnreadableAt: row.depositUnreadableAt },
      }));
      if (count !== 1) continue;
      await this.removeFiles(kernelPartKeys(row));
      discarded.push(row.id);
    }
    return { discarded };
  }
}
