/**
 * #26161 — la lecture d'une publication accepte les visiteurs : un jeton de compte refusé y retombait en visiteur sans
 * que rien ne le dise. Le 404 l'indique, sans changer de code, sans rien dire de la publication, et jamais pour une panne.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { createUnifiedAuthMiddleware } from '../../../middleware/auth';
import { registerCoreRoutes } from '../core';

const SECRET = 'secret-26161';
const POST_ID = '507f1f77bcf86cd799439022';
const USER_ID = '507f1f77bcf86cd799439011';
const SESSION_ID = '507f1f77bcf86cd799439021';

type Session = () => Promise<{ isValid: boolean; expiresAt: Date } | null>;
const revoked: Session = async () => null;
const unreadable: Session = async () => {
  throw new Error('base injoignable');
};

const token = (expiresIn: number) =>
  `Bearer ${jwt.sign({ userId: USER_ID, username: 'a', role: 'USER', sid: SESSION_ID }, SECRET, { expiresIn })}`;

describe('GET /posts/:postId — une session non reconnue se dit (#26161)', () => {
  const before = process.env.JWT_SECRET;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    process.env.JWT_SECRET = before;
  });

  const read = async (session: Session, headers: Record<string, string>) => {
    process.env.JWT_SECRET = SECRET;
    const prisma = {
      post: { findFirst: jest.fn(async () => null) },
      user: { findUnique: jest.fn(async () => null) },
      userSession: { findFirst: jest.fn(session), findUnique: jest.fn(session) },
      participant: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaClient;
    app = Fastify({ logger: false });
    const optional = createUnifiedAuthMiddleware(prisma, { requireAuth: false, allowAnonymous: true });
    registerCoreRoutes(app, prisma, createUnifiedAuthMiddleware(prisma, { requireAuth: true }), optional);
    await app.ready();
    const response = await app.inject({ method: 'GET', url: `/posts/${POST_ID}`, headers });
    return { status: response.statusCode, body: response.json() as Record<string, unknown> };
  };

  it.each([
    ['jeton expiré', revoked, token(-60)],
    ['jeton illisible', revoked, 'Bearer pas-un-jeton'],
    ['session révoquée', revoked, token(3600)],
  ])('%s : 404 inchangé, et la raison', async (_label, session, authorization) => {
    const { status, body } = await read(session, { authorization });
    expect(status).toBe(404);
    expect(body).toMatchObject({ success: false, code: 'POST_NOT_FOUND', reason: 'SESSION_NOT_RECOGNIZED' });
  });

  it('sans jeton : aucune raison', async () => {
    const { status, body } = await read(revoked, {});
    expect(status).toBe(404);
    expect(body.code).toBe('POST_NOT_FOUND');
    expect(body).not.toHaveProperty('reason');
  });

  it('session illisible par une panne : la publication n’est pas dite absente', async () => {
    const { status, body } = await read(unreadable, { authorization: token(3600) });
    expect(status).toBe(503);
    expect(body.code).toBe('AUTH_UNAVAILABLE');
    expect(body).not.toHaveProperty('reason');
  });
});
