import type { FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { numberTypedByTeam, teamContactChanges } from '../../services/admin/team-contact-change';
import { normalizeEmail } from '../../utils/normalize';
import { sendError } from '../../utils/response';

/**
 * SUR SON PROPRE COMPTE, un membre de l'équipe suit la règle de tout le monde
 * (#26844) : un contact, une preuve, le second facteur et la fermeture du compte
 * passent par les réglages, qui demandent ce qu'ils demandent à chacun. La console
 * ne les écrit que pour quelqu'un d'autre.
 *
 * Pour un contact, la valeur décide, jamais la présence du champ : la console
 * renvoie la fiche entière. Inchangé, il est accepté et n'est pas réécrit
 * (`withoutOwnContacts`) : ce que la personne change au même moment dans ses
 * réglages reste.
 */
export const OWN_ACCOUNT_CODE = 'OWN_ACCOUNT_USE_SETTINGS';

export function withoutOwnContacts<T extends object>(profile: T): Omit<T, 'email' | 'phoneNumber' | 'phoneCountryCode'> {
  const { email: _email, phoneNumber: _phoneNumber, phoneCountryCode: _country, ...rest } = profile as T & Record<'email' | 'phoneNumber' | 'phoneCountryCode', unknown>;
  return rest;
}

const SETTINGS_ONLY = ['emailVerified', 'phoneVerified', 'ageVerified', 'twoFactorEnabled', 'unlock'] as const;

type Written = Readonly<Record<string, unknown>>;

const textOrNull = (value: unknown): string | null | undefined => {
  if (typeof value === 'string') return value;
  return value === null ? null : undefined;
};

const sameCase = (country: string | null | undefined): string => (country ?? '').trim().toUpperCase();

async function changesOwnCountry(store: Pick<PrismaClient, 'user'>, accountId: string, country: string | null | undefined): Promise<boolean> {
  if (country === undefined) return false;
  const current = await store.user.findUnique({ where: { id: accountId }, select: { phoneCountryCode: true } });
  return sameCase(country) !== sameCase(current?.phoneCountryCode);
}

async function changesOwnContact(store: Pick<PrismaClient, 'user'>, accountId: string, written: Written): Promise<boolean> {
  if (await changesOwnCountry(store, accountId, textOrNull(written.phoneCountryCode))) return true;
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
  const reservedToSettings = written.isActive === false
    || SETTINGS_ONLY.some((field) => written[field] !== undefined)
    || (await changesOwnContact(store, accountId, written));
  if (!reservedToSettings) return false;
  sendError(reply, 403, 'Own account: use your settings', {
    code: OWN_ACCOUNT_CODE,
    message: 'Sur votre propre compte, ce changement se fait dans vos réglages.',
  });
  return true;
}
