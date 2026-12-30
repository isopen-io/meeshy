import type { FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { numberTypedByTeam, teamContactChanges } from '../../services/admin/team-contact-change';
import { normalizeEmail } from '../../utils/normalize';
import { sendError } from '../../utils/response';

/**
 * SUR SON PROPRE COMPTE, un membre de l'équipe suit la règle de tout le monde
 * (#26844) : un contact, une preuve et le second facteur se changent dans les
 * réglages, qui demandent ce qu'ils demandent à chacun. La console ne les écrit
 * que pour quelqu'un d'autre.
 *
 * La valeur décide, jamais la présence du champ : la console renvoie la fiche
 * entière, et des contacts inchangés s'y enregistrent.
 */
export const OWN_ACCOUNT_CODE = 'OWN_ACCOUNT_USE_SETTINGS';

const PROOFS = ['emailVerified', 'phoneVerified', 'ageVerified'] as const;

type Written = Readonly<Record<string, unknown>>;

const textOrNull = (value: unknown): string | null | undefined => (typeof value === 'string' || value === null ? value : undefined);

async function changesOwnContact(store: Pick<PrismaClient, 'user'>, accountId: string, written: Written): Promise<boolean> {
  const { phoneNumber } = await numberTypedByTeam(store, accountId, {
    phoneNumber: textOrNull(written.phoneNumber),
    phoneCountryCode: textOrNull(written.phoneCountryCode),
  });
  const email = typeof written.email === 'string' ? normalizeEmail(written.email) : undefined;
  const { email: emailChange, phone: phoneChange } = await teamContactChanges(store, accountId, { email, phoneNumber });
  return Boolean(emailChange || phoneChange);
}

/** Vrai quand le geste est refusé : la réponse est alors partie, et rien n'est écrit. */
export async function refusedOnOwnAccount(
  reply: FastifyReply,
  store: Pick<PrismaClient, 'user'>,
  { actorId, accountId, written }: { readonly actorId: string; readonly accountId: string; readonly written: Written },
): Promise<boolean> {
  if (actorId !== accountId) return false;
  const reservedToSettings = written.twoFactorEnabled === false
    || PROOFS.some((proof) => written[proof] !== undefined)
    || (await changesOwnContact(store, accountId, written));
  if (!reservedToSettings) return false;
  sendError(reply, 403, 'Own account: use your settings', {
    code: OWN_ACCOUNT_CODE,
    message: 'Sur votre propre compte, changez votre adresse e-mail, votre numéro et votre double authentification dans vos réglages.',
  });
  return true;
}
