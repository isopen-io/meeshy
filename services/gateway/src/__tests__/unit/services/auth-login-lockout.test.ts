/**
 * Cinq mots de passe faux ferment le compte, et le sixième ESSAI JUSTE est refusé (#4138).
 *
 * `AuthService.authenticate` faisait `findFirst` + `bcrypt.compare` et rendait
 * `null` — sans jamais rien compter. Les colonnes du verrou existaient déjà, le
 * handler global savait déjà rendre 423, le job nocturne savait déjà relâcher :
 * il ne manquait que la MAIN qui arme. Et l'étape du second facteur, elle,
 * n'avait ni limiteur ni compteur, ce qui rendait les CODES DE SECOURS —
 * qui ne tournent pas et n'expirent jamais — attaquables sans fin.
 *
 * Ces témoins portent sur le COMPORTEMENT observable de la connexion, pas sur
 * le module de comptage (testé à part) : ce sont deux affirmations distinctes,
 * et c'est le CÂBLAGE qui manquait.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// `utils/password-hash` est le SITE UNIQUE du hachage depuis #5216 : c'est lui
// qu'on double, et non `bcryptjs`, que le module n'atteint que si le binaire
// natif manque.
const mockCompare = jest.fn() as jest.Mock<any>;
jest.mock('../../../utils/password-hash', () => ({
  ...(jest.requireActual('../../../utils/password-hash') as Record<string, unknown>),
  verifyPassword: (...a: any[]) => mockCompare(...a),
  hashPassword: jest.fn(async () => 'hashed'),
}));

jest.mock('../../../services/SessionService', () => ({
  generateSessionToken: () => 'session-token',
  createSession: jest.fn(async () => ({ id: 'sess-1', isTrusted: false })),
  initSessionService: jest.fn(),
}));

jest.mock('../../../services/EmailService', () => ({
  EmailService: jest.fn().mockImplementation(() => ({
    sendEmailVerification: jest.fn(async () => undefined),
  })),
}));

import speakeasy from 'speakeasy';
import { AuthService } from '../../../services/AuthService';
import { PasswordNotSetError, UserLockedError } from '../../../errors/custom-errors';
import { LOGIN_ATTEMPTS_CEILING, MAX_FAILED_LOGIN_ATTEMPTS } from '../../../services/LoginAttemptService';
import { UNMATCHED_PASSWORD_HASH } from '../../../utils/password-hash';
import { runLoginAttemptCommand } from '../../helpers/login-attempt-store';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const USER_ID = '507f1f77bcf86cd799439011';

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    username: 'cible',
    email: 'cible@example.com',
    password: 'hash-du-vrai-mot-de-passe',
    phoneNumber: null,
    firstName: 'C',
    lastName: 'Ible',
    displayName: 'Cible',
    avatar: null,
    bio: '',
    systemLanguage: 'fr',
    regionalLanguage: 'fr',
    customDestinationLanguage: null,
    role: 'USER',
    isActive: true,
    isOnline: false,
    lastActiveAt: new Date(),
    twoFactorEnabledAt: null,
    twoFactorSecret: null,
    twoFactorBackupCodes: [],
    lastLoginIp: null,
    lastLoginLocation: null,
    lastLoginDevice: null,
    timezone: null,
    emailVerifiedAt: new Date(),
    phoneVerifiedAt: null,
    pendingEmail: null,
    pendingPhoneNumber: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    failedLoginAttempts: 0,
    lockedUntil: null,
    lockedReason: null,
    ...overrides,
  };
}

/** Une base qui tient VRAIMENT l'état du compte entre deux tentatives. */
function makePrisma(etatInitial: Record<string, unknown> = {}) {
  let etat = makeUser(etatInitial);

  const update = jest.fn(async (args: { data: Record<string, any> }) => {
    for (const [champ, valeur] of Object.entries(args.data)) {
      if (valeur && typeof valeur === 'object' && 'increment' in valeur) {
        etat = { ...etat, [champ]: (etat as any)[champ] + valeur.increment };
      } else {
        etat = { ...etat, [champ]: valeur };
      }
    }
    return etat;
  });

  const runCommand = jest.fn(async (command: unknown) => runLoginAttemptCommand(etat, command));

  return {
    prisma: {
      $runCommandRaw: runCommand,
      user: {
        findFirst: jest.fn(async () => ({ ...etat })),
        update,
        updateMany: jest.fn(async (args: { where: MongoDocument; data: Record<string, any> }) => {
          if (!matchesMongoWhere(etat as MongoDocument, args.where)) return { count: 0 };
          await update({ data: args.data });
          return { count: 1 };
        }),
      },
    } as never,
    update,
    runCommand,
    etat: () => etat,
  };
}

