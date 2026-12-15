/**
 * LA VÉRIFICATION DU NUMÉRO PAR WHATSAPP, À L'ENVERS (#24088).
 *
 * Un SMS de vérification coûte de 0,045 à 0,08 € ; un message WhatsApp REÇU par
 * une entreprise ne coûte rien. On inverse donc le sens : Meeshy ne pousse rien,
 * c'est l'utilisateur qui envoie au numéro WhatsApp de Meeshy un message
 * pré-rempli (`https://wa.me/<numéro>?text=MEESHY-XXXXXXXX`), et Meta nous le
 * remet par webhook.
 *
 * **La preuve est l'EXPÉDITEUR, pas le code.** Meta authentifie l'émetteur d'un
 * message (`from`, le `wa_id` en chiffres E.164) ; le code ne fait que relier le
 * message au défi. Le défi ne se valide donc que si cet expéditeur EST,
 * chiffre pour chiffre, le numéro du compte — jamais un `contains`. Un code
 * aperçu par un tiers ne lui sert à rien : envoyé depuis son propre numéro, il
 * est ignoré, et le défi reste ouvert au vrai titulaire.
 *
 * Le SMS reste le repli : sans configuration, ou quand le magasin partagé ne
 * prend pas le défi, `createWhatsAppChallenge` rend `unavailable` et le client
 * garde le chemin `send-phone-code` / `verify-phone`, inchangé.
 *
 * @module services/auth/whatsapp-verification
 */

import crypto from 'crypto';
import { z } from 'zod';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import type { CacheStore } from '../CacheStore';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { creditContactProof, type ContactProofRecorder } from './contact-proof-engagement';

const logger = enhancedLogger.child({ module: 'WhatsAppVerification' });

export const WHATSAPP_CHALLENGE_TTL_SECONDS = 600;

/** Sans I ni O, sans 0 ni 1 : rien à confondre si l'utilisateur retouche le texte. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_IN_TEXT = /MEESHY-([A-HJ-NP-Z2-9]{8})(?![A-Z0-9])/;
const CHALLENGE_ID = /^[0-9a-f]{32}$/;
const MIN_SECRET_LENGTH = 16;

export type WhatsAppVerificationConfig = {
  /** Le numéro WhatsApp Business de Meeshy, en chiffres E.164 sans `+`. */
  readonly businessNumber: string;
  /** Le secret de l'application Meta : il signe chaque appel du webhook. */
  readonly appSecret: string;
  /** Le jeton que Meta renvoie à l'abonnement du webhook. */
  readonly verifyToken: string;
};

export type ChallengeStore = Pick<CacheStore, 'getStrict' | 'setStrict' | 'advanceStrict'>;
export type WhatsAppVerificationStore = Pick<PrismaClient, 'user'>;

export type ChallengeCreation =
  | { readonly kind: 'created'; readonly challengeId: string; readonly link: string; readonly expiresAt: Date }
  | { readonly kind: 'refused'; readonly reason: 'unknown-number' | 'already-verified' | 'ambiguous-number' }
  | { readonly kind: 'unavailable' };

export type ChallengeConfirmation =
  | { readonly kind: 'verified'; readonly userId: string }
  | { readonly kind: 'already-verified'; readonly userId: string }
  | {
      readonly kind: 'ignored';
      readonly reason: 'no-code' | 'unknown-code' | 'sender-mismatch' | 'account-changed' | 'store-unavailable';
    };

export type ChallengeStatus = 'pending' | 'verified' | 'expired';

export type InboundVerificationMessage = { readonly from: string; readonly text: string };

const digitsOf = (value: string | null | undefined): string => (value ?? '').replace(/\D/g, '');

const isPlausibleE164 = (digits: string): boolean => digits.length >= 8 && digits.length <= 15;

const codeKey = (code: string) => `whatsapp-verification:code:${code}`;
const challengeKey = (challengeId: string) => `whatsapp-verification:challenge:${challengeId}`;

const pendingChallengeSchema = z.object({
  challengeId: z.string().regex(CHALLENGE_ID),
  userId: z.string().min(1),
  phoneDigits: z.string().regex(/^\d{8,15}$/),
});

export function whatsappVerificationConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WhatsAppVerificationConfig | null {
  const businessNumber = digitsOf(env.WHATSAPP_VERIFICATION_NUMBER);
  const appSecret = env.WHATSAPP_APP_SECRET?.trim() ?? '';
  const verifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  if (!isPlausibleE164(businessNumber)) return null;
  if (appSecret.length < MIN_SECRET_LENGTH || verifyToken.length < MIN_SECRET_LENGTH) return null;
  return { businessNumber, appSecret, verifyToken };
}

