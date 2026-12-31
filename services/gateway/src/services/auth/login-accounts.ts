import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { UNMATCHED_PASSWORD_HASH, verifyPassword } from '../../utils/password-hash';
import {
  MAX_FAILED_LOGIN_ATTEMPTS,
  recordFailedLoginAttempt,
  releaseLoginAttempt,
  reserveLoginAttempt,
  type LoginLockState,
} from '../LoginAttemptService';
import { AUTH_USER_SELECT } from './auth-user-projection';

/**
 * À QUEL COMPTE MÈNE UNE SAISIE FAITE DE CHIFFRES (#26845).
 *
 * Elle peut être le pseudo d'un compte et le numéro vérifié d'un autre : c'est
 * alors le mot de passe qui tranche, le pseudo d'abord. De tels pseudos ne se
 * choisissent plus (`utils/username-candidates`), ceux qui existent restent.
 *
 * Plusieurs comptes peuvent aussi porter le même numéro : un seul l'a vérifié,
 * les autres continuent de s'ouvrir par lui.
 */

/** La ligne d'une réponse d'authentification, et le mot de passe à confronter (#4138, #4554). */
export const LOGIN_ACCOUNT_SELECT = { ...AUTH_USER_SELECT, password: true } as const;

const findLoginAccount = (prisma: PrismaClient, where: { username: string } | { phoneNumber: string; phoneVerifiedAt: { not: null } }) =>
  prisma.user.findFirst({ where: { ...where, isActive: true }, select: LOGIN_ACCOUNT_SELECT });

type LoginAccount = NonNullable<Awaited<ReturnType<typeof findLoginAccount>>>;

/** Combien d'autres comptes portant le numéro sont essayés, après celui qui l'a vérifié. */
const OTHER_CARRIERS_TRIED = 3;

/**
 * Les comptes désignés, dans l'ordre où ils s'ouvrent : celui dont c'est le
 * pseudo, celui qui a vérifié le numéro, puis ceux qui le portent sans l'avoir
 * vérifié, les plus anciens d'abord. `found` n'est jamais écarté.
 */
export async function accountsNamedByNumber(
  prisma: PrismaClient,
  typed: string,
  phoneNumber: string,
  found: LoginAccount
): Promise<readonly LoginAccount[]> {
  const [named, holder, carriers] = await Promise.all([
    found.username.toLowerCase() === typed ? found : findLoginAccount(prisma, { username: typed }),
    findLoginAccount(prisma, { phoneNumber, phoneVerifiedAt: { not: null } }),
    prisma.user.findMany({
      where: { phoneNumber, isActive: true },
      orderBy: { createdAt: 'asc' },
      take: OTHER_CARRIERS_TRIED + 1,
      select: LOGIN_ACCOUNT_SELECT,
    }),
  ]);
  const others = carriers.filter(({ id }) => id !== holder?.id).slice(0, OTHER_CARRIERS_TRIED);
  const accounts = [named, holder, ...others, found].filter((account): account is LoginAccount => Boolean(account));
  return accounts.filter(({ id }, rank) => accounts.findIndex((account) => account.id === id) === rank);
}

type PasswordTrial<Account> = {
  readonly opened: Account | null;
  /** L'état du compte ouvert ; sur un refus, celui d'un compte que ses échecs ferment, s'il y en a un. */
  readonly lock: LoginLockState;
};

const NO_LOCK: LoginLockState = { attempts: 0, lockedUntil: null };

/**
 * Essaie le mot de passe sur chaque compte, et rend celui qu'il ouvre.
 *
 * Chaque essai se réserve sur son compte AVANT la comparaison : le plafond vaut
 * aussi pour des essais simultanés, et au plafond un compte n'est plus comparé.
 * Les comparaisons partent ensemble, pour qu'un refus dure autant avec deux
 * comptes qu'avec un seul. Quand aucun compte n'est comparé (la saisie n'en
 * désigne pas, ou tous sont au plafond), UNE comparaison sans compte a lieu à la
 * place (#26875).
 *
 * Le premier compte juste, sans verrou et SOUS le seuil s'ouvre. Il n'en ferme
 * aucun autre : ceux essayés avant lui gardent leur essai compté tant qu'il
 * reste sous ce seuil, les autres essais se rendent, ils n'ont pas eu lieu.
 *
 * Sans lui, le premier compte juste et sans verrou s'ouvre AU seuil comme s'il
 * était désigné seul, et l'essai compte comme un échec sur tous les autres. Un
 * compte fermé ne passe donc devant aucun autre (#26875) : il n'est rendu que
 * si le mot de passe n'ouvre que des comptes fermés.
 */
export async function openWithPassword<Account extends { readonly id: string; readonly password: string | null }>(
  prisma: PrismaClient,
  accounts: readonly Account[],
  password: string
): Promise<PasswordTrial<Account>> {
  const trials = await Promise.all(accounts.map(async (account) => {
    const attempt = await reserveLoginAttempt(prisma, account.id);
    return {
      account,
      attempt,
      atThreshold: attempt !== null && attempt.attempts >= MAX_FAILED_LOGIN_ATTEMPTS,
      locked: Boolean(attempt?.lockedUntil),
      matches: attempt !== null && await verifyPassword(password, account.password),
    };
  }));
  if (trials.every(({ attempt }) => attempt === null)) await verifyPassword(password, UNMATCHED_PASSWORD_HASH);

  const underThreshold = trials.findIndex(({ matches, locked, atThreshold }) => matches && !locked && !atThreshold);
  const unlocked = trials.findIndex(({ matches, locked }) => matches && !locked);
  const right = trials.findIndex(({ matches }) => matches);
  const first = [underThreshold, unlocked, right].find((rank) => rank !== -1) ?? -1;

  const settled = await Promise.all(trials.map(async ({ account, attempt, atThreshold }, rank) => {
    if (!attempt) return null;
    if (rank === first) return releaseLoginAttempt(prisma, account.id);
    if (underThreshold !== -1) return rank > first || atThreshold ? releaseLoginAttempt(prisma, account.id) : attempt;
    return { ...attempt, lockedUntil: await recordFailedLoginAttempt(prisma, account.id, attempt) };
  }));

  if (first === -1) return { opened: null, lock: settled.find((state) => state?.lockedUntil) ?? NO_LOCK };
  return { opened: trials[first].account, lock: settled[first] ?? NO_LOCK };
}