function makeService(prisma: never) {
  return new AuthService(prisma, 'secret-de-test');
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('AuthService.authenticate — l’échec est compté', () => {
  it('incrémente le compteur à chaque mot de passe faux', async () => {
    const { prisma, etat } = makePrisma();
    mockCompare.mockResolvedValue(false);
    const svc = makeService(prisma);

    await svc.authenticate({ username: 'cible', password: 'faux' });
    expect(etat().failedLoginAttempts).toBe(1);

    await svc.authenticate({ username: 'cible', password: 'encore-faux' });
    expect(etat().failedLoginAttempts).toBe(2);
  });

  it('ferme le compte au seuil, en posant une date de fin', async () => {
    const { prisma, etat } = makePrisma();
    mockCompare.mockResolvedValue(false);
    const svc = makeService(prisma);

    for (let i = 0; i < MAX_FAILED_LOGIN_ATTEMPTS; i++) {
      await svc.authenticate({ username: 'cible', password: 'faux' });
    }

    expect(etat().failedLoginAttempts).toBe(MAX_FAILED_LOGIN_ATTEMPTS);
    expect(etat().lockedUntil).toBeInstanceOf(Date);
    expect((etat().lockedUntil as Date).getTime()).toBeGreaterThan(Date.now());
  });

  it('refuse le BON mot de passe tant que le verrou tient', async () => {
    const { prisma } = makePrisma({
      lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
      failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS,
    });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);

    // C'est l'affirmation centrale : le verrou tient contre un mot de passe
    // VALIDE. Un verrou qui ne retiendrait que les mauvais essais ne
    // retiendrait rien du tout.
    await expect(
      svc.authenticate({ username: 'cible', password: 'le-vrai' })
    ).rejects.toBeInstanceOf(UserLockedError);
  });

  it('se TAIT devant un mauvais mot de passe — le verrou n’est pas un oracle d’existence', async () => {
    const { prisma } = makePrisma({
      lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
      failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS,
    });
    mockCompare.mockResolvedValue(false);
    const svc = makeService(prisma);

    // Même réponse que pour un compte INEXISTANT : `null`. Distinguer les deux
    // suffirait à énumérer les comptes du service.
    await expect(
      svc.authenticate({ username: 'cible', password: 'faux' })
    ).resolves.toBeNull();
  });

  it('laisse passer une fois le verrou EXPIRÉ, sans attendre le job de déverrouillage', async () => {
    const { prisma } = makePrisma({
      lockedUntil: new Date(Date.now() - 1000),
      failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS,
    });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);

    const res = await svc.authenticate({ username: 'cible', password: 'le-vrai' });

    expect(res).not.toBeNull();
  });

  it('efface l’ardoise après une connexion réussie', async () => {
    const { prisma, etat } = makePrisma({ failedLoginAttempts: 3 });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);

    await svc.authenticate({ username: 'cible', password: 'le-vrai' });

    expect(etat().failedLoginAttempts).toBe(0);
    expect(etat().lockedUntil).toBeNull();
  });
});

