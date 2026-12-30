/**
 * Code de parrainage INTRINSÈQUE au compte (#3690) — distinct d'un
 * `AffiliateToken`, qui nomme une campagne créée EXPLICITEMENT par un
 * utilisateur. Ici, chaque compte a le sien, généré PARESSEUSEMENT au premier
 * accès plutôt que par une migration de rétro-remplissage : un seul chemin de
 * génération sert les comptes anciens et les comptes neufs.
 *
 * Réutilise la loi de génération d'identifiant public partagée
 * (`utils/public-identifier.ts` — CSPRNG, escalade anti-collision) plutôt que
 * d'en réécrire une : c'est le même besoin que le jeton d'affiliation et le
 * lien de partage.
 *
 * Le code INVITE (#6585) : il s'ouvre comme un jeton d'affiliation du même
 * texte, si bien que la validation, la visite, l'inscription et l'aperçu d'un
 * lien le lisent par leur seule et même lecture. Ce jeton n'est pas une campagne
 * de son propriétaire : `CAMPAIGN_TOKENS_ONLY` l'écarte de ses listes.
 */
import { createHash } from 'node:crypto';

import { unsetOrNull, type UnsetOrNull } from '../utils/prisma-unset';
import { generateUniquePublicIdentifier } from '../utils/public-identifier';

/** Préfixe de famille — distingue un code de parrainage d'un jeton d'affiliation (`aff_`) à l'œil. */
export const REFERRAL_CODE_PREFIX = 'ref_';

/** Les jetons qu'une personne a créés, sans celui de son code de parrainage. */
export const CAMPAIGN_TOKENS_ONLY = { NOT: { token: { startsWith: REFERRAL_CODE_PREFIX } } } as const;

type ReferralCodePrisma = {
  user: {
    findUnique: (args: {
      where: { id?: string; referralCode?: string };
      select?: { referralCode?: boolean; id?: boolean };
    }) => Promise<{ id?: string; referralCode?: string | null } | null>;
    updateMany: (args: {
      where: { id: string } & UnsetOrNull<'referralCode'>;
      data: { referralCode: string };
    }) => Promise<{ count: number }>;
  };
  affiliateToken: {
    findUnique: (args: { where: { token: string }; select: { createdBy: true } }) => Promise<{ createdBy: string } | null>;
    create: (args: { data: { id: string; token: string; name: string; createdBy: string }; select: { createdBy: true } }) => Promise<{ createdBy: string }>;
  };
};

/** L'`_id` de l'invitation d'un code : une empreinte du code, pour que la base refuse la seconde de deux écritures simultanées. */
const invitationIdOf = (code: string): string => createHash('sha256').update(`referral-invitation:${code}`).digest('hex').slice(0, 24);

/** Ouvre l'invitation d'un code. Deux lectures simultanées n'en ouvrent qu'une : la seconde relit celle de la première. */
async function openInvitation(prisma: ReferralCodePrisma, userId: string, code: string): Promise<string> {
  const read = () => prisma.affiliateToken.findUnique({ where: { token: code }, select: { createdBy: true } });
  const invitation = await read()
    ?? await prisma.affiliateToken.create({ data: { id: invitationIdOf(code), token: code, name: code, createdBy: userId }, select: { createdBy: true } })
      .catch(async (error: unknown) => {
        const opened = await read();
        if (!opened) throw error;
        return opened;
      });
  if (invitation.createdBy !== userId) throw new Error(`ensureReferralCode: code held by another account (${userId})`);
  return code;
}

/**
 * Rend le code de parrainage du compte, le générant s'il n'en a pas encore.
 * Idempotent : un appel répété sur le même compte rend toujours le MÊME code,
 * deux premiers appels simultanés compris — la base garde le premier écrit, et
 * chacun rend ce qu'elle a gardé.
 */
export async function ensureReferralCode(prisma: ReferralCodePrisma, userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (!user) {
    throw new Error(`ensureReferralCode: unknown user (${userId})`);
  }
  if (user.referralCode) return openInvitation(prisma, userId, user.referralCode);

  const code = await generateUniquePublicIdentifier({
    prefix: REFERRAL_CODE_PREFIX,
    label: 'code de parrainage',
    isTaken: async (candidate) => {
      const [holder, invitation] = await Promise.all([
        prisma.user.findUnique({ where: { referralCode: candidate }, select: { id: true } }),
        prisma.affiliateToken.findUnique({ where: { token: candidate }, select: { createdBy: true } }),
      ]);
      return holder !== null || invitation !== null;
    },
  });

  await prisma.user.updateMany({
    where: { id: userId, ...unsetOrNull('referralCode') },
    data: { referralCode: code },
  });
  const stored = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (!stored?.referralCode) {
    throw new Error(`ensureReferralCode: code not stored (${userId})`);
  }
  return openInvitation(prisma, userId, stored.referralCode);
}
