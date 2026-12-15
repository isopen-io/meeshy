import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '@meeshy/shared/utils/prisma-unset';
import { GENERATION_CLAIM } from './session-jwt';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'SessionGeneration' });

export const SESSION_GENERATION_GRACE_MS = 60 * 1000;

const ROTATION_ATTEMPTS = 3;

export const SESSION_GENERATION_SELECT = { tokenGeneration: true, tokenGenerationConfirmedAt: true } as const;

export type GenerationRow = {
  readonly tokenGeneration?: number | null;
  readonly tokenGenerationConfirmedAt?: Date | null;
};

export type GenerationClaims = { readonly [GENERATION_CLAIM]?: unknown };

export type GenerationStanding = 'current' | 'ahead' | 'previous' | 'stale';

const readGeneration = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;

export const sessionGenerationOf = (session: GenerationRow): number => readGeneration(session.tokenGeneration);

export const tokenGenerationOf = (claims: GenerationClaims): number => readGeneration(claims[GENERATION_CLAIM]);

const confirmedSince = (session: GenerationRow, now: Date): number | null =>
  session.tokenGenerationConfirmedAt instanceof Date ? now.getTime() - session.tokenGenerationConfirmedAt.getTime() : null;

export function generationStanding(claims: GenerationClaims, session: GenerationRow, now: Date): GenerationStanding {
  const presented = tokenGenerationOf(claims);
  const current = sessionGenerationOf(session);
  if (presented === current) return 'current';
  if (presented > current) return 'ahead';
  if (presented !== current - 1) return 'stale';
  const since = confirmedSince(session, now);
  return since === null || since <= SESSION_GENERATION_GRACE_MS ? 'previous' : 'stale';
}

export type RotationOutcome =
  | { readonly kind: 'rotated'; readonly generation: number }
  | { readonly kind: 'reissued'; readonly generation: number }
  | { readonly kind: 'replayed'; readonly presented: number; readonly current: number }
  | { readonly kind: 'gone' };

type SessionStore = Pick<PrismaClient, 'userSession'>;

type RotationParams = {
  readonly sessionId: string;
  readonly userId: string;
  readonly claims: GenerationClaims;
  readonly session: GenerationRow;
  readonly now: Date;
};

const generationIs = (current: number) =>
  current === 0
    ? { OR: [...unsetOrNull('tokenGeneration').OR, { tokenGeneration: 0 }] }
    : { tokenGeneration: current };

export async function rotateSessionGeneration(prisma: SessionStore, params: RotationParams): Promise<RotationOutcome> {
  return rotateFrom(prisma, params, ROTATION_ATTEMPTS);
}

async function rotateFrom(prisma: SessionStore, params: RotationParams, attemptsLeft: number): Promise<RotationOutcome> {
  const { sessionId, userId, claims, session, now } = params;
  const presented = tokenGenerationOf(claims);
  const current = sessionGenerationOf(session);
  const standing = generationStanding(claims, session, now);

  if (standing === 'stale') return { kind: 'replayed', presented, current };
  if (standing === 'previous') return { kind: 'reissued', generation: current };
  if (attemptsLeft <= 0) throw new Error('Session generation could not be rotated');

  const next = Math.max(presented, current) + 1;
  const { count } = await prisma.userSession.updateMany({
    where: { id: sessionId, userId, isValid: true, ...generationIs(current) },
    data: { tokenGeneration: next, tokenGenerationConfirmedAt: null },
  });
  if (count > 0) return { kind: 'rotated', generation: next };

  const fresh = await prisma.userSession.findFirst({
    where: { id: sessionId, userId, isValid: true },
    select: SESSION_GENERATION_SELECT,
  });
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
