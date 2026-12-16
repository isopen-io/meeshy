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
 * message au défi. Le défi ne se valide donc que si `+<from>` EST le numéro du
 * compte, et seulement si ce numéro est lui-même en E.164 : comparer des CHIFFRES
 * laisserait un numéro national stocké sans indicatif (création par un admin,
 * compte migré) se faire vérifier par le titulaire d'un numéro étranger qui a les
 * mêmes chiffres. Rien n'est retiré d'un identifiant authentifié.
 *
 * **Le défi appartient à une SESSION** : le compte et son numéro viennent du
 * jeton, jamais d'un corps. Sans quoi la création serait un oracle d'appartenance
 * silencieux (rien ne part, contrairement au SMS), et n'importe qui pourrait
 * rattacher un défi au compte d'autrui puis faire envoyer le message au titulaire.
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
import { unsetOrNull } from '../../utils/prisma-unset';
import { creditContactProof, type ContactProofRecorder } from './contact-proof-engagement';

const logger = enhancedLogger.child({ module: 'WhatsAppVerification' });

export const WHATSAPP_CHALLENGE_TTL_SECONDS = 600;
/** Défis qu'un compte peut ouvrir par fenêtre de dix minutes : chacun pose deux clés partagées. */
export const WHATSAPP_CHALLENGES_PER_WINDOW = 5;
/** Le verrou d'un numéro le temps d'UNE confirmation : bien plus que ses trois lectures, bien moins qu'une relivraison. */
const NUMBER_LOCK_SECONDS = 30;

/** Sans I ni O, sans 0 ni 1 : rien à confondre si l'utilisateur retouche le texte. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_IN_TEXT = /MEESHY-([A-HJ-NP-Z2-9]{8})(?![A-Z0-9])/;
const CHALLENGE_ID = /^[0-9a-f]{32}$/;
const E164 = /^\+\d{8,15}$/;
const WA_ID = /^\d{8,15}$/;
const MIN_SECRET_LENGTH = 16;

export type WhatsAppVerificationConfig = {
  /** Le numéro WhatsApp Business de Meeshy, en chiffres E.164 sans `+`. */
  readonly businessNumber: string;
  /** Le secret de l'application Meta : il signe chaque appel du webhook. */
  readonly appSecret: string;
  /** Le jeton que Meta renvoie à l'abonnement du webhook. */
  readonly verifyToken: string;
};

export type ChallengeStore = Pick<CacheStore, 'getStrict' | 'setStrict' | 'setnxStrict' | 'advanceStrict' | 'del'>;
export type WhatsAppVerificationStore = Pick<PrismaClient, 'user'>;

export type ChallengeCreation =
  | { readonly kind: 'created'; readonly challengeId: string; readonly link: string; readonly expiresAt: Date }
  | {
      readonly kind: 'refused';
      readonly reason: 'no-phone' | 'not-e164' | 'already-verified' | 'verified-elsewhere' | 'too-many';
    }
  | { readonly kind: 'unavailable' };

export type ChallengeConfirmation =
  | { readonly kind: 'verified'; readonly userId: string }
  | { readonly kind: 'already-verified'; readonly userId: string }
  | {
      readonly kind: 'ignored';
      readonly reason: 'no-code' | 'unknown-code' | 'sender-mismatch' | 'account-changed' | 'verified-elsewhere';
    };

/** `failed` : le message est arrivé du bon numéro, mais le compte ne pouvait plus être vérifié (numéro changé, vérifié ailleurs). */
export type ChallengeStatus = 'pending' | 'verified' | 'failed' | 'expired';

export type InboundVerificationMessage = { readonly from: string; readonly text: string };

/** Le magasin partagé n'a pas répondu : le webhook doit répondre 500 pour que Meta relivre. */
export class WhatsAppChallengeStoreUnavailable extends Error {
  constructor() {
    super('whatsapp challenge store unavailable');
    this.name = 'WhatsAppChallengeStoreUnavailable';
  }
}

/** Ni clé, ni arguments de commande : une erreur Redis porterait le code et le numéro. */
const errorSummary = (error: unknown) =>
  error instanceof Error ? { name: error.name, message: error.message.slice(0, 120) } : { name: typeof error };

const digitsOf = (value: string | null | undefined): string => (value ?? '').replace(/\D/g, '');

const codeKey = (code: string) => `whatsapp-verification:code:${code}`;
const issuedKey = (userId: string) => `whatsapp-verification:issued:${userId}`;
const numberLockKey = (phoneNumber: string) => `whatsapp-verification:lock:${phoneNumber}`;
const challengeKey = (challengeId: string) => `whatsapp-verification:challenge:${challengeId}`;

const pendingChallengeSchema = z.object({
  challengeId: z.string().regex(CHALLENGE_ID),
  userId: z.string().min(1),
  phoneNumber: z.string().regex(E164),
});