describe('AuthService.authenticate — l’essai se réserve avant la comparaison', () => {
  const FAUX = 'faux';
  /** Compare comme le vrai hachage : plus tard, et selon ce qui est présenté. */
  const comparer = () => mockCompare.mockImplementation(async (saisie: string) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return saisie === 'le-vrai';
  });
  const epuiser = async (svc: AuthService, essais: number) => {
    for (let n = 0; n < essais; n += 1) await svc.authenticate({ username: 'cible', password: FAUX });
  };

  const comparaisonsAvecLeCompte = () => mockCompare.mock.calls.filter(([, empreinte]) => empreinte === makeUser().password);

  it('trente essais ensemble : dix comparaisons avec le compte, pas une de plus', async () => {
    const { prisma, etat } = makePrisma();
    comparer();
    const svc = makeService(prisma);

    const issues = await Promise.all(Array.from({ length: 30 }, () => svc.authenticate({ username: 'cible', password: FAUX })));

    expect(issues.every((issue) => issue === null)).toBe(true);
    expect(comparaisonsAvecLeCompte()).toHaveLength(LOGIN_ATTEMPTS_CEILING);
    expect(mockCompare).toHaveBeenCalledTimes(30);
    expect(etat().failedLoginAttempts).toBe(LOGIN_ATTEMPTS_CEILING);
  });

  it('au plafond, le bon mot de passe reçoit la réponse d’un mauvais, sans être comparé au compte', async () => {
    const { prisma } = makePrisma();
    comparer();
    const svc = makeService(prisma);
    await epuiser(svc, LOGIN_ATTEMPTS_CEILING);
    mockCompare.mockClear();

    await expect(svc.authenticate({ username: 'cible', password: 'le-vrai' })).resolves.toBeNull();
    expect(comparaisonsAvecLeCompte()).toEqual([]);
    expect(mockCompare.mock.calls).toEqual([['le-vrai', UNMATCHED_PASSWORD_HASH]]);
  });

  it('entre le seuil et le plafond, le titulaire apprend jusqu’à quand — autant de fois qu’il essaie', async () => {
    const { prisma, etat } = makePrisma();
    comparer();
    const svc = makeService(prisma);
    await epuiser(svc, MAX_FAILED_LOGIN_ATTEMPTS + 2);
    const fin = etat().lockedUntil as unknown as Date;

    for (let n = 0; n < LOGIN_ATTEMPTS_CEILING; n += 1) {
      await expect(svc.authenticate({ username: 'cible', password: 'le-vrai' })).rejects.toMatchObject({ lockedUntil: fin });
    }
    expect(etat()).toMatchObject({ failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS + 2, lockedUntil: fin });
  });

  it('un essai faux pendant le verrou n’en repousse pas la fin', async () => {
    const fin = new Date(Date.now() + 60_000);
    const { prisma, etat } = makePrisma({ failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS, lockedUntil: fin, lockedReason: 'FAILED_LOGIN' });
    comparer();

    await epuiser(makeService(prisma), 3);

    expect(etat().lockedUntil).toEqual(fin);
  });

  it('six connexions justes ensemble s’ouvrent toutes : une réservation n’est pas un échec', async () => {
    const { prisma, etat } = makePrisma();
    comparer();
    const svc = makeService(prisma);

    const issues = await Promise.all(Array.from({ length: 6 }, () => svc.authenticate({ username: 'cible', password: 'le-vrai' }).catch((erreur: unknown) => erreur)));

    expect(issues.filter((issue) => issue instanceof UserLockedError)).toHaveLength(0);
    expect(etat()).toMatchObject({ failedLoginAttempts: 0, lockedUntil: null });
  });
});

