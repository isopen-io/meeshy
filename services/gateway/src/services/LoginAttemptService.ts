import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { rawCommandNumber } from './engagement/rawCommandNumber';

/**
 * Le verrouillage d'un compte après des tentatives d'authentification ratées.
 *
 * Trois colonnes (`failedLoginAttempts`, `lockedUntil`, `lockedReason`), une
 * erreur typée rendue en 423 (`UserLockedError`), et un job de nuit qui relâche
 * les verrous expirés (`jobs/unlock-accounts.ts`). Ce module est le site UNIQUE
 * qui compte un essai et pose le verrou (#4138).
 *
 * Un essai se RÉSERVE avant la comparaison (`reserveLoginAttempt`) : le plafond
 * vaut aussi pour des essais simultanés. Faux, il pose le verrou au seuil
 * (`recordFailedLoginAttempt`) ; juste, il se REND (`releaseLoginAttempt`).
 *
 * Il ne décide pas de ce qu'on RÉPOND : c'est l'affaire des deux chemins qui
 * l'appellent, et ils n'ont pas le même public (voir `lockIsVisibleTo`).
 */

/** À cet échec, le compte se ferme pour `LOGIN_LOCK_DURATION_MS`. */
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;

/**
 * Au-delà, plus aucune comparaison jusqu'à la fin du verrou. Entre le seuil et
 * ce plafond, la comparaison a encore lieu : le titulaire qui présente le bon
 * mot de passe apprend que son compte est verrouillé, et jusqu'à quand.
 */
export const LOGIN_ATTEMPTS_CEILING = MAX_FAILED_LOGIN_ATTEMPTS * 2;

/**
 * Quinze minutes — assez pour rendre des essais en série sans intérêt, assez
 * peu pour qu'une personne qui s'est trompée cinq fois ne soit pas punie une
 * journée entière. Le verrou de 24 h de `PasswordResetService.lockAccount`
 * répond à un autre abus et garde sa propre durée.
 */
export const LOGIN_LOCK_DURATION_MS = 15 * 60 * 1000;

/** La valeur écrite dans `lockedReason` — le job de déverrouillage la journalise. */
export const LOGIN_LOCK_REASON = 'FAILED_LOGIN';

export type LoginLockState = {
  /** Le compteur après l'écriture. */
  readonly attempts: number;
  /** La fin du verrou s'il tient à cet instant, `null` sinon. */
  readonly lockedUntil: Date | null;
};

type RawCommands = Pick<PrismaClient, '$runCommandRaw'>;

/**
 * Le compte est-il verrouillé à l'instant `now` ?
 *
 * Fonction PURE, nourrie par le `select` de l'appelant. Un `lockedUntil` passé
 * n'est pas un verrou — le job de déverrouillage nettoie la colonne plus tard,
 * mais la connexion ne l'attend pas.
 */
export function isAccountLocked(
  lockedUntil: Date | null | undefined,
  now: Date = new Date()
): boolean {
  return Boolean(lockedUntil && lockedUntil > now);
}

const mongoDate = (date: Date) => ({ $date: date.toISOString() });

/** Une date de commande brute : `{ $date: iso }`, ou `{ $date: { $numberLong } }` hors des années usuelles. */
const dateFrom = (value: unknown): Date | null => {
  if (value === null || value === undefined) return null;
  const written = (value as { $date?: unknown }).$date;
  const date = new Date(typeof written === 'string' ? written : rawCommandNumber(written) ?? Number.NaN);
  if (Number.isNaN(date.getTime())) throw new Error('[LoginAttemptService] `lockedUntil` illisible');
  return date;
};

/**
 * Une seule écriture atomique : la base sérialise, deux essais simultanés
 * obtiennent donc deux rangs différents. Le pipeline répare au passage une
 * colonne absente ou nulle, qu'un `$inc` laisserait nulle pour toujours.
 */
async function writeLock(
  prisma: RawCommands,
  query: Record<string, unknown>,
  update: readonly Record<string, unknown>[],
  now: Date
): Promise<LoginLockState | null> {
  const { value } = await prisma.$runCommandRaw({
    findAndModify: 'User',
    query,
    update,
    new: true,
    fields: { _id: 0, failedLoginAttempts: 1, lockedUntil: 1 }
  } as never) as { readonly value?: { readonly failedLoginAttempts?: unknown; readonly lockedUntil?: unknown } | null };
  if (!value) return null;

  // Supposer 0 ne verrouillerait plus jamais, supposer le seuil verrouillerait
  // tout le monde : on refuse de deviner.
  const attempts = rawCommandNumber(value.failedLoginAttempts);
  if (attempts === null) throw new Error('[LoginAttemptService] `failedLoginAttempts` illisible');

  const lockedUntil = dateFrom(value.lockedUntil);
  return { attempts, lockedUntil: isAccountLocked(lockedUntil, now) ? lockedUntil : null };
}

