/**
 * Un code TOTP, un code de secours et un défi d'étape 2 servent UNE fois : même
 * quand deux requêtes arrivent ensemble, et quelle que soit la porte. Un geste
 * qui n'aboutit pas rend le code.
 *
 * @jest-environment node
 */

import crypto from 'crypto';
import speakeasy from 'speakeasy';
import { afterEach, beforeEach, describe, it, expect, jest } from '@jest/globals';

const createSession = jest.fn<any>(async () => ({ id: 'session-1' }));
jest.mock('../../../services/SessionService', () => ({
  ...(jest.requireActual('../../../services/SessionService') as Record<string, unknown>),
  createSession: (...args: unknown[]) => createSession(...args),
}));

jest.mock('../../../utils/password-hash', () => ({
  ...(jest.requireActual('../../../utils/password-hash') as Record<string, unknown>),
  hashPassword: async (password: string) => `hash:${password}`,
  verifyPassword: async (password: string, hash: string) => hash === `hash:${password}`,
}));

import { AuthService } from '../../../services/AuthService';
import { getCacheStore } from '../../../services/CacheStore';
import { PasswordResetService } from '../../../services/PasswordResetService';
import { TwoFactorService } from '../../../services/TwoFactorService';
import { sealSecret } from '../../../utils/secret-at-rest';
import { loginAttemptCommands } from '../../helpers/login-attempt-store';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const CODE_A = 'ABCD1234';
const CODE_B = 'WXYZ5678';
const DEFI = 'defi-etape-2';
const MOT_DE_PASSE = 'Kx7#pQ2!vL9@zR4$wN6%';
const NOUVEAU = 'Wm3!tB8@jH5#cF1$yD7&';

/** Une ligne qui garde son état, lue avec un temps de trajet : deux requêtes lisent donc le même état. */
function compteAvecCodes(secret = 'SECRET', id = 'u1') {
  const ligne: MongoDocument = {
    id,
    username: 'alice',
    email: 'alice@example.com',
    password: `hash:${MOT_DE_PASSE}`,
    role: 'USER',
    isActive: true,
    twoFactorEnabledAt: new Date('2026-01-01'),
    twoFactorSecret: secret,
    twoFactorBackupCodes: [sha256(CODE_A), sha256(CODE_B)],
    twoFactorChallengeHash: sha256(DEFI),
    twoFactorChallengeExpiresAt: new Date(Date.now() + 60_000),
    failedLoginAttempts: 0,
    lockedUntil: null,
  };
  const trajet = () => new Promise((resolve) => setTimeout(resolve, 5));
  const memes = (where: MongoDocument): boolean => {
    const { twoFactorBackupCodes: codes, ...reste } = where as { twoFactorBackupCodes?: { equals: string[] } };
    return matchesMongoWhere(ligne, reste) && (!codes || JSON.stringify(codes.equals) === JSON.stringify(ligne.twoFactorBackupCodes));
  };
  const ecrire = (data: MongoDocument) => {
    for (const [cle, valeur] of Object.entries(data)) {
      const { set, increment } = (valeur ?? {}) as { set?: unknown; increment?: number };
      ligne[cle] = increment === undefined ? set ?? valeur : Number(ligne[cle]) + increment;
    }
  };
  const lire = async ({ where }: { where: MongoDocument }) => {
    await trajet();
    return memes(where) ? { ...ligne } : null;
  };
  const user = {
    findUnique: lire,
    findFirst: lire,
    update: async ({ data }: { data: MongoDocument }) => { await trajet(); ecrire(data); return { ...ligne }; },
    updateMany: async ({ where, data }: { where: MongoDocument; data: MongoDocument }) => {
      await trajet();
      if (!memes(where)) return { count: 0 };
      ecrire(data);
      return { count: 1 };
    },
  };
  const jeton: MongoDocument = {
    id: 'jeton', userId: id, expiresAt: new Date(Date.now() + 60_000), isRevoked: false, usedAt: null, revokedReason: null,
  };
  const reinitialisation = {
    passwordResetToken: {
      findUnique: async () => ({ ...jeton, user: { ...ligne } }),
      updateMany: async ({ where, data }: { where: MongoDocument; data: MongoDocument }) => {
        if (!matchesMongoWhere(jeton, where)) return { count: 0 };
        Object.assign(jeton, data);
        return { count: 1 };
      },
    },
    passwordHistory: { findMany: async () => [{ passwordHash: `hash:${MOT_DE_PASSE}` }], create: async () => ({}) },
    securityEvent: { create: async () => ({}), findFirst: async () => null },
    userSession: { updateMany: async () => ({ count: 0 }) },
  };
  const prisma = { user, ...reinitialisation, $runCommandRaw: loginAttemptCommands([ligne]) };
  /** Une transaction qui échoue ne laisse rien derrière elle. */
  const $transaction = async (travail: (tx: typeof prisma) => Promise<unknown>) => {
    const avant = [{ ...ligne }, { ...jeton }];
    try {
      return await travail(prisma);
    } catch (erreur) {
      [ligne, jeton].forEach((document, rang) => Object.assign(document, avant[rang]));
      throw erreur;
    }
  };
  return { prisma: { ...prisma, $transaction } as never, ligne, user };
}

