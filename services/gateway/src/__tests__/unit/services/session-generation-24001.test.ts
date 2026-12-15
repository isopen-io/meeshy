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

type Row = {
  id: string;
  userId: string;
  isValid: boolean;
  expiresAt: Date;
  adoptedExpiresAt: Date | null;
  tokenGeneration?: number | null;
  tokenGenerationConfirmedAt?: Date | null;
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
  });

  it('la génération précédente est admise tant que la courante n’a été vue chez personne', () => {
    const longAgo = { tokenGeneration: 3, tokenGenerationConfirmedAt: null };

    expect(generationStanding({ gen: 2 }, longAgo, NOW)).toBe('previous');
  });

  it('la génération précédente est admise pendant la grâce qui suit la confirmation, plus après', () => {
    const confirmed = (agoMs: number) => ({ tokenGeneration: 3, tokenGenerationConfirmedAt: new Date(NOW.getTime() - agoMs) });

    expect(generationStanding({ gen: 2 }, confirmed(SESSION_GENERATION_GRACE_MS), NOW)).toBe('previous');
    expect(generationStanding({ gen: 2 }, confirmed(SESSION_GENERATION_GRACE_MS + 1), NOW)).toBe('stale');
  });

  it('deux générations de retard sont périmées, confirmation ou non', () => {
    expect(generationStanding({ gen: 1 }, { tokenGeneration: 3, tokenGenerationConfirmedAt: null }, NOW)).toBe('stale');
    expect(generationStanding({}, { tokenGeneration: 2, tokenGenerationConfirmedAt: null }, NOW)).toBe('stale');
  });

  it('un jeton EN AVANCE sur la ligne (base restaurée) est admis', () => {
    expect(generationStanding({ gen: 5 }, { tokenGeneration: 3 }, NOW)).toBe('ahead');
  });

  it('une génération illisible se lit zéro', () => {
    expect(generationStanding({ gen: 'deux' }, { tokenGeneration: 1, tokenGenerationConfirmedAt: null }, NOW)).toBe('previous');
    expect(generationStanding({ gen: -1 }, {}, NOW)).toBe('current');
  });
});

describe('le jeton porte sa génération (#24001)', () => {
  it('le claim est posé quand la génération est connue, omis sinon', () => {
    const user = { id: USER_ID, username: 'alice', role: 'USER' };

    const rotated = jwt.decode(signSessionToken({ user, secret: 's', sessionId: SID, generation: 4 })) as Record<string, unknown>;
    const born = jwt.decode(signSessionToken({ user, secret: 's', sessionId: SID })) as Record<string, unknown>;

    expect(rotated.gen).toBe(4);
    expect(rotated.sid).toBe(SID);
    expect('gen' in born).toBe(false);
  });
});

describe('la rotation (#24001)', () => {
  const rotate = (prisma: never, claims: { gen?: number }, row: Row) =>
    rotateSessionGeneration(prisma, { sessionId: SID, userId: USER_ID, claims, session: row, now: NOW });

  it('une session sans champ passe à la génération 1, non confirmée', async () => {
    const row = session();
    const { prisma } = world(row);

    const outcome = await rotate(prisma, {}, { ...row });

    expect(outcome).toEqual({ kind: 'rotated', generation: 1 });
    expect(row.tokenGeneration).toBe(1);
    expect(row.tokenGenerationConfirmedAt).toBeNull();
  });

  it('le jeton courant incrémente et efface la confirmation', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: new Date(NOW.getTime() - DAY_MS) });
    const { prisma } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toEqual({ kind: 'rotated', generation: 5 });
    expect(row.tokenGeneration).toBe(5);
    expect(row.tokenGenerationConfirmedAt).toBeNull();
  });

  it('deux rafraîchissements concurrents du même jeton rendent la MÊME génération, et la ligne n’avance qu’une fois', async () => {
    const row = session({ tokenGeneration: 4, tokenGenerationConfirmedAt: new Date(NOW.getTime() - DAY_MS) });
    const read = { ...row };
    const { prisma } = world(row);

    const [first, second] = await Promise.all([rotate(prisma, { gen: 4 }, { ...read }), rotate(prisma, { gen: 4 }, { ...read })]);

    expect([first.kind, second.kind].sort()).toEqual(['reissued', 'rotated']);
    expect(first).toMatchObject({ generation: 5 });
    expect(second).toMatchObject({ generation: 5 });
    expect(row.tokenGeneration).toBe(5);
  });

  it('le rejeu du jeton précédent, réponse perdue, rend la génération courante sans avancer', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: null });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toEqual({ kind: 'reissued', generation: 5 });
    expect(updateMany).not.toHaveBeenCalled();
    expect(row.tokenGeneration).toBe(5);
  });

  it('une génération périmée est un REJEU, et rien ne s’écrit', async () => {
    const row = session({ tokenGeneration: 5, tokenGenerationConfirmedAt: new Date(NOW.getTime() - SESSION_GENERATION_GRACE_MS - 1) });
    const { prisma, updateMany } = world(row);

    const outcome = await rotate(prisma, { gen: 4 }, { ...row });

    expect(outcome).toEqual({ kind: 'replayed', presented: 4, current: 5 });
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

    expect(outcome).toEqual({ kind: 'rotated', generation: 8 });
    expect(row.tokenGeneration).toBe(8);
  });
});

describe('la confirmation (#24001)', () => {
  it('ne se pose qu’une fois, et seulement sur la génération nommée', async () => {
    const first = new Date(NOW.getTime() - 5000);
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
    sessionAdmissionRefusal(prisma, { claims: { sid: SID, iat: Math.floor(NOW.getTime() / 1000), ...claims }, userId: USER_ID, now: NOW });

  it('un jeton sans génération sur une session sans champ passe, sans aucune écriture', async () => {
    const { prisma, updateMany, findFirst } = world(session());

    expect(await admit(prisma, {})).toBeNull();
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('la lecture de la porte projette les deux colonnes de la génération', async () => {
    const { prisma, findFirst } = world(session());

    await admit(prisma, {});

    expect(findFirst.mock.calls[0][0].select).toMatchObject({ tokenGeneration: true, tokenGenerationConfirmedAt: true });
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
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { gen: 1 })).toBeNull();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('le jeton précédent est refusé une fois la grâce passée, sans révoquer la session', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: new Date(NOW.getTime() - SESSION_GENERATION_GRACE_MS - 1) });
    const { prisma, updateMany } = world(row);

    expect(await admit(prisma, { gen: 1 })).toBe('session-generation-stale');
    expect(row.isValid).toBe(true);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une confirmation qui échoue n’empêche pas la requête', async () => {
    const row = session({ tokenGeneration: 2, tokenGenerationConfirmedAt: null });
    const { prisma, updateMany } = world(row);
    updateMany.mockRejectedValueOnce(new Error('base'));

    expect(await admit(prisma, { gen: 2 })).toBeNull();
  });
});