describe('AuthService.completeAuthWith2FA — le code se réserve aussi', () => {
  it('dix codes faux ensemble : cinq comptés, les autres refusés comme un compte verrouillé', async () => {
    const { prisma, etat } = makePrisma({ twoFactorEnabledAt: new Date(), twoFactorSecret: 'JBSWY3DPEHPK3PXP' });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);
    const etape = await svc.authenticate({ username: 'cible', password: 'le-vrai' });
    const jeton = (etape as { twoFactorToken: string }).twoFactorToken;

    const refus = await Promise.all(Array.from({ length: 10 }, () => svc.completeAuthWith2FA(jeton, 'ni-totp-ni-secours')));

    const messages = refus.map((issue) => ('error' in issue ? issue.error : 'ouvert'));
    expect(messages.filter((message) => message === 'Code 2FA invalide')).toHaveLength(MAX_FAILED_LOGIN_ATTEMPTS - 1);
    expect(messages.filter((message) => message.startsWith('Compte temporairement verrouillé'))).toHaveLength(6);
    expect(etat().failedLoginAttempts).toBe(MAX_FAILED_LOGIN_ATTEMPTS);
  });

  it('un compteur resté au seuil sans verrou : le refus a une fin, et le code repasse ensuite', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const { prisma, etat } = makePrisma({ twoFactorEnabledAt: new Date(), twoFactorSecret: secret, failedLoginAttempts: MAX_FAILED_LOGIN_ATTEMPTS });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);
    const etape = await svc.authenticate({ username: 'cible', password: 'le-vrai' });
    const jeton = (etape as { twoFactorToken: string }).twoFactorToken;
    const code = () => speakeasy.totp({ secret, encoding: 'base32' });

    expect(await svc.completeAuthWith2FA(jeton, code())).toMatchObject({ success: false });
    const fin = etat().lockedUntil as unknown as Date;
    expect(fin).toBeInstanceOf(Date);

    jest.useFakeTimers({ now: fin.getTime() + 1000, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const reprise = await svc.authenticate({ username: 'cible', password: 'le-vrai' });
      expect(await svc.completeAuthWith2FA((reprise as { twoFactorToken: string }).twoFactorToken, code())).toMatchObject({ sessionToken: 'session-token' });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('AuthService — un mot de passe juste ne rend pas ses essais au second facteur', () => {
  it('les codes faux s’additionnent d’une connexion à l’autre, jusqu’au verrou', async () => {
    const { prisma, etat } = makePrisma({ twoFactorEnabledAt: new Date(), twoFactorSecret: 'JBSWY3DPEHPK3PXP' });
    mockCompare.mockResolvedValue(true);
    const svc = makeService(prisma);

    for (let tour = 1; tour <= MAX_FAILED_LOGIN_ATTEMPTS; tour += 1) {
      const etape = await svc.authenticate({ username: 'cible', password: 'le-vrai' });
      expect(etape).toMatchObject({ requires2FA: true });
      const refus = await svc.completeAuthWith2FA((etape as { twoFactorToken: string }).twoFactorToken, 'ni-totp-ni-secours');
      expect(refus.success).toBe(false);
      expect(etat().failedLoginAttempts).toBe(tour);
    }

    expect(etat().lockedUntil).toBeInstanceOf(Date);
    await expect(svc.authenticate({ username: 'cible', password: 'le-vrai' })).rejects.toBeInstanceOf(UserLockedError);
  });
});

/**
 * UN COMPTE SANS MOT DE PASSE N'EST PAS UN COMPTE AU MOT DE PASSE FAUX (#6424).
 *
 * Ces témoins vivent ICI, avec le verrou, parce que c'est le verrou qu'ils
 * mesurent : `verifyPassword(saisie, null)` rend `false`, donc le MÊME verdict
 * qu'une saisie erronée — et la branche d'échec, celle que ce fichier garde
 * depuis #4138, COMPTE la tentative et ferme le compte au seuil.
 *
 * Cinq essais auraient donc verrouillé quinze minutes un compte dont le mot de
 * passe n'existe pas, c'est-à-dire un compte que personne ne peut deviner. Le
 * verrou n'aurait protégé personne et n'aurait puni que son détenteur.
 *
 * Le témoin CENTRAL est le second : ce n'est pas le message du refus qui
 * compte, c'est que RIEN ne soit écrit.
 */
describe('AuthService.authenticate — un compte SANS mot de passe (#6424)', () => {
  it('refuse par un code qui DIT la porte à prendre, pas par « identifiants invalides »', async () => {
    const { prisma } = makePrisma({ password: null });
    const svc = makeService(prisma);

    await expect(svc.authenticate({ username: 'cible', password: 'peu importe' })).rejects.toBeInstanceOf(
      PasswordNotSetError,
    );
  });

  it("ne COMPTE rien — le verrou ne doit pas fermer un compte qu'on ne peut pas deviner", async () => {
    const { prisma, etat, update, runCommand } = makePrisma({ password: null });
    const svc = makeService(prisma);

    for (let i = 0; i < MAX_FAILED_LOGIN_ATTEMPTS + 2; i++) {
      await expect(svc.authenticate({ username: 'cible', password: 'essai' })).rejects.toBeInstanceOf(
        PasswordNotSetError,
      );
    }

    expect(etat().failedLoginAttempts).toBe(0);
    expect(etat().lockedUntil).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('ne CONFRONTE même pas la saisie — il n’y a rien à confronter', async () => {
    const { prisma } = makePrisma({ password: null });
    const svc = makeService(prisma);

    await expect(svc.authenticate({ username: 'cible', password: 'x' })).rejects.toBeInstanceOf(
      PasswordNotSetError,
    );

    expect(mockCompare).not.toHaveBeenCalled();
  });

  it('le refus porte le code PASSWORD_NOT_SET et un 401 — pas un 500', async () => {
    const { prisma } = makePrisma({ password: null });
    const svc = makeService(prisma);

    const erreur = await svc.authenticate({ username: 'cible', password: 'x' }).catch((e) => e);

    expect((erreur as { code?: string }).code).toBe('PASSWORD_NOT_SET');
    expect((erreur as { statusCode?: number }).statusCode).toBe(401);
  });

  it('un compte QUI A un mot de passe garde exactement l’ancien comportement', async () => {
    const { prisma, etat } = makePrisma();
    mockCompare.mockResolvedValue(false);
    const svc = makeService(prisma);

    await expect(svc.authenticate({ username: 'cible', password: 'faux' })).resolves.toBeNull();
    expect(etat().failedLoginAttempts).toBe(1);
  });
});