const courrier = {
  sendPasswordChangedEmail: async () => ({ success: true }),
  sendSecurityAlertEmail: async () => ({ success: true }),
};

const reinitialiser = (prisma: never, twoFactorCode: string, newPassword = NOUVEAU) =>
  new PasswordResetService(prisma, getCacheStore(), courrier as never, { lookup: async () => null } as never, '').completePasswordReset({
    token: 'sms-jeton', newPassword, confirmPassword: newPassword, twoFactorCode, ipAddress: '203.0.113.9', userAgent: 'jest',
  });

describe('un second facteur sert une fois', () => {
  it('le même code de secours, présenté deux fois ensemble, n’ouvre qu’une fois', async () => {
    const { prisma } = compteAvecCodes();
    const service = new TwoFactorService(prisma);

    const issues = await Promise.all([service.verify('u1', CODE_A), service.verify('u1', CODE_A)]);

    expect(issues.filter((issue) => issue.success)).toHaveLength(1);
  });

  it('deux codes différents présentés ensemble sont consommés tous les deux', async () => {
    const { prisma, ligne } = compteAvecCodes();
    const service = new TwoFactorService(prisma);

    await Promise.all([service.verify('u1', CODE_A), service.verify('u1', CODE_B)]);

    expect(ligne.twoFactorBackupCodes).toEqual([]);
  });

  it('le même défi, présenté deux fois ensemble, n’ouvre qu’une session', async () => {
    createSession.mockClear();
    const { prisma } = compteAvecCodes();
    const service = new AuthService(prisma, 'secret-de-test');

    await Promise.all([service.completeAuthWith2FA(DEFI, CODE_A), service.completeAuthWith2FA(DEFI, CODE_B)]);

    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('un code TOTP déjà employé n’ouvre pas une seconde session, même avec un défi neuf', async () => {
    const secret = speakeasy.generateSecret().base32;
    const code = speakeasy.totp({ secret, encoding: 'base32' });
    const { prisma, ligne } = compteAvecCodes(secret, 'u-rejeu');
    const service = new AuthService(prisma, 'secret-de-test');
    await service.completeAuthWith2FA(DEFI, code);
    Object.assign(ligne, { twoFactorChallengeHash: sha256('defi-2'), twoFactorChallengeExpiresAt: new Date(Date.now() + 60_000) });

    expect(await service.completeAuthWith2FA('defi-2', code)).toMatchObject({ success: false });
  });

  it('une session qui n’a pas pu s’ouvrir rend le défi et le code', async () => {
    const secret = speakeasy.generateSecret().base32;
    const code = speakeasy.totp({ secret, encoding: 'base32' });
    const { prisma } = compteAvecCodes(secret, 'u-panne');
    const service = new AuthService(prisma, 'secret-de-test');
    createSession.mockRejectedValueOnce(new Error('base injoignable'));

    await expect(service.completeAuthWith2FA(DEFI, code)).rejects.toThrow();
    expect(await service.completeAuthWith2FA(DEFI, code)).toMatchObject({ sessionToken: expect.any(String) });
  });
});

/** Les portes qui demandent un code, chacune sur un compte prêt à la franchir. */
const PORTES: Readonly<Record<string, (prisma: never, code: string) => Promise<boolean>>> = {
  connexion: async (prisma, code) => 'sessionToken' in await new AuthService(prisma, 'secret-de-test').completeAuthWith2FA(DEFI, code),
  vérification: async (prisma, code) => (await new TwoFactorService(prisma).verify('u1', code)).success,
  'codes de secours': async (prisma, code) => (await new TwoFactorService(prisma).regenerateBackupCodes('u1', code)).success,
  désactivation: async (prisma, code) => (await new TwoFactorService(prisma).disable('u1', MOT_DE_PASSE, code)).success,
  activation: async (prisma, code) => (await new TwoFactorService(prisma).enable('u1', code)).success,
  réinitialisation: async (prisma, code) => (await reinitialiser(prisma, code)).success,
};

/** Un compte neuf devant la porte : le code employé, lui, est retenu hors de la base. */
const devant = (porte: string, secret: string) => {
  const compte = compteAvecCodes(secret);
  if (porte === 'activation') Object.assign(compte.ligne, { twoFactorEnabledAt: null, twoFactorSecret: null, twoFactorPendingSecret: secret });
  return compte;
};

const unCode = () => {
  const secret = speakeasy.generateSecret().base32;
  return { secret, code: speakeasy.totp({ secret, encoding: 'base32' }) };
};

describe('un code TOTP ne franchit qu’une porte', () => {
  it.each(Object.keys(PORTES))('employé à la porte « %s », il est refusé à toutes', async (premiere) => {
    const { secret, code } = unCode();

    expect(await PORTES[premiere]!(devant(premiere, secret).prisma, code)).toBe(true);

    const ensuite = await Promise.all(Object.entries(PORTES).map(async ([porte, franchir]) =>
      [porte, await franchir(devant(porte, secret).prisma, code)] as const));
    expect(Object.fromEntries(ensuite)).toEqual(Object.fromEntries(Object.keys(PORTES).map((porte) => [porte, false])));
  });

  it('le même code présenté deux fois ensemble à la désactivation et à la régénération ne sert qu’une fois', async () => {
    const { secret, code } = unCode();

    const issues = await Promise.all(['désactivation', 'codes de secours'].map((porte) => PORTES[porte]!(devant(porte, secret).prisma, code)));

    expect(issues.filter(Boolean)).toHaveLength(1);
  });
});

describe('un secret rangé scellé ouvre les mêmes portes qu’un secret rangé en clair', () => {
  const cle = process.env.SECRETS_AT_REST_KEY;
  beforeEach(() => { process.env.SECRETS_AT_REST_KEY = crypto.randomBytes(32).toString('base64'); });
  afterEach(() => {
    if (cle === undefined) delete process.env.SECRETS_AT_REST_KEY;
    else process.env.SECRETS_AT_REST_KEY = cle;
  });
  const scellePour = (compte: string, secret: string) => sealSecret(secret, `User.twoFactorSecret:${compte}`);

  it.each(Object.keys(PORTES))('à la porte « %s », le code est accepté', async (porte) => {
    const { secret, code } = unCode();

    expect(await PORTES[porte]!(devant(porte, scellePour('u1', secret)).prisma, code)).toBe(true);
  });

  it('un code faux reste refusé', async () => {
    const { secret, code } = unCode();
    const faux = code === '000000' ? '111111' : '000000';

    expect(await PORTES.vérification!(devant('vérification', scellePour('u1', secret)).prisma, faux)).toBe(false);
  });

  it('le secret scellé d’un autre compte n’ouvre rien', async () => {
    const { secret, code } = unCode();

    expect(await PORTES.vérification!(devant('vérification', scellePour('u2', secret)).prisma, code)).toBe(false);
  });
});

describe('un geste qui n’aboutit pas rend le code', () => {
  it('un nouveau mot de passe refusé parce que déjà servi : le même code repasse avec un autre', async () => {
    const { secret, code } = unCode();
    const { prisma } = compteAvecCodes(secret);

    expect(await reinitialiser(prisma, code, MOT_DE_PASSE)).toMatchObject({ success: false, code: 'RESET_PASSWORD_REUSED' });
    expect(await reinitialiser(prisma, code)).toMatchObject({ success: true });
  });

  it.each(['codes de secours', 'désactivation', 'activation', 'réinitialisation'])(
    'l’écriture de la porte « %s » échoue : le même code repasse',
    async (porte) => {
      const { secret, code } = unCode();
      const compte = devant(porte, secret);
      const ecrire = compte.user.update;
      const service = compte.prisma as { user: { update: unknown } };
      service.user.update = async () => { throw new Error('base injoignable'); };

      expect(await PORTES[porte]!(compte.prisma, code)).toBe(false);
      service.user.update = ecrire;
      expect(await PORTES[porte]!(compte.prisma, code)).toBe(true);
    },
  );

  it('la session ne s’ouvre pas : le code de secours est remis dans la liste, et sert à l’essai suivant', async () => {
    const { prisma, ligne } = compteAvecCodes();
    createSession.mockRejectedValueOnce(new Error('base injoignable'));

    await expect(PORTES.connexion!(prisma, CODE_A)).rejects.toThrow();
    expect(ligne.twoFactorBackupCodes).toEqual(expect.arrayContaining([sha256(CODE_A), sha256(CODE_B)]));
    expect(await PORTES.connexion!(prisma, CODE_A)).toBe(true);
    expect(ligne.twoFactorBackupCodes).toEqual([sha256(CODE_B)]);
  });

  it('le défi est pris par une autre requête : le code de la perdante n’est pas perdu', async () => {
    const { prisma, ligne } = compteAvecCodes();

    const issues = await Promise.all([PORTES.connexion!(prisma, CODE_A), PORTES.connexion!(prisma, CODE_B)]);

    expect(issues.filter(Boolean)).toHaveLength(1);
    expect(ligne.twoFactorBackupCodes).toEqual([sha256(issues[0] ? CODE_B : CODE_A)]);
  });

  it('un code de secours ne régénère pas la liste, et n’y est pas perdu', async () => {
    const { prisma, ligne } = compteAvecCodes();

    expect(await new TwoFactorService(prisma).regenerateBackupCodes('u1', CODE_A)).toEqual({
      success: false,
      error: expect.stringContaining('application d\'authentification'),
    });
    expect(ligne.twoFactorBackupCodes).toEqual([sha256(CODE_A), sha256(CODE_B)]);
  });

  it('une liste régénérée entre-temps ne reprend pas l’ancien code', async () => {
    const { prisma, ligne } = compteAvecCodes();
    createSession.mockImplementationOnce(async () => {
      ligne.twoFactorBackupCodes = [sha256('NEUF2345')];
      throw new Error('base injoignable');
    });

    await expect(PORTES.connexion!(prisma, CODE_A)).rejects.toThrow();

    expect(ligne.twoFactorBackupCodes).toEqual([sha256('NEUF2345')]);
  });
});
