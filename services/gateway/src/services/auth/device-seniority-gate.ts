/**
 * La porte des délais d'un appareil neuf (#21181) : elle relit la session qui
 * appelle et son historique, puis rend l'ancienneté calculée par la loi pure
 * `utils/device-seniority.ts`. Le site UNIQUE où une route apprend si
 * l'appareil courant peut changer le mot de passe ou fermer d'autres sessions.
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
import { deviceSeniority, type DeviceSeniority, type SeniorityRow } from '../../utils/device-seniority';
import { parseUserAgent } from '../GeoIPService';
import { sendError, sendUnauthorized } from '../../utils/response';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';

const SENIORITY_SELECT = {
  id: true,
  createdAt: true,
  userAgent: true,
  deviceModel: true,
  country: true,
  isValid: true,
  invalidatedReason: true,
  invalidatedAt: true,
} as const;

/**
 * Combien de sessions antérieures on relit. Les plus RÉCENTES d'abord : en
 * manquer d'anciennes ne peut que rajeunir l'appareil (refus de trop), jamais
 * taire une révocation de sécurité récente.
 */
const HISTORY_MAX = 500;

export type SeniorityReader = {
  findFirst(args: unknown): Promise<SeniorityRow | null>;
  findMany(args: unknown): Promise<SeniorityRow[]>;
};

export async function loadDeviceSeniority(
  sessions: SeniorityReader,
  caller: { readonly userId: string; readonly sessionId: string | null | undefined },
): Promise<DeviceSeniority | null> {
  if (!caller.sessionId) return null;
  const current = await sessions.findFirst({
    where: { id: caller.sessionId, userId: caller.userId, isValid: true },
    select: SENIORITY_SELECT,
  });
  if (!current) return null;
  const history = await sessions.findMany({
    where: { userId: caller.userId, createdAt: { lt: current.createdAt } },
    select: SENIORITY_SELECT,
    orderBy: { createdAt: 'desc' },
    take: HISTORY_MAX,
  });
  return deviceSeniority({ current, history, parseAgent: parseUserAgent });
}

export const seniorityDates = (seniority: DeviceSeniority): DeviceSeniorityDates => ({
  deviceFirstSeenAt: seniority.firstSeenAt.toISOString(),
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
      : 'This device signed in too recently to close older sessions',
    details: { action, availableAt: availableAt.toISOString() },
  });
}

/** Le moment où l'action devient possible ; `null` : elle l'est déjà. */
export function blockedUntil(seniority: DeviceSeniority, action: DeviceSeniorityAction, now: Date): Date | null {
  const at = action === 'change_password' ? seniority.canChangePasswordAt : seniority.canRevokeOthersAt;
  return now.getTime() < at.getTime() ? at : null;
}
