/**
 * #24001 — un jeton volé et rafraîchi par le voleur se détecte : la session
 * porte une génération, le jeton aussi, et le rafraîchissement l'incrémente.
 * Les écritures passent par un monde qui ÉVALUE leur `where`
 * (`helpers/mongo-where`). Ce que ces témoins ne prouvent pas : le connecteur
 * réel, ni l'atomicité de `updateMany` sous MongoDB.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import jwt from 'jsonwebtoken';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })),
  },
}));

import {
  SESSION_GENERATION_GRACE_MS,
  SESSION_ROTATION_UNCONFIRMED_GRACE_MS,
  confirmSessionGeneration,
  generationStanding,
  rotateSessionGeneration,
} from '../../../services/auth/session-generation';
import { sessionAdmissionRefusal } from '../../../services/auth/session-admission';
import { signSessionToken } from '../../../services/auth/session-jwt';

const USER_ID = '507f1f77bcf86cd799439011';
const SID = '507f1f77bcf86cd799439012';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const issuedAt = (date: Date) => Math.floor(date.getTime() / 1000);

type Row = {
  id: string;
  userId: string;
  isValid: boolean;
  expiresAt: Date;
  adoptedExpiresAt: Date | null;
  tokenGeneration?: number | null;
  tokenGenerationConfirmedAt?: Date | null;
  tokenGenerationRotatedAt?: Date | null;
  tokenGenerationRotatedBy?: string | null;
};

const session = (overrides: Partial<Row> = {}): Row => ({
  id: SID,
  userId: USER_ID,
  isValid: true,
  expiresAt: new Date(NOW.getTime() + 10 * DAY_MS),
  adoptedExpiresAt: null,
  ...overrides,
});

const world = (row: Row | null, options: { readonly beforeWrite?: (row: Row) => void } = {}) => {
  const rows = row ? [row] : [];
  const matching = (where: MongoDocument | undefined) => rows.filter((candidate) => matchesMongoWhere(candidate as MongoDocument, where));
  const updateMany = jest.fn<any>(async (args: { where: MongoDocument; data: Partial<Row> }) => {
    rows.forEach((candidate) => options.beforeWrite?.(candidate));
    const touched = matching(args.where);
    touched.forEach((candidate) => Object.assign(candidate, args.data));
    return { count: touched.length };
  });
  const findFirst = jest.fn<any>(async (args: { where: MongoDocument }) => {
    const [found] = matching(args.where);
    return found ? { ...found } : null;
  });
  return { prisma: { userSession: { updateMany, findFirst } } as never, updateMany, findFirst };
};

describe('la loi de génération (#24001)', () => {
  it('un jeton SANS génération sur une session SANS champ est courant : rien ne déconnecte le parc livré', () => {
    expect(generationStanding({}, {}, NOW)).toBe('current');
    expect(generationStanding({ gen: undefined }, { tokenGeneration: null }, NOW)).toBe('current');
    expect(generationStanding({ gen: 0 }, {}, NOW)).toBe('current');
  });

  it('la génération précédente est admise tant que la courante n’est pas confirmée, mais pas au-delà de la borne qui suit la rotation', () => {
    const rotated = (agoMs: number) => ({ tokenGeneration: 3, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: ago(agoMs) });
    const bound = SESSION_ROTATION_UNCONFIRMED_GRACE_MS + SESSION_GENERATION_GRACE_MS;

    expect(generationStanding({ gen: 2 }, rotated(1000), NOW)).toBe('previous');
    expect(generationStanding({ gen: 2 }, rotated(bound), NOW)).toBe('previous');
    expect(generationStanding({ gen: 2 }, rotated(bound + 1), NOW)).toBe('stale');
  });

  it('une ligne tournée SANS horodatage (version précédente) est une rotation échue : sa génération précédente ne vit que par la grâce de confirmation', () => {
    expect(generationStanding({ gen: 2 }, { tokenGeneration: 3, tokenGenerationConfirmedAt: null }, NOW)).toBe('stale');
    expect(generationStanding({ gen: 2 }, { tokenGeneration: 3, tokenGenerationConfirmedAt: ago(1000) }, NOW)).toBe('previous');
  });

  it('la génération précédente est admise pendant la grâce qui suit la confirmation, plus après', () => {
    const confirmed = (agoMs: number) => ({ tokenGeneration: 3, tokenGenerationConfirmedAt: ago(agoMs) });

    expect(generationStanding({ gen: 2 }, confirmed(SESSION_GENERATION_GRACE_MS), NOW)).toBe('previous');
    expect(generationStanding({ gen: 2 }, confirmed(SESSION_GENERATION_GRACE_MS + 1), NOW)).toBe('stale');
  });

  it('une confirmation TARDIVE ne rouvre pas la grâce : la rotation vaut confirmation passé sa borne', () => {
    const lateConfirmation = { tokenGeneration: 3, tokenGenerationConfirmedAt: ago(10 * 1000), tokenGenerationRotatedAt: ago(2 * 60 * 60 * 1000) };

    expect(generationStanding({ gen: 2 }, lateConfirmation, NOW)).toBe('stale');
  });

  it('deux générations de retard sont périmées, confirmation ou non', () => {
    expect(generationStanding({ gen: 1 }, { tokenGeneration: 3, tokenGenerationConfirmedAt: null }, NOW)).toBe('stale');
    expect(generationStanding({ gen: 0 }, { tokenGeneration: 2, tokenGenerationConfirmedAt: null }, NOW)).toBe('stale');
  });

  it('un jeton EN AVANCE sur la ligne (base restaurée) est admis', () => {
    expect(generationStanding({ gen: 5 }, { tokenGeneration: 3 }, NOW)).toBe('ahead');
  });
});

describe('un jeton SANS claim de génération a été émis hors rotation (#24001, retour arrière)', () => {
  const rotatedAt = ago(60 * 60 * 1000);
  const row = (generation: number) => ({ tokenGeneration: generation, tokenGenerationConfirmedAt: ago(30 * 60 * 1000), tokenGenerationRotatedAt: rotatedAt });

  it('émis APRÈS la dernière rotation (ancien serveur revenu) : hors rotation, jamais périmé', () => {
    const afterRotation = issuedAt(new Date(rotatedAt.getTime() + 5 * 60 * 1000));

    expect(generationStanding({ iat: afterRotation }, row(4), NOW)).toBe('unversioned');
    expect(generationStanding({ iat: issuedAt(rotatedAt) }, row(4), NOW)).toBe('unversioned');
  });

  it('émis AVANT la dernière rotation : dépassé, jamais « périmé » — il se refuse sans révoquer', () => {
    const beforeRotation = issuedAt(new Date(rotatedAt.getTime() - 5 * 60 * 1000));

    expect(generationStanding({ iat: beforeRotation }, row(4), NOW)).toBe('outdated');
    expect(generationStanding({ iat: beforeRotation }, row(1), NOW)).toBe('outdated');
    expect(generationStanding({}, row(4), NOW)).toBe('outdated');
  });

  it('émis avant la PREMIÈRE rotation, il vaut la génération 0 pendant la grâce (réponse perdue du premier rafraîchissement)', () => {
    const justRotated = { tokenGeneration: 1, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: ago(2000) };

    expect(generationStanding({ iat: issuedAt(ago(DAY_MS)) }, justRotated, NOW)).toBe('previous');
  });

  it('sur une ligne tournée sans horodatage, rien ne prouve qu’il suit la rotation : dépassé', () => {
    expect(generationStanding({ iat: issuedAt(ago(DAY_MS)) }, { tokenGeneration: 2, tokenGenerationConfirmedAt: null }, NOW)).toBe('outdated');
  });

  it('une génération illisible se lit comme une absence de claim', () => {
    expect(generationStanding({ gen: 'deux', iat: issuedAt(NOW) }, row(4), NOW)).toBe('unversioned');
    expect(generationStanding({ gen: -1 }, {}, NOW)).toBe('current');
  });
});

describe('le jeton porte sa génération (#24001)', () => {
  const user = { id: USER_ID, username: 'alice', role: 'USER' };
  const claims = (token: string) => jwt.decode(token) as Record<string, unknown>;

  it('tout jeton rattaché à une session porte le claim, 0 à l’ouverture', () => {
    const rotated = claims(signSessionToken({ user, secret: 's', sessionId: SID, generation: 4 }));
    const born = claims(signSessionToken({ user, secret: 's', sessionId: SID }));

    expect(rotated.gen).toBe(4);
    expect(rotated.sid).toBe(SID);
    expect(born.gen).toBe(0);
  });

  it('un jeton sans session ne porte aucun claim de génération', () => {
    expect('gen' in claims(signSessionToken({ user, secret: 's' }))).toBe(false);
  });
});

describe('la rotation (#24001)', () => {
  const rotate = (prisma: never, tokenClaims: { gen?: number; iat?: number }, row: Row, rotatedBy: string | null = 'origine-a') =>
    rotateSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, claims: tokenClaims, session: row, now: NOW, rotatedBy });

  it('une session sans champ passe à la génération 1, non confirmée, horodatée et signée de son origine', async () => {
    const row = session();
    const { prisma } = world(row);

    const outcome = await rotate(prisma, {}, { ...row });

    expect(outcome).toMatchObject({ kind: 'rotated', generation: 1 });
    expect(row.tokenGeneration).toBe(1);
    expect(row.tokenGenerationConfirmedAt).toBeNull();
    expect(row.tokenGenerationRotatedAt).toEqual(NOW);
    expect(row.tokenGenerationRotatedBy).toBe('origine-a');
  });

  it('le jeton courant incrémente et efface la confirmation', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: ago(DAY_MS) });
    const { prisma } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toMatchObject({ kind: 'rotated', generation: 5 });
    expect(row.tokenGeneration).toBe(5);
    expect(row.tokenGenerationConfirmedAt).toBeNull();
  });

  it('deux rafraîchissements concurrents du même jeton rendent la MÊME génération, et la ligne n’avance qu’une fois', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: ago(DAY_MS) });
    const read = { ...row };
    const { prisma } = world(row);

    const [first, second] = await Promise.all([rotate(prisma, { gen: 4 }, { ...read }), rotate(prisma, { gen: 4 }, { ...read })]);

    expect([first.kind, second.kind].sort()).toEqual(['reissued', 'rotated']);
    expect(first).toMatchObject({ generation: 5 });
    expect(second).toMatchObject({ generation: 5 });
    expect(row.tokenGeneration).toBe(5);
  });

  it('le rejeu du jeton précédent, réponse perdue, rend la génération courante sans avancer', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: ago(3000), tokenGenerationRotatedBy: 'origine-a' });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toMatchObject({ kind: 'reissued', generation: 5, cause: 'previous', row: { tokenGenerationRotatedBy: 'origine-a' } });
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.tokenGeneration).toBe(5);
  });

  it('une génération périmée est un REJEU, et rien ne s’écrit', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: ago(SESSION_GENERATION_GRACE_MS + 1) });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toMatchObject({ kind: 'replayed', presented: 4, current: 5 });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('un jeton sans claim émis après la dernière rotation est réémis à la génération courante, sans avancer la ligne', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: ago(DAY_MS), tokenGenerationRotatedAt: ago(DAY_MS) });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { iat: issuedAt(ago(60 * 1000)) }, { ...row });

    expect(outcome).toMatchObject({ kind: 'reissued', generation: 5, cause: 'unversioned' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('un jeton sans claim émis avant la dernière rotation est dépassé : ni rotation, ni rejeu', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: ago(60 * 60 * 1000), tokenGenerationRotatedAt: ago(60 * 60 * 1000) });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { iat: issuedAt(ago(DAY_MS)) }, { ...row });

    expect(outcome).toMatchObject({ kind: 'superseded' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une session fermée pendant la rotation n’avance pas', async () => {
    const row = session({ tokenGeneration: 2 });
    const { prisma } = world(row, { beforeWrite: (live) => { live.isValid = false; } });

    const outcome = await rotate(prisma, { gen: 2 }, { ...row });

    expect(outcome).toEqual({ kind: 'gone' });
    expect(row.tokenGeneration).toBe(2);
  });

  it('un jeton en avance resynchronise la ligne au-dessus de lui', async () => {
    const row = session({ tokenGeneration: 1 });
    const { prisma } = world(row);

    const outcome = await rotate(prisma, { gen: 7 }, { ...row });

    expect(outcome).toMatchObject({ kind: 'rotated', generation: 8 });
    expect(row.tokenGeneration).toBe(8);
  });

  it('trois écritures perdues d’affilée : la rotation lève après la troisième, sans en tenter une quatrième', async () => {
    const generations = [2, 3, 4, 5];
    const updateMany = jest.fn<any>(async () => ({ count: 0 }));
    const findFirst = jest.fn<any>(async () => ({ tokenGeneration: generations.shift(), tokenGenerationConfirmedAt: null }));
    const prisma = { userSession: { updateMany, findFirst } } as never;

    await expect(rotate(prisma, { gen: 9 }, session({ tokenGeneration: 1 }))).rejects.toThrow('Session generation could not be rotated');
    expect(updateMany).toHaveBeenCalledTimes(3);
  });
});

describe('la confirmation (#24001)', () => {
  it('ne se pose qu’une fois, et seulement sur la génération nommée', async () => {
    const first = ago(5000);
    const row = session({ tokenGeneration: 3, tokenGenerationConfirmedAt: null });
    const { prisma } = world(row);

    await confirmSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, generation: 2, now: first });
    expect(row.tokenGenerationConfirmedAt).toBeNull();

    await confirmSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, generation: 3, now: first });
    await confirmSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, generation: 3, now: NOW });
    expect(row.tokenGenerationConfirmedAt).toEqual(first);
  });

  it('ne lève jamais', async () => {
    const prisma = { userSession: { updateMany: jest.fn<any>(async () => { throw new Error('base'); }) } } as never;

    await expect(confirmSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, generation: 1, now: NOW })).resolves.toBeUndefined();
  });
});

describe('la porte des requêtes ordinaires (#24001)', () => {
  const admit = (prisma: never, claims: Record<string, unknown>) =>
    sessionAdmissionRefusal(prisma, { claims: { sid: SID, iat: issuedAt(NOW), ...claims }, userId: USER_ID, now: NOW });

  it('un jeton sans génération sur une session sans champ passe, sans aucune écriture', async () => {
    const { prisma, updateMany, findFirst } = world(session());

    expect(await admit(prisma, {})).toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('la lecture de la porte projette les colonnes de la génération', async () => {
    const { prisma, findFirst } = world(session());

    await admit(prisma, {});

    expect(findFirst.mock.calls[0][0].select).toMatchObject({
      tokenGeneration: true,
      tokenGenerationConfirmedAt: true,
      tokenGenerationRotatedAt: true,
    });
  });

  it('le jeton courant CONFIRME sa génération au premier usage, une seule fois', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { gen: 2 })).toBeNull();
    expect(row.tokenGenerationConfirmedAt).toEqual(NOW);

    expect(await admit(prisma, { gen: 2 })).toBeNull();
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('le jeton précédent passe tant que le courant n’est pas confirmé, et ne confirme rien', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null, tokenGenerationRotatedAt: ago(5000) });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { gen: 1 })).toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('le jeton précédent est refusé une fois la grâce passée, sans révoquer la session', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: ago(SESSION_GENERATION_GRACE_MS + 1) });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { gen: 1 })).toBe('session-generation-stale');
    expect(row.isValid).toBe(true);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('le jeton précédent est refusé quand la courante, jamais utilisée, a dépassé la borne qui suit la rotation', async () => {
    const row = session({
      tokenGeneration: 2,
      tokenGenerationConfirmedAt: null,
      tokenGenerationRotatedAt: ago(SESSION_ROTATION_UNCONFIRMED_GRACE_MS + SESSION_GENERATION_GRACE_MS + 1),
    });
    const { prisma } = world(row);

    expect(await admit(prisma, { gen: 1 })).toBe('session-generation-stale');
    expect(row.isValid).toBe(true);
  });

  it('un jeton sans claim émis après la dernière rotation passe, sans écriture ; émis avant, il est refusé sans révoquer', async () => {
    const row = session({ tokenGeneration: 3, tokenGenerationConfirmedAt: ago(DAY_MS), tokenGenerationRotatedAt: ago(60 * 60 * 1000) });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { iat: issuedAt(ago(60 * 1000)) })).toBeNull();
    expect(await admit(prisma, { iat: issuedAt(ago(DAY_MS)) })).toBe('session-generation-stale');
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.isValid).toBe(true);
  });

  it('une confirmation qui échoue n’empêche pas la requête', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null });
    const { prisma, updateMany } = world(row);
    updateMany.mockRejectedValueOnce(new Error('base'));

    expect(await admit(prisma, { gen: 2 })).toBeNull();
  });
});