export function whatsappVerificationConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WhatsAppVerificationConfig | null {
  const businessNumber = digitsOf(env.WHATSAPP_VERIFICATION_NUMBER);
  const appSecret = env.WHATSAPP_APP_SECRET?.trim() ?? '';
  const verifyToken = env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? '';
  if (!WA_ID.test(businessNumber)) return null;
  if (appSecret.length < MIN_SECRET_LENGTH || verifyToken.length < MIN_SECRET_LENGTH) return null;
  return { businessNumber, appSecret, verifyToken };
}

const randomCode = (): string => {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
};

const verificationLink = (businessNumber: string, code: string): string =>
  `https://wa.me/${businessNumber}?text=${encodeURIComponent(`MEESHY-${code} ✅`)}`;

/** Un AUTRE compte actif porte-t-il déjà ce numéro vérifié ? Deux titulaires vérifiés rendraient le transfert et la réinitialisation arbitraires. */
const verifiedElsewhere = async (prisma: WhatsAppVerificationStore, userId: string, phoneNumber: string) =>
  (await prisma.user.findFirst({
    where: { phoneNumber, phoneVerifiedAt: { not: null }, isActive: true, id: { not: userId } },
    select: { id: true },
  })) !== null;

export async function createWhatsAppChallenge(
  deps: {
    readonly prisma: WhatsAppVerificationStore;
    readonly store: ChallengeStore;
    readonly config: WhatsAppVerificationConfig;
    readonly now?: () => Date;
  },
  userId: string,
): Promise<ChallengeCreation> {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, phoneNumber: true, phoneVerifiedAt: true, isActive: true },
  });
  if (!user || !user.isActive || !user.phoneNumber) return { kind: 'refused', reason: 'no-phone' };
  if (!E164.test(user.phoneNumber)) return { kind: 'refused', reason: 'not-e164' };
  if (user.phoneVerifiedAt) return { kind: 'refused', reason: 'already-verified' };
  if (await verifiedElsewhere(deps.prisma, user.id, user.phoneNumber)) {
    return { kind: 'refused', reason: 'verified-elsewhere' };
  }

  const code = randomCode();
  const challengeId = crypto.randomBytes(16).toString('hex');
  const pending = JSON.stringify({ challengeId, userId: user.id, phoneNumber: user.phoneNumber });
  try {
    const issued = Number.parseInt((await deps.store.getStrict(issuedKey(user.id))) ?? '0', 10) || 0;
    if (issued >= WHATSAPP_CHALLENGES_PER_WINDOW) return { kind: 'refused', reason: 'too-many' };
    await deps.store.setStrict(issuedKey(user.id), String(issued + 1), WHATSAPP_CHALLENGE_TTL_SECONDS);
    if (!(await deps.store.setnxStrict(codeKey(code), pending, WHATSAPP_CHALLENGE_TTL_SECONDS))) {
      return { kind: 'unavailable' };
    }
    await deps.store.setStrict(challengeKey(challengeId), 'pending', WHATSAPP_CHALLENGE_TTL_SECONDS);
  } catch (error) {
    logger.warn('défi WhatsApp non enregistré — le client garde le SMS', { error: errorSummary(error) });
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
    if (state === 'verified' || state === 'failed' || state === 'pending') return state;
    return 'expired';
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

const changeSchema = z.object({
  field: z.literal('messages'),
  value: z.object({
    metadata: z.object({ display_phone_number: z.string() }),
    messages: z.array(z.unknown()),
  }),
});

const textMessageSchema = z.object({
  from: z.string().regex(WA_ID),
  type: z.literal('text'),
  text: z.object({ body: z.string() }),
});

const arrayAt = (value: unknown, key: string): readonly unknown[] => {
  const field = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  return Array.isArray(field) ? field : [];
};

/**
 * Les messages TEXTE reçus sur le numéro de vérification de Meeshy. Chaque
 * élément se juge SEUL : un message sans `from` (expéditeur à nom d'utilisateur)
 * ou une `entry` d'une autre forme est écarté sans emporter le reste du lot. Une
 * même application Meta peut porter plusieurs numéros : un message arrivé sur
 * un autre ne vérifie rien.
 */
export function inboundVerificationMessages(
  payload: unknown,
  config: WhatsAppVerificationConfig,
): readonly InboundVerificationMessage[] {
  const isWhatsApp =
    typeof payload === 'object' && payload !== null && (payload as { object?: unknown }).object === 'whatsapp_business_account';
  if (!isWhatsApp) return [];
  return arrayAt(payload, 'entry')
    .flatMap((entry) => arrayAt(entry, 'changes'))
    .flatMap((change) => {
      const parsed = changeSchema.safeParse(change);
      if (!parsed.success) return [];
      if (digitsOf(parsed.data.value.metadata.display_phone_number) !== config.businessNumber) return [];
      return parsed.data.value.messages;
    })
    .flatMap((message) => {
      const parsed = textMessageSchema.safeParse(message);
      return parsed.success ? [{ from: parsed.data.from, text: parsed.data.text.body }] : [];
    });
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

const unavailable = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    logger.warn('magasin des défis WhatsApp muet', { error: errorSummary(error) });
    throw new WhatsAppChallengeStoreUnavailable();
  }
};

