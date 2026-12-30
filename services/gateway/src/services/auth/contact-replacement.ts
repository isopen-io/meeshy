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
 * Posé ou remplacé sans mot de passe, un contact ne suffit pas pendant 48 h à
 * réinitialiser le mot de passe ni à ouvrir une session
 * (`isContactRecoveryHeld`) ; il sert aussitôt à tout le reste, et le mot de
 * passe, l'autre contact et les sessions ouvertes servent toujours. Un compte
 * qui n'a NI mot de passe NI autre contact vérifié n'attend pas : ce contact est
 * sa seule entrée. Un contact vérifié à l'inscription ne passe pas par ici, et un
 * contact changé par l'équipe lève l'attente (`recordTeamContactChange`).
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
import { deferAfterResponse } from '../../utils/after-response';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { verifyPassword } from '../../utils/password-hash';
import { RECIPIENT_LANG_SELECT } from '../../utils/recipient-language';
import { sendBadRequest, sendError } from '../../utils/response';
import { blockedUntil, loadCallerSession, sendCallerSessionRequired } from './device-seniority-gate';
import { contactReplacementText, type ContactChangeKind, type ContactChannel } from './contact-replacement-texts';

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

const OTHER_CHANNEL = { email: 'phone', phone: 'email' } as const satisfies Record<ContactChannel, ContactChannel>;

