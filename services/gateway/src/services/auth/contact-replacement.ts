/**
 * REMPLACER UN CONTACT VÉRIFIÉ DEMANDE UNE PREUVE (#26844) — la loi UNIQUE de
 * l'adresse e-mail et du numéro d'un compte, à la demande comme à la validation,
 * quelle que soit la route.
 *
 * | ce que le compte porte                | preuve demandée                               |
 * |---------------------------------------|-----------------------------------------------|
 * | aucun contact, ou jamais vérifié      | aucune                                        |
 * | un contact vérifié, mot de passe donné | le mot de passe, vérifié                     |
 * | un contact vérifié, sans mot de passe | un appareil connecté depuis 48 h, comme pour  |
 * |                                       | changer de mot de passe (`device-seniority`)  |
 *
 * Remplacé sans mot de passe, le nouveau contact ne suffit pas pendant 48 h à
 * réinitialiser le mot de passe ni à ouvrir une session
 * (`isContactRecoveryHeld`) ; le mot de passe, l'autre contact et les sessions
 * ouvertes servent toujours. Un compte SANS mot de passe n'attend pas : son
 * contact est sa seule entrée.
 *
 * Un mot de passe donné est TOUJOURS vérifié : faux, il refuse, même là où rien
 * n'était demandé.
 *
 * La preuve se note dans la demande en attente (`markPendingSecret`) : le lien
 * d'un e-mail s'ouvre souvent dans un navigateur qui vient de se connecter, et
 * la personne a déjà prouvé ce qu'il fallait. Une demande qui n'en porte aucune
 * se juge à la validation, sur l'appareil qui valide.
 */
import type { FastifyReply } from 'fastify';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { DEVICE_SENIORITY_DELAYS_MS, DEVICE_TOO_RECENT_CODE, deviceTooRecentResponseSchema } from '@meeshy/shared/types/device-seniority';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { verifyPassword } from '../../utils/password-hash';
import { RECIPIENT_LANG_SELECT } from '../../utils/recipient-language';
import { sendBadRequest, sendError } from '../../utils/response';
import { blockedUntil, loadCallerSession, sendCallerSessionRequired } from './device-seniority-gate';
import { contactReplacementText, type ContactChannel } from './contact-replacement-texts';

export type { ContactChannel } from './contact-replacement-texts';

const logger = enhancedLogger.child({ module: 'ContactReplacement' });

export const CONTACT_HOLDER_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  displayName: true,
  email: true,
  emailVerifiedAt: true,
  phoneNumber: true,
  phoneVerifiedAt: true,
  password: true,
  ...RECIPIENT_LANG_SELECT,
} as const;

export type ContactHolder = {
  readonly id: string;
  readonly username: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly displayName: string | null;
  readonly email: string;
  readonly emailVerifiedAt: Date | null;
  readonly phoneNumber: string | null;
  readonly phoneVerifiedAt: Date | null;
  readonly password: string | null;
};

export function replacesVerifiedContact(channel: ContactChannel, holder: ContactHolder): boolean {
  return channel === 'email'
    ? Boolean(holder.email && holder.emailVerifiedAt)
    : Boolean(holder.phoneNumber && holder.phoneVerifiedAt);
}

/** `none` : rien n'était demandé quand la demande a été posée. */
export type ContactProof = 'password' | 'seniority' | 'none';

const MARKED_SECRET = /^(password|seniority):(.+)$/;

/** La preuve voyage avec l'empreinte STOCKÉE du jeton, jamais avec le jeton envoyé. */
export function markPendingSecret(proof: ContactProof, hash: string): string {
  return proof === 'none' ? hash : `${proof}:${hash}`;
}

export function readPendingSecret(stored: string | null | undefined): { readonly proof: ContactProof; readonly hash: string } {
  const marked = MARKED_SECRET.exec(stored ?? '');
  return marked ? { proof: marked[1] as ContactProof, hash: marked[2] as string } : { proof: 'none', hash: stored ?? '' };
}

export type ContactReplacementVerdict =
  | { readonly kind: 'admitted'; readonly proof: ContactProof }
  | { readonly kind: 'wrong-password' }
  | { readonly kind: 'session-required' }
  | { readonly kind: 'device-too-recent'; readonly availableAt: Date };

type Refusal = Exclude<ContactReplacementVerdict, { readonly kind: 'admitted' }>;