/**
 * LÈVE `WhatsAppChallengeStoreUnavailable` quand le magasin partagé ne répond
 * pas, et toute erreur de la base : dans les deux cas le code n'est pas
 * consommé (ou il est rendu), et le webhook répond 500 pour que Meta relivre.
 */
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

  const read = await unavailable(() => readPendingChallenge(deps.store, code));
  if (!read) return { kind: 'ignored', reason: 'unknown-code' };
  const pending = read.challenge;
  if (!WA_ID.test(message.from) || `+${message.from}` !== pending.phoneNumber) {
    return { kind: 'ignored', reason: 'sender-mismatch' };
  }

  // Deux comptes peuvent porter le même numéro non vérifié : « vérifié ailleurs ? »
  // puis l'écriture ne sont pas atomiques. Le verrou du NUMÉRO les sérialise ; une
  // confirmation qui ne l'obtient pas lève, et Meta la relivre.
  const locked = await unavailable(() =>
    deps.store.setnxStrict(numberLockKey(pending.phoneNumber), '1', NUMBER_LOCK_SECONDS),
  );
  if (!locked) throw new WhatsAppChallengeStoreUnavailable();

  try {
    // Meta relivre un webhook resté sans 200 : deux livraisons du même message
    // arrivent parfois ensemble. Seule celle qui fait passer le code à « consommé »
    // continue — un `del` laisserait les deux lire puis valider.
    const won = await unavailable(() =>
      deps.store.advanceStrict(codeKey(code), read.raw, CONSUMED, WHATSAPP_CHALLENGE_TTL_SECONDS),
    );
    if (!won) return { kind: 'ignored', reason: 'unknown-code' };

    try {
      return await applyVerification(deps, pending);
    } catch (error) {
      // La base n'a pas pris l'écriture : le code redevient utilisable, et l'appelant
      // répond 500 pour que Meta relivre le message.
      await deps.store
        .advanceStrict(codeKey(code), CONSUMED, read.raw, WHATSAPP_CHALLENGE_TTL_SECONDS)
        .catch((restoreError: unknown) =>
          logger.warn('code WhatsApp non rendu après échec', { error: errorSummary(restoreError) }),
        );
      throw error;
    }
  } finally {
    await deps.store
      .del(numberLockKey(pending.phoneNumber))
      .catch((error: unknown) => logger.warn('verrou de numéro non levé', { error: errorSummary(error) }));
  }
}

async function applyVerification(
  deps: Parameters<typeof confirmWhatsAppChallenge>[0],
  pending: z.infer<typeof pendingChallengeSchema>,
): Promise<ChallengeConfirmation> {
  const settle = (state: 'verified' | 'failed') =>
    deps.store
      .setStrict(challengeKey(pending.challengeId), state, WHATSAPP_CHALLENGE_TTL_SECONDS)
      .catch((error: unknown) => logger.warn('état du défi WhatsApp non écrit', { error: errorSummary(error) }));
  const markVerified = () => settle('verified');

  if (await verifiedElsewhere(deps.prisma, pending.userId, pending.phoneNumber)) {
    await settle('failed');
    return { kind: 'ignored', reason: 'verified-elsewhere' };
  }

  // L'écriture ne vaut que pour le compte TEL QU'IL ÉTAIT au défi : même numéro,
  // actif, pas encore vérifié. Un numéro changé entre-temps ne se vérifie pas, et
  // de deux défis du même compte confirmés ensemble, un seul écrit — donc un seul
  // crédite et annonce. `phoneVerifiedAt` peut être ABSENT (compte créé par un
  // admin) : sur MongoDB, `{ phoneVerifiedAt: null }` ne trouverait pas ce compte.
  const written = await deps.prisma.user.updateMany({
    where: { id: pending.userId, phoneNumber: pending.phoneNumber, isActive: true, ...unsetOrNull('phoneVerifiedAt') },
    data: {
      phoneVerifiedAt: (deps.now ?? (() => new Date()))(),
      phoneVerificationCode: null,
      phoneVerificationExpiry: null,
    },
  });

  if (written.count === 1) {
    await markVerified();
    creditContactProof({ prisma: deps.prisma as PrismaClient, engagement: deps.engagement }, pending.userId, 'profile.phone_verified');
    logger.info(`téléphone vérifié par WhatsApp userId=${pending.userId}`);
    return { kind: 'verified', userId: pending.userId };
  }

  const current = await deps.prisma.user.findUnique({
    where: { id: pending.userId },
    select: { phoneNumber: true, phoneVerifiedAt: true, isActive: true },
  });
  if (current?.isActive && current.phoneNumber === pending.phoneNumber && current.phoneVerifiedAt) {
    await markVerified();
    return { kind: 'already-verified', userId: pending.userId };
  }
  await settle('failed');
  return { kind: 'ignored', reason: 'account-changed' };
}