const HELD = { $ifNull: ['$failedLoginAttempts', 0] };
const lockHoldsAt = (now: Date) => ({ $gt: ['$lockedUntil', mongoDate(now)] });

/** Pose le verrou de connexion si le compteur atteint `threshold`. Un verrou qui tient garde sa fin et sa raison. */
const lockFrom = (threshold: number, now: Date) => {
  const lockEnd = mongoDate(new Date(now.getTime() + LOGIN_LOCK_DURATION_MS));
  const column = (name: string, atLock: unknown) => ({
    $cond: [lockHoldsAt(now), name, { $cond: [{ $gte: ['$failedLoginAttempts', threshold] }, atLock, null] }]
  });
  return { $set: { lockedUntil: column('$lockedUntil', lockEnd), lockedReason: column('$lockedReason', LOGIN_LOCK_REASON) } };
};

/**
 * Réserve un essai AVANT la comparaison.
 *
 * `null` : le plafond est atteint (ou le compte n'existe plus), rien n'est à
 * comparer. Un verrou expiré remet le compteur à zéro. Au plafond sans verrou —
 * dix essais encore en vol, ou un compteur laissé haut — le verrou se pose ici :
 * il a une fin, un compteur seul n'en aurait pas.
 */
export async function reserveLoginAttempt(
  prisma: RawCommands,
  userId: string,
  now: Date = new Date()
): Promise<LoginLockState | null> {
  const lockExpired = { $and: [{ $gt: ['$lockedUntil', null] }, { $lte: ['$lockedUntil', mongoDate(now)] }] };
  const counted = { $cond: [lockExpired, 0, { $min: [HELD, LOGIN_ATTEMPTS_CEILING - 1] }] };

  return writeLock(
    prisma,
    {
      _id: { $oid: userId },
      $nor: [{ failedLoginAttempts: { $gte: LOGIN_ATTEMPTS_CEILING }, lockedUntil: { $gt: mongoDate(now) } }]
    },
    [{ $set: { failedLoginAttempts: { $add: [counted, 1] } } }, lockFrom(LOGIN_ATTEMPTS_CEILING, now)],
    now
  );
}

/**
 * L'essai réservé était faux : au seuil, le compte se ferme.
 *
 * Le verrou se pose UNE fois : un échec de plus ne repousse jamais sa fin.
 *
 * @returns la fin du verrou s'il tient, `null` sinon
 */
export async function recordFailedLoginAttempt(
  prisma: RawCommands,
  userId: string,
  attempt: LoginLockState,
  now: Date = new Date()
): Promise<Date | null> {
  if (attempt.lockedUntil || attempt.attempts < MAX_FAILED_LOGIN_ATTEMPTS) return attempt.lockedUntil;
  const state = await writeLock(prisma, { _id: { $oid: userId } }, [lockFrom(MAX_FAILED_LOGIN_ATTEMPTS, now)], now);
  return state?.lockedUntil ?? null;
}

/**
 * Rend un essai réservé : il était juste, ou il n'a pas eu lieu.
 *
 * Si le compteur repasse sous le seuil, le verrou qu'il avait posé tombe avec
 * lui. Un verrou d'une autre origine reste entier.
 */
export async function releaseLoginAttempt(
  prisma: RawCommands,
  userId: string,
  now: Date = new Date()
): Promise<LoginLockState> {
  const reopened = {
    $and: [
      { $lt: ['$failedLoginAttempts', MAX_FAILED_LOGIN_ATTEMPTS] },
      { $eq: ['$lockedReason', LOGIN_LOCK_REASON] }
    ]
  };
  const unlessReopened = (column: string) => ({ $cond: [reopened, null, column] });

  const state = await writeLock(
    prisma,
    { _id: { $oid: userId } },
    [
      { $set: { failedLoginAttempts: { $max: [{ $subtract: [HELD, 1] }, 0] } } },
      { $set: { lockedUntil: unlessReopened('$lockedUntil'), lockedReason: unlessReopened('$lockedReason') } }
    ],
    now
  );
  return state ?? { attempts: 0, lockedUntil: null };
}

/**
 * Une authentification a abouti : le compteur repart de zéro, et le verrou
 * expiré qui resterait en colonne part avec lui.
 */
export async function clearFailedLoginAttempts(
  prisma: { user: Pick<PrismaClient['user'], 'update'> },
  userId: string
): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { failedLoginAttempts: 0, lockedUntil: null, lockedReason: null },
    select: { id: true }
  });
}

/**
 * À qui le verrou se DIT-il ?
 *
 * Répondre « ce compte est verrouillé » à qui présente un MAUVAIS mot de passe
 * dirait que le compte existe. Le verrou ne se dit donc qu'à qui a PROUVÉ qu'il
 * connaît le mot de passe — la personne qui a besoin de comprendre pourquoi on
 * la refuse. Tout autre essai reçoit toujours la même phrase, comparé ou non.
 */
export function lockIsVisibleTo(passwordWasCorrect: boolean): boolean {
  return passwordWasCorrect;
}
