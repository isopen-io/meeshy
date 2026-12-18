import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '@meeshy/shared/utils/prisma-unset';
import { GENERATION_CLAIM } from './session-jwt';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'SessionGeneration' });

export const SESSION_GENERATION_GRACE_MS = 60 * 1000;
export const SESSION_ROTATION_UNCONFIRMED_GRACE_MS = 5 * 60 * 1000;

const ROTATION_ATTEMPTS = 3;

export const SESSION_GENERATION_SELECT = {
  tokenGeneration: true,
  tokenGenerationConfirmedAt: true,
  tokenGenerationRotatedAt: true,
  tokenGenerationRotatedBy: true,
} as const;

export type GenerationRow = {
  readonly tokenGeneration?: number | null;
  readonly tokenGenerationConfirmedAt?: Date | null;
  readonly tokenGenerationRotatedAt?: Date | null;
  readonly tokenGenerationRotatedBy?: string | null;
};

export type GenerationClaims = { readonly [GENERATION_CLAIM]?: unknown; readonly iat?: unknown };

export type GenerationStanding = 'current' | 'ahead' | 'previous' | 'stale' | 'unversioned' | 'outdated';

const isGeneration = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

export const sessionGenerationOf = (session: GenerationRow): number =>
  isGeneration(session.tokenGeneration) ? session.tokenGeneration : 0;

export const tokenGenerationOf = (claims: GenerationClaims): number | null =>
  isGeneration(claims[GENERATION_CLAIM]) ? (claims[GENERATION_CLAIM] as number) : null;

const timeOf = (value: Date | null | undefined): number | null => (value instanceof Date ? value.getTime() : null);

const previousStillAdmitted = (session: GenerationRow, now: Date): boolean => {
  const confirmedAt = timeOf(session.tokenGenerationConfirmedAt);
  const rotatedAt = timeOf(session.tokenGenerationRotatedAt);
  const settledAt = [confirmedAt, rotatedAt === null ? null : rotatedAt + SESSION_ROTATION_UNCONFIRMED_GRACE_MS]
    .filter((instant): instant is number => instant !== null)
    .reduce<number | null>((earliest, instant) => (earliest === null ? instant : Math.min(earliest, instant)), null);
  return settledAt !== null && now.getTime() <= settledAt + SESSION_GENERATION_GRACE_MS;
};

const unversionedStanding = (claims: GenerationClaims, session: GenerationRow, now: Date): GenerationStanding => {
  const current = sessionGenerationOf(session);
  if (current === 0) return 'current';
  const rotatedAt = timeOf(session.tokenGenerationRotatedAt);
  if (rotatedAt === null) return 'outdated';
  const iat = claims.iat;
  if (typeof iat === 'number' && Number.isFinite(iat) && iat >= Math.floor(rotatedAt / 1000)) return 'unversioned';
  return current === 1 && previousStillAdmitted(session, now) ? 'previous' : 'outdated';
};

export function generationStanding(claims: GenerationClaims, session: GenerationRow, now: Date): GenerationStanding {
  const presented = tokenGenerationOf(claims);
  if (presented === null) return unversionedStanding(claims, session, now);
  const current = sessionGenerationOf(session);
  if (presented === current) return 'current';
  if (presented > current) return 'ahead';
  if (presented !== current - 1) return 'stale';
  return previousStillAdmitted(session, now) ? 'previous' : 'stale';
}

export const generationRefusesToken = (standing: GenerationStanding): boolean =>
  standing === 'stale' || standing === 'outdated';

export type RotationOutcome =
  | { readonly kind: 'rotated'; readonly generation: number }
  | { readonly kind: 'reissued'; readonly generation: number; readonly cause: 'previous' | 'unversioned'; readonly row: GenerationRow }
  | { readonly kind: 'replayed'; readonly presented: number; readonly current: number; readonly row: GenerationRow }
  | { readonly kind: 'superseded'; readonly current: number; readonly row: GenerationRow }
  | { readonly kind: 'gone' };

type SessionStore = Pick<PrismaClient, 'userSession'>;

export type RotationParams = {
  readonly sessionId: string;
  readonly userId: string;
  readonly claims: GenerationClaims;
  readonly session: GenerationRow;
  readonly now: Date;
  readonly rotatedBy: string | null;
};

const generationIs = (current: number) =>
  current === 0
    ? { OR: [...unsetOrNull('tokenGeneration').OR, { tokenGeneration: 0 }] }
    : { tokenGeneration: current };

export function settledOutcome(claims: GenerationClaims, session: GenerationRow, now: Date): RotationOutcome | null {
  const current = sessionGenerationOf(session);
  const standing = generationStanding(claims, session, now);
  if (standing === 'stale') return { kind: 'replayed', presented: tokenGenerationOf(claims) ?? 0, current, row: session };
  if (standing === 'outdated') return { kind: 'superseded', current, row: session };
  if (standing === 'previous' || standing === 'unversioned') return { kind: 'reissued', generation: current, cause: standing, row: session };
  return null;
}

export const readSessionGeneration = (prisma: SessionStore, sessionId: string, userId: string): Promise<GenerationRow | null> =>
  prisma.userSession.findFirst({ where: { id: sessionId, userId, isValid: true }, select: SESSION_GENERATION_SELECT });

export async function rotateSessionGeneration(prisma: SessionStore, params: RotationParams): Promise<RotationOutcome> {
  return rotateFrom(prisma, params, ROTATION_ATTEMPTS);
}

async function rotateFrom(prisma: SessionStore, params: RotationParams, attemptsLeft: number): Promise<RotationOutcome> {
  const { sessionId, userId, claims, session, now, rotatedBy } = params;
  const settled = settledOutcome(claims, session, now);
  if (settled) return settled;
  if (attemptsLeft <= 0) throw new Error('Session generation could not be rotated');

  const current = sessionGenerationOf(session);
  const next = Math.max(tokenGenerationOf(claims) ?? 0, current) + 1;
  const { count } = await prisma.userSession.updateMany({
    where: { id: sessionId, userId, isValid: true, ...generationIs(current) },
    data: {
      tokenGeneration: next,
      tokenGenerationConfirmedAt: null,
      tokenGenerationRotatedAt: now,
      tokenGenerationRotatedBy: rotatedBy,
    },
  });
  if (count > 0) return { kind: 'rotated', generation: next };

  const fresh = await readSessionGeneration(prisma, sessionId, userId);
  if (!fresh) return { kind: 'gone' };
  return rotateFrom(prisma, { ...params, session: fresh }, attemptsLeft - 1);
}

export async function confirmSessionGeneration(
  prisma: SessionStore,
  params: { readonly sessionId: string; readonly userId: string; readonly generation: number; readonly now: Date }
): Promise<void> {
  const { sessionId, userId, generation, now } = params;
  try {
    await prisma.userSession.updateMany({
      where: { id: sessionId, userId, tokenGeneration: generation, ...unsetOrNull('tokenGenerationConfirmedAt') },
      data: { tokenGenerationConfirmedAt: now },
    });
  } catch (error: unknown) {
    logger.warn('Génération de session non confirmée — retentée à la prochaine requête', {
      sessionId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export function generationAwaitsConfirmation(claims: GenerationClaims, session: GenerationRow): boolean {
  const current = sessionGenerationOf(session);
  return current > 0 && tokenGenerationOf(claims) === current && !(session.tokenGenerationConfirmedAt instanceof Date);
}
