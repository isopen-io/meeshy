/**
 * La porte des délais d'un appareil neuf (#21181) : elle relit la session qui
 * appelle et rend l'ancienneté calculée par la loi pure
 * `utils/device-seniority.ts` depuis sa création.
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
import { deviceSeniority, type DeviceSeniority } from '../../utils/device-seniority';
import { sendError, sendUnauthorized } from '../../utils/response';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';

/** Ce que la porte sait de la session qui appelle. */
export type CallerSession = DeviceSeniority & { readonly sessionId: string; readonly sessionCreatedAt: Date };

export type SeniorityReader = {
  findFirst(args: unknown): Promise<{ id: string; createdAt: Date } | null>;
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
  return { sessionId: current.id, sessionCreatedAt: current.createdAt, ...deviceSeniority(current.createdAt) };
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

/**
 * Fermer la session d'UN autre appareil (retrait d'un appareil chiffré) : la
 * même règle que la sélection. Fail-closed — sans session qui appelle lisible,
 * la fermeture attend 72 h comme pour un appareil qui vient d'arriver ; une
 * cible introuvable n'a rien à protéger.
 */
export async function closeBlockedUntil(
  sessions: SeniorityReader,
  params: { readonly userId: string; readonly callerSessionId: string; readonly targetSessionId: string },
  now: Date,
): Promise<Date | null> {
  if (params.targetSessionId === params.callerSessionId) return null;
  const caller = await loadCallerSession(sessions, { userId: params.userId, sessionId: params.callerSessionId });
  if (!caller) return blockedUntil(deviceSeniority(now), 'revoke_others', now);
  const target = await sessions.findFirst({
    where: { id: params.targetSessionId, userId: params.userId },
    select: { id: true, createdAt: true },
  });
  if (!target || !(target.createdAt instanceof Date)) return null;
  return selectionBlockedUntil(caller, [target], now);
}
