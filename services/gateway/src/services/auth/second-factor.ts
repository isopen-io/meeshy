import crypto from 'crypto';
import speakeasy from 'speakeasy';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { CacheStore } from '../CacheStore';
import { openTotpSecret } from './totp-secret';

const logger = enhancedLogger.child({ module: 'SecondFactor' });

const CONCURRENT_RETRIES = 5;

/** La fenêtre acceptée va d'un pas avant à un pas après : un code vit donc 90 secondes. */
const TOTP_WINDOW = 1;
const TOTP_LIFETIME_SECONDS = 90;

type Accounts = { readonly user: Pick<PrismaClient['user'], 'findUnique' | 'updateMany'> };

export type SecondFactorStores = {
  readonly prisma: Accounts;
  readonly store: Pick<CacheStore, 'setnx' | 'del'>;
};

/** Un code pris : ce qu'il faut pour le rendre si le geste qu'il autorisait n'aboutit pas. */
export type TakenSecondFactor =
  | { readonly kind: 'totp'; readonly userId: string; readonly code: string }
  | { readonly kind: 'backup'; readonly userId: string; readonly codeHash: string; readonly left: readonly string[] };

const usedTotpKey = (userId: string, code: string): string => `auth:2fa:totp-used:${userId}:${code}`;

const cleaned = (code: string): string => code.replace(/-/g, '').toUpperCase();

/** SHA-256 d'un code de secours sans tiret, en majuscules : la seule forme rangée en base. */
export const hashBackupCode = (cleanCode: string): string => crypto.createHash('sha256').update(cleanCode).digest('hex');

export const isBackupCodeOf = (codes: readonly string[], code: string): boolean => codes.includes(hashBackupCode(cleaned(code)));

/**
 * Vérifie un second facteur ET le consomme : la seule porte qui confronte un
 * code. Il ne sert qu'une fois, tous gestes confondus (RFC 6238, § 5.2).
 *
 * `null` : code faux, ou déjà employé. Un geste autorisé qui n'aboutit pas rend
 * le code (`giveBackSecondFactor`).
 */
export async function takeSecondFactor(
  { prisma, store }: SecondFactorStores,
  request: {
    readonly userId: string;
    /** Tel que la base le range : scellé ou en clair. */
    readonly secret: string | null;
    readonly code: string;
    readonly acceptsBackupCode: boolean;
  },
): Promise<TakenSecondFactor | null> {
  const { userId, secret, acceptsBackupCode } = request;
  const code = cleaned(request.code);

  if (secret && /^\d{6}$/.test(code)) {
    const valid = speakeasy.totp.verify({ secret: openTotpSecret(userId, secret), encoding: 'base32', token: code, window: TOTP_WINDOW });
    const taken = valid && await store.setnx(usedTotpKey(userId, code), '1', TOTP_LIFETIME_SECONDS);
    return taken ? { kind: 'totp', userId, code } : null;
  }

  return acceptsBackupCode && /^[A-Z0-9]{8}$/.test(code) ? consumeBackupCode(prisma, userId, code) : null;
}

/** Rend un code pris : le geste qu'il autorisait n'a pas abouti. */
export const giveBackSecondFactor = ({ prisma, store }: SecondFactorStores, taken: TakenSecondFactor): Promise<void> =>
  taken.kind === 'totp' ? store.del(usedTotpKey(taken.userId, taken.code)) : restoreBackupCode(prisma, taken);

/** Fait le geste que le code autorise, et rend le code si le geste échoue. */
export async function withSecondFactor<T>(
  stores: SecondFactorStores,
  taken: TakenSecondFactor | null,
  gesture: () => Promise<T>,
): Promise<T> {
  try {
    return await gesture();
  } catch (error) {
    if (taken) {
      await giveBackSecondFactor(stores, taken).catch((failure: unknown) =>
        logger.error('Second facteur non rendu', failure as Error));
    }
    throw error;
  }
}

/**
 * Consomme un code de secours, UNE fois. `null` : inconnu, ou déjà pris par une
 * autre requête.
 *
 * L'écriture ne passe que si la liste est encore celle qu'on a lue. Réécrire une
 * liste lue plus tôt laissait un même code servir deux fois, et rendait un code
 * déjà consommé quand deux codes différents arrivaient ensemble.
 */
async function consumeBackupCode(prisma: Accounts, userId: string, cleanCode: string): Promise<TakenSecondFactor | null> {
  const codeHash = hashBackupCode(cleanCode);
  for (let attempt = 0; attempt < CONCURRENT_RETRIES; attempt += 1) {
    const account = await prisma.user.findUnique({ where: { id: userId }, select: { twoFactorBackupCodes: true } });
    const codes = account?.twoFactorBackupCodes ?? [];
    if (!codes.includes(codeHash)) return null;
    const left = codes.filter((code) => code !== codeHash);
    const { count } = await prisma.user.updateMany({
      where: { id: userId, twoFactorBackupCodes: { equals: codes } },
      data: { twoFactorBackupCodes: { set: left } },
    });
    if (count === 1) return { kind: 'backup', userId, codeHash, left };
  }
  return null;
}

/** Remet le code dans SA liste : régénérée ou retirée entre-temps, elle ne le reprend pas. */
async function restoreBackupCode(
  prisma: Accounts,
  { userId, codeHash, left }: Extract<TakenSecondFactor, { kind: 'backup' }>,
): Promise<void> {
  for (let attempt = 0; attempt < CONCURRENT_RETRIES; attempt += 1) {
    const account = await prisma.user.findUnique({
      where: { id: userId },
      select: { twoFactorBackupCodes: true, twoFactorEnabledAt: true },
    });
    const codes = account?.twoFactorBackupCodes ?? [];
    const sameList = codes.length === 0 || codes.some((code) => left.includes(code));
    if (!account?.twoFactorEnabledAt || !sameList || codes.includes(codeHash)) return;
    const { count } = await prisma.user.updateMany({
      where: { id: userId, twoFactorBackupCodes: { equals: codes } },
      data: { twoFactorBackupCodes: { set: [...codes, codeHash] } },
    });
    if (count === 1) return;
  }
}