const randomCode = (): string => {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
};

const verificationLink = (businessNumber: string, code: string): string =>
  `https://wa.me/${businessNumber}?text=${encodeURIComponent(`MEESHY-${code} ✅`)}`;

async function eligibleAccount(
  prisma: WhatsAppVerificationStore,
  phoneDigits: string,
): Promise<{ readonly id: string } | Extract<ChallengeCreation, { kind: 'refused' }>> {
  const candidates = await prisma.user.findMany({
    where: { phoneNumber: { contains: phoneDigits }, isActive: true },
    select: { id: true, phoneNumber: true, phoneVerifiedAt: true },
  });
  const exact = candidates.filter((user) => digitsOf(user.phoneNumber) === phoneDigits);
  if (exact.length === 0) return { kind: 'refused', reason: 'unknown-number' };
  if (exact.length > 1) return { kind: 'refused', reason: 'ambiguous-number' };
  if (exact[0].phoneVerifiedAt) return { kind: 'refused', reason: 'already-verified' };
  return { id: exact[0].id };
}

export async function createWhatsAppChallenge(
  deps: {
    readonly prisma: WhatsAppVerificationStore;
    readonly store: ChallengeStore;
    readonly config: WhatsAppVerificationConfig;
    readonly now?: () => Date;
  },
  phoneNumber: string,
): Promise<ChallengeCreation> {
  const phoneDigits = digitsOf(phoneNumber);
  if (!isPlausibleE164(phoneDigits)) return { kind: 'refused', reason: 'unknown-number' };

  const account = await eligibleAccount(deps.prisma, phoneDigits);
  if ('kind' in account) return account;

  const code = randomCode();
  const challengeId = crypto.randomBytes(16).toString('hex');
  const pending = JSON.stringify({ challengeId, userId: account.id, phoneDigits });
  try {
    await deps.store.setStrict(challengeKey(challengeId), 'pending', WHATSAPP_CHALLENGE_TTL_SECONDS);
    await deps.store.setStrict(codeKey(code), pending, WHATSAPP_CHALLENGE_TTL_SECONDS);
  } catch (error) {
    logger.warn('défi WhatsApp non enregistré — le client garde le SMS', { error });
    return { kind: 'unavailable' };
  }

  const issuedAt = (deps.now ?? (() => new Date()))();
  return {
    kind: 'created',
    challengeId,
    link: verificationLink(deps.config.businessNumber, code),
    expiresAt: new Date(issuedAt.getTime() + WHATSAPP_CHALLENGE_TTL_SECONDS * 1000),
  };
}

export async function whatsappChallengeStatus(store: ChallengeStore, challengeId: string): Promise<ChallengeStatus> {
  if (!CHALLENGE_ID.test(challengeId)) return 'expired';
  try {
    const state = await store.getStrict(challengeKey(challengeId));
    if (state === 'verified') return 'verified';
    return state === 'pending' ? 'pending' : 'expired';
  } catch {
    return 'pending';
  }
}

/** Les deux empreintes ont toujours la même longueur : la comparaison ne dit rien de celle du jeton. */
const timingSafeTextEqual = (presented: string, expected: string): boolean =>
  crypto.timingSafeEqual(
    crypto.createHash('sha256').update(presented).digest(),
    crypto.createHash('sha256').update(expected).digest(),
  );

export function isWhatsAppVerifyTokenValid(presented: string | undefined, expected: string): boolean {
  return typeof presented === 'string' && timingSafeTextEqual(presented, expected);
}

export function isWhatsAppSignatureValid(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const presented = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  return presented.length === expected.length && crypto.timingSafeEqual(presented, expected);
}

const webhookSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z
        .array(
          z.object({
            field: z.string(),
            value: z
              .object({
                metadata: z.object({ display_phone_number: z.string() }).optional(),
                messages: z
                  .array(
                    z.object({
                      from: z.string(),
                      type: z.string(),
                      text: z.object({ body: z.string() }).optional(),
                    }),
                  )
                  .optional(),
              })
              .optional(),
          }),
        )
        .optional(),
    }),
  ),
});

/**
 * Les messages TEXTE reçus sur le numéro de vérification de Meeshy. Une même
 * application Meta peut porter plusieurs numéros : un message arrivé sur un
 * autre ne vérifie rien.
 */