export function hasVerifiedContact(channel: ContactChannel, holder: ContactHolder): boolean {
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
  if (pendingProof !== 'none' || !hasVerifiedContact(channel, holder)) return { kind: 'admitted', proof: pendingProof };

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

type ContactChangeRecord = {
  readonly channel: ContactChannel;
  /** Le compte tel qu'il était AVANT le changement. */
  readonly holder: ContactHolder;
  readonly proof: ContactProof;
};

/** Posé sans mot de passe, un contact attend avant de récupérer le compte, sauf s'il en est la seule entrée. */
const waitsBeforeRecovery = ({ channel, holder, proof }: ContactChangeRecord): boolean =>
  proof !== 'password' && (holder.password !== null || hasVerifiedContact(OTHER_CHANNEL[channel], holder));

/** Ce que le changement a fait au compte, et s'il s'annonce : tout contact remplacé, et tout ajout qui attend. */
export function contactChangeToAnnounce(change: ContactChangeRecord): ContactChangeKind | null {
  if (hasVerifiedContact(change.channel, change.holder)) return 'replaced';
  return waitsBeforeRecovery(change) ? 'added' : null;
}

const EVENTS = {
  email: {
    replaced: { eventType: 'EMAIL_REPLACED', severity: 'HIGH', description: 'Adresse e-mail vérifiée remplacée' },
    added: { eventType: 'EMAIL_ADDED', severity: 'MEDIUM', description: 'Adresse e-mail ajoutée' },
    team: { eventType: 'EMAIL_CHANGED_BY_TEAM', severity: 'MEDIUM', description: 'Adresse e-mail changée par l’équipe' },
  },
  phone: {
    replaced: { eventType: 'PHONE_REPLACED', severity: 'HIGH', description: 'Numéro vérifié remplacé' },
    added: { eventType: 'PHONE_ADDED', severity: 'MEDIUM', description: 'Numéro ajouté' },
    team: { eventType: 'PHONE_CHANGED_BY_TEAM', severity: 'MEDIUM', description: 'Numéro changé par l’équipe' },
  },
} as const satisfies Record<ContactChannel, Record<ContactChangeKind | 'team', unknown>>;

const RECOVERY_HOLD_MS = DEVICE_SENIORITY_DELAYS_MS.changePassword;
const holdWindowStart = (now: Date): Date => new Date(now.getTime() - RECOVERY_HOLD_MS);

type SecurityEvents<Method extends 'create' | 'findFirst'> = { readonly securityEvent: Pick<Prisma.TransactionClient['securityEvent'], Method> };

type ChangeMetadata = {
  readonly recoveryHeld?: unknown;
  /** La dernière adresse vérifiée AVANT l'attente : prévenue tant qu'elle dure, jamais servie (`security-event-view`), effacée ensuite (`eraseKeptAddresses`). */
  readonly emailBeforeHold?: unknown;
};

type LastContactChange = ChangeMetadata & { readonly changedAt: Date };

/** Le dernier changement du canal encore dans la fenêtre d'attente. */
async function lastContactChange(
  store: SecurityEvents<'findFirst'>,
  { userId, channel }: { readonly userId: string; readonly channel: ContactChannel },
  now: Date,
): Promise<LastContactChange | null> {
  const last = await store.securityEvent.findFirst({
    where: {
      userId,
      eventType: { in: Object.values(EVENTS[channel]).map(({ eventType }) => eventType) },
      createdAt: { gt: holdWindowStart(now) },
    },
    orderBy: { createdAt: 'desc' },
    select: { metadata: true, createdAt: true },
  });
  return last && { ...((last.metadata ?? {}) as ChangeMetadata), changedAt: last.createdAt };
}

const holds = ({ recoveryHeld }: LastContactChange): boolean => recoveryHeld !== false;
const isHeld = (last: LastContactChange | null): last is LastContactChange => last !== null && holds(last);
const addressIn = (last: ChangeMetadata | null): string | null => (typeof last?.emailBeforeHold === 'string' ? last.emailBeforeHold : null);

/** À écrire dans la transaction qui pose le contact : l'un n'existe pas sans l'autre. */
export async function recordContactReplacement(
  tx: SecurityEvents<'create' | 'findFirst'>,
  { channel, holder, proof, now }: ContactChangeRecord & { readonly now: Date },
): Promise<void> {
  const recoveryHeld = waitsBeforeRecovery({ channel, holder, proof });
  const verified = hasVerifiedContact(channel, holder);
  await tx.securityEvent.create({
    data: {
      userId: holder.id,
      ...EVENTS[channel][verified ? 'replaced' : 'added'],
      status: 'SUCCESS',
      metadata: { proof, recoveryHeld, ...(channel === 'email' ? await keptAddress(tx, holder, recoveryHeld, now) : {}) },
      createdAt: now,
    },
  });
}

/** D'un changement à l'autre pendant la même attente, l'adresse retenue reste celle d'AVANT la première. */
async function keptAddress(tx: SecurityEvents<'findFirst'>, holder: ContactHolder, recoveryHeld: boolean, now: Date) {
  const last = await lastContactChange(tx, { userId: holder.id, channel: 'email' }, now);
  const waiting = isHeld(last);
  const address = (waiting ? addressIn(last) : null) ?? (hasVerifiedContact('email', holder) ? holder.email : null);
  return address !== null && (recoveryHeld || waiting) ? { emailBeforeHold: address } : {};
}

/**
 * Un contact changé par l'équipe est celui du titulaire : il lève l'attente du
 * canal. À écrire dans la transaction qui le pose.
 */
export async function recordTeamContactChange(
  tx: SecurityEvents<'create'>,
  { userId, channel, now }: { readonly userId: string; readonly channel: ContactChannel; readonly now: Date },
): Promise<void> {
  await tx.securityEvent.create({
    data: { userId, ...EVENTS[channel].team, status: 'SUCCESS', metadata: { recoveryHeld: false }, createdAt: now },
  });
}

/**
 * L'adresse vérifiée d'avant l'attente en cours, à prévenir EN PLUS de l'actuelle.
 * Se lit après l'écriture du changement (`recordContactReplacement`).
 */
export async function emailBeforeHold(store: SecurityEvents<'findFirst'>, { channel, holder }: Pick<ContactChangeRecord, 'channel' | 'holder'>, now: Date = new Date()): Promise<string | null> {
  const last = await lastContactChange(store, { userId: holder.id, channel: 'email' }, now);
  return channel === 'email' || isHeld(last) ? addressIn(last) : null;
}

type RawCommands = Pick<PrismaClient, '$runCommandRaw'>;

const unsetKeptAddresses = (prisma: RawCommands, userId: string, until: Date) => prisma.$runCommandRaw({
  update: 'SecurityEvent',
  updates: [{
    q: {
      userId: { $oid: userId },
      eventType: { $in: Object.values(EVENTS.email).map(({ eventType }) => eventType) },
      createdAt: { $lte: { $date: until.toISOString() } },
      'metadata.emailBeforeHold': { $exists: true },
    },
    u: { $unset: { 'metadata.emailBeforeHold': '' } },
    multi: true,
  }],
});

/** Les adresses gardées par des attentes déjà finies : plus personne ne s'en sert, à tout moment. */
export async function eraseEndedHoldAddresses(prisma: RawCommands, userId: string, now: Date = new Date()): Promise<void> {
  await unsetKeptAddresses(prisma, userId, holdWindowStart(now));
}

/**
 * L'adresse d'avant ne se garde que le temps de l'attente ; l'événement, lui,
 * reste. À appeler à la fin d'un changement d'ADRESSE, jamais d'un numéro, une
 * fois les adresses à prévenir lues : l'attente levée, plus
 * aucune ne sert ; en cours, seules celles d'une attente finie s'effacent. Rien ne
 * s'efface après le dernier changement LU : un autre peut être en train de s'écrire.
 */
export async function eraseKeptAddresses(prisma: SecurityEvents<'findFirst'> & RawCommands, userId: string, now: Date = new Date()): Promise<void> {
  const last = await lastContactChange(prisma, { userId, channel: 'email' }, now);
  const lifted = last !== null && !holds(last);
  await unsetKeptAddresses(prisma, userId, lifted ? last.changedAt : holdWindowStart(now));
}

/**
 * Le contact actuel du compte attend-il encore avant de servir à le récupérer ?
 * Le DERNIER changement du canal décide : prouvé par mot de passe ou fait par
 * l'équipe, il lève l'attente d'un précédent ; l'autre canal garde la sienne. Les
 * portes lisent ceci APRÈS avoir lu le contact, et rendent leur réponse
 * habituelle. Une lecture en panne retient. Lire l'attente efface, après la
 * réponse, l'adresse gardée par celles qui sont finies.
 */
export async function isContactRecoveryHeld(
  prisma: SecurityEvents<'findFirst'> & RawCommands,
  account: { readonly userId: string; readonly channel: ContactChannel },
  now: Date = new Date(),
): Promise<boolean> {
  deferAfterResponse(() => eraseEndedHoldAddresses(prisma, account.userId, now), 'kept-address-erasure');
  try {
    return isHeld(await lastContactChange(prisma, account, now));
  } catch (error) {
    logger.error('attente du contact illisible : le contact est retenu', error as Error);
    return true;
  }
}
