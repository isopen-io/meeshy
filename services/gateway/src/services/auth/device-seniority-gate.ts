/**
 * La porte des délais d'un appareil neuf (#21181) : elle relit la session qui
 * appelle et les révocations de sécurité du compte postérieures à sa création,
 * puis rend l'ancienneté calculée par la loi pure `utils/device-seniority.ts`.
 * Le site UNIQUE où une route apprend si l'appareil courant peut changer le mot
 * de passe ou fermer d'autres sessions.
 *
 * Fail-closed : sans `sid` vérifié, ou si la session qu'il nomme n'est plus
 * valide pour CE compte, aucune ancienneté n'est rendue et la route refuse.
 */
import type { FastifyReply } from 'fastify';
import {
  DEVICE_TOO_RECENT_CODE,
  type DeviceSeniorityAction,
  type DeviceSeniorityDates,
} from '@meeshy/shared/types/device-seniority';
import { ACCOUNT_WIDE_REVOCATION_REASONS, deviceSeniority, type DeviceSeniority } from '../../utils/device-seniority';
import { sendError, sendUnauthorized } from '../../utils/response';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';

/** Ce que la porte sait de la session qui appelle. */
export type CallerSession = DeviceSeniority & { readonly sessionId: string; readonly sessionCreatedAt: Date };

/**
 * Combien de révocations postérieures à la session on relit — elles sont
 * rares ; la plus récente seule compte, et la borne ne fait que limiter la
 * lecture.
 */
const REVOCATIONS_MAX = 200;

export type SeniorityReader = {
  findFirst(args: unknown): Promise<{ id: string; createdAt: Date } | null>;
  findMany(args: unknown): Promise<Array<{ invalidatedAt: Date | null }>>;
};

export async function loadCallerSession(
  sessions: SeniorityReader,
  caller: { readonly userId: string; readonly sessionId: string | null | undefined },
): Promise<CallerSession | null> {
  if (!caller.sessionId) return null;
  const current = await sessions.findFirst({
    where: { id: caller.sessionId, userId: caller.userId, isValid: true },
    select: { id: true, createdAt: true },
  });
  if (!current || !(current.createdAt instanceof Date)) return null;
  const revocations = await sessions.findMany({
    where: {
      userId: caller.userId,
      invalidatedAt: { gt: current.createdAt },
      OR: ACCOUNT_WIDE_REVOCATION_REASONS.map((reason) => ({ invalidatedReason: reason })),
    },
    select: { invalidatedAt: true },
    orderBy: { invalidatedAt: 'desc' },
    take: REVOCATIONS_MAX,
  });
  const accountRevocations = revocations
    .map((row) => row.invalidatedAt)
    .filter((at): at is Date => at instanceof Date);
  return {
    sessionId: current.id,
    sessionCreatedAt: current.createdAt,
    ...deviceSeniority({ sessionCreatedAt: current.createdAt, accountRevocations }),
  };
}

export const seniorityDates = (seniority: DeviceSeniority): DeviceSeniorityDates => ({
  seniorityStartedAt: seniority.startedAt.toISOString(),
  canChangePasswordAt: seniority.canChangePasswordAt.toISOString(),
  canRevokeOthersAt: seniority.canRevokeOthersAt.toISOString(),
});

export function sendCallerSessionRequired(reply: FastifyReply): void {
  sendUnauthorized(reply, 'This action requires a signed-in device session', { code: AUTH_ERROR_CODES.SESSION_INVALID });
}

export function sendDeviceTooRecent(reply: FastifyReply, action: DeviceSeniorityAction, availableAt: Date): void {
  sendError(reply, 403, 'Device too recent', {
    code: DEVICE_TOO_RECENT_CODE,
    message: action === 'change_password'
      ? 'This device signed in too recently to change the password'
      : 'This device signed in too recently to close sessions opened before it',
    details: { action, availableAt: availableAt.toISOString() },
  });
}

/** Le moment où l'action devient possible ; `null` : elle l'est déjà. */
export function blockedUntil(seniority: DeviceSeniority, action: DeviceSeniorityAction, now: Date): Date | null {
  const at = action === 'change_password' ? seniority.canChangePasswordAt : seniority.canRevokeOthersAt;
  return now.getTime() < at.getTime() ? at : null;
}

/**
 * Fermer des sessions précises : une session ouverte AVANT celle qui appelle ne
 * se ferme qu'après 72 h d'ancienneté ; une session plus récente, ou la sienne,
 * toujours. Rend la date de disponibilité quand la fermeture est refusée.
 */
export function selectionBlockedUntil(
  caller: CallerSession,
  targets: ReadonlyArray<{ readonly id: string; readonly createdAt: Date }>,
  now: Date,
): Date | null {
  const touchesOlder = targets.some(
    (target) => target.id !== caller.sessionId && target.createdAt.getTime() < caller.sessionCreatedAt.getTime(),
  );
  return touchesOlder ? blockedUntil(caller, 'revoke_others', now) : null;
}