export function inboundVerificationMessages(
  payload: unknown,
  config: WhatsAppVerificationConfig,
): readonly InboundVerificationMessage[] {
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success) return [];
  return parsed.data.entry
    .flatMap((entry) => entry.changes ?? [])
    .filter((change) => change.field === 'messages')
    .filter((change) => digitsOf(change.value?.metadata?.display_phone_number) === config.businessNumber)
    .flatMap((change) => change.value?.messages ?? [])
    .filter((message) => message.type === 'text' && message.text !== undefined)
    .map((message) => ({ from: digitsOf(message.from), text: message.text?.body ?? '' }));
}

const CONSUMED = 'consumed';

const readPendingChallenge = async (store: ChallengeStore, code: string) => {
  const raw = await store.getStrict(codeKey(code));
  if (raw === null || raw === CONSUMED) return null;
  try {
    const parsed = pendingChallengeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { raw, challenge: parsed.data } : null;
  } catch {
    return null;
  }
};

export async function confirmWhatsAppChallenge(
  deps: {
    readonly prisma: WhatsAppVerificationStore;
    readonly store: ChallengeStore;
    readonly engagement?: ContactProofRecorder;
    readonly now?: () => Date;
  },
  message: InboundVerificationMessage,
): Promise<ChallengeConfirmation> {
  const code = CODE_IN_TEXT.exec(message.text.toUpperCase())?.[1];
  if (!code) return { kind: 'ignored', reason: 'no-code' };

  let read: Awaited<ReturnType<typeof readPendingChallenge>>;
  try {
    read = await readPendingChallenge(deps.store, code);
  } catch {
    return { kind: 'ignored', reason: 'store-unavailable' };
  }
  if (!read) return { kind: 'ignored', reason: 'unknown-code' };
  const pending = read.challenge;
  if (digitsOf(message.from) !== pending.phoneDigits) return { kind: 'ignored', reason: 'sender-mismatch' };

  // Meta relivre un webhook resté sans 200 : deux livraisons du même message
  // arrivent parfois ensemble. Seule celle qui fait passer le code à « consommé »
  // continue — un `del` laisserait les deux lire puis valider.
  let won: boolean;
  try {
    won = await deps.store.advanceStrict(codeKey(code), read.raw, CONSUMED, WHATSAPP_CHALLENGE_TTL_SECONDS);
  } catch {
    return { kind: 'ignored', reason: 'store-unavailable' };
  }
  if (!won) return { kind: 'ignored', reason: 'unknown-code' };

  try {
    return await applyVerification(deps, pending);
  } catch (error) {
    // La base n'a pas pris l'écriture : le code redevient utilisable, et l'appelant
    // répond 500 pour que Meta relivre le message.
    await deps.store
      .advanceStrict(codeKey(code), CONSUMED, read.raw, WHATSAPP_CHALLENGE_TTL_SECONDS)
      .catch((restoreError: unknown) => logger.warn('code WhatsApp non rendu après échec', { restoreError }));
    throw error;
  }
}

async function applyVerification(
  deps: Parameters<typeof confirmWhatsAppChallenge>[0],
  pending: z.infer<typeof pendingChallengeSchema>,
): Promise<ChallengeConfirmation> {
  const user = await deps.prisma.user.findUnique({
    where: { id: pending.userId },
    select: { id: true, phoneNumber: true, phoneVerifiedAt: true, isActive: true },
  });
  if (!user || !user.isActive || digitsOf(user.phoneNumber) !== pending.phoneDigits) {
    return { kind: 'ignored', reason: 'account-changed' };
  }

  const markVerified = () =>
    deps.store
      .setStrict(challengeKey(pending.challengeId), 'verified', WHATSAPP_CHALLENGE_TTL_SECONDS)
      .catch((error: unknown) => logger.warn('état du défi WhatsApp non écrit', { error }));

  if (user.phoneVerifiedAt) {
    await markVerified();
    return { kind: 'already-verified', userId: user.id };
  }

  await deps.prisma.user.update({
    where: { id: user.id },
    data: {
      phoneVerifiedAt: (deps.now ?? (() => new Date()))(),
      phoneVerificationCode: null,
      phoneVerificationExpiry: null,
    },
  });
  await markVerified();
  creditContactProof({ prisma: deps.prisma as PrismaClient, engagement: deps.engagement }, user.id, 'profile.phone_verified');
  logger.info(`téléphone vérifié par WhatsApp userId=${user.id}`);
  return { kind: 'verified', userId: user.id };
}