export async function admitContactReplacement(
  prisma: Pick<PrismaClient, 'userSession'>,
  request: {
    readonly channel: ContactChannel;
    readonly holder: ContactHolder;
    readonly sessionId: string | null | undefined;
    readonly currentPassword?: string;
    /** La preuve que porte déjà la demande en attente. */
    readonly pendingProof?: ContactProof;
  },
  now: Date = new Date(),
): Promise<ContactReplacementVerdict> {
  const { channel, holder, sessionId, currentPassword, pendingProof = 'none' } = request;
  if (currentPassword !== undefined) {
    return (await verifyPassword(currentPassword, holder.password))
      ? { kind: 'admitted', proof: 'password' }
      : { kind: 'wrong-password' };
  }
  if (pendingProof !== 'none' || !replacesVerifiedContact(channel, holder)) return { kind: 'admitted', proof: pendingProof };

  const caller = await loadCallerSession(prisma.userSession, { userId: holder.id, sessionId });
  if (!caller) return { kind: 'session-required' };
  const availableAt = blockedUntil(caller, 'change_password', now);
  return availableAt ? { kind: 'device-too-recent', availableAt } : { kind: 'admitted', proof: 'seniority' };
}

export const contactReplacementRefusedSchema = {
  ...errorResponseSchema,
  description: 'DEVICE_TOO_RECENT: replacing a verified contact without the current password takes a device signed in for 48 h (#26844)',
  properties: { ...errorResponseSchema.properties, availableAt: deviceTooRecentResponseSchema.properties.availableAt },
} as const;

/** `message` s'affiche tel quel dans les apps installées : il est dans la langue du lecteur. */
export function sendContactReplacementRefusal(
  reply: FastifyReply,
  refusal: Refusal,
  context: { readonly channel: ContactChannel; readonly language: string },
): void {
  if (refusal.kind === 'wrong-password') return sendBadRequest(reply, 'Current password is incorrect');
  if (refusal.kind === 'session-required') return sendCallerSessionRequired(reply);
  return sendError(reply, 403, 'Device too recent', {
    code: DEVICE_TOO_RECENT_CODE,
    message: contactReplacementText(context.language, context.channel).tooRecent,
    details: { availableAt: refusal.availableAt.toISOString() },
  });
}

const REPLACED = {
  email: { eventType: 'EMAIL_REPLACED', description: 'Adresse e-mail vérifiée remplacée' },
  phone: { eventType: 'PHONE_REPLACED', description: 'Numéro vérifié remplacé' },
} as const;

/** Écrit dans la transaction qui remplace le contact : l'un n'existe pas sans l'autre. */
export async function recordContactReplacement(
  tx: Pick<Prisma.TransactionClient, 'securityEvent'>,
  replacement: { readonly channel: ContactChannel; readonly holder: ContactHolder; readonly proof: ContactProof; readonly now: Date },
): Promise<void> {
  const { channel, holder, proof, now } = replacement;
  if (!replacesVerifiedContact(channel, holder)) return;
  await tx.securityEvent.create({
    data: {
      userId: holder.id,
      ...REPLACED[channel],
      severity: 'HIGH',
      status: 'SUCCESS',
      metadata: { proof, recoveryHeld: proof !== 'password' && holder.password !== null },
      createdAt: now,
    },
  });
}

const RECOVERY_HOLD_MS = DEVICE_SENIORITY_DELAYS_MS.changePassword;

/**
 * Le contact actuel du compte attend-il encore avant de servir à le récupérer ?
 * Le DERNIER remplacement du canal décide : prouvé par mot de passe, il lève
 * l'attente d'un précédent. Les portes lisent ceci APRÈS avoir lu le contact, et
 * rendent leur réponse habituelle. Une lecture en panne retient.
 */
export async function isContactRecoveryHeld(
  prisma: Pick<PrismaClient, 'securityEvent'>,
  account: { readonly userId: string; readonly channel: ContactChannel },
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const last = await prisma.securityEvent.findFirst({
      where: {
        userId: account.userId,
        eventType: REPLACED[account.channel].eventType,
        createdAt: { gt: new Date(now.getTime() - RECOVERY_HOLD_MS) },
      },
      orderBy: { createdAt: 'desc' },
      select: { metadata: true },
    });
    return last !== null && (last.metadata as { readonly recoveryHeld?: unknown } | null)?.recoveryHeld !== false;
  } catch (error) {
    logger.error('attente du contact illisible : le contact est retenu', error as Error);
    return true;
  }
}
