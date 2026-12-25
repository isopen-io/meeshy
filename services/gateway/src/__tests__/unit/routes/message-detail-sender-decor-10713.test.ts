/**
 * #10713 — `GET /messages/:messageId` sert le contour ÉQUIPÉ de l'AUTEUR,
 * comme la liste et `message:new` : `sender.profileDecor.avatarRing`. C'est la
 * porte que l'extension de notification emprunte pour pré-remplir la bulle
 * au démarrage à froid. Son `select` ne charge pas `equippedAvatarRing` sur
 * l'utilisateur imbriqué, et son schéma ne déclare pas `profileDecor` sur
 * l'expéditeur : la bulle pré-remplie perd le contour que la liste venait de
 * recevoir. Charge ADDITIVE : sans contour, sans compte, ou contour sorti du
 * registre ⇒ aucune clé. La colonne brute ne part jamais.
 *
 * Deux témoins, parce qu'un double Prisma rend ce qu'on lui dit quel que soit
 * le `select` : un témoin de VALEUR sur la réponse, un témoin de PROJECTION
 * sur la requête qui l'a produite.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';

import { registerMessagesReadRoutes } from '../../../routes/messages-reads';

const READER = '507f1f77bcf86cd799439011';
const MESSAGE = '507f1f77bcf86cd799439033';
const CONVERSATION = '507f1f77bcf86cd799439022';
const AUTHOR = '507f1f77bcf86cd799439044';
const AUTHOR_USER = '507f1f77bcf86cd799439055';
const ME = 'cccccccccccccccccccccc01';

type Row = Record<string, unknown>;

/** L'expéditeur tel que le `select` de la route le charge — colonne équipée posée quand le témoin la veut. */
const senderFor = (equippedAvatarRing: string | null | undefined, withAccount = true): Row =>
  withAccount
    ? {
        id: AUTHOR,
        userId: AUTHOR_USER,
        type: 'user',
        displayName: 'Ana',
        avatar: null,
        isOnline: false,
        user: {
          id: AUTHOR_USER,
          username: 'ana',
          avatar: null,
          isOnline: false,
          ...(equippedAvatarRing === undefined ? {} : { equippedAvatarRing }),
        },
      }
    : { id: AUTHOR, userId: null, type: 'anonymous', displayName: 'Invité', avatar: null, isOnline: false, user: null };

async function detail(equippedAvatarRing: string | null | undefined, withAccount = true) {
  const row: Row = {
    id: MESSAGE, conversationId: CONVERSATION, senderId: AUTHOR, content: 'salut', originalLanguage: 'fr',
    messageType: 'text', messageSource: 'user', origin: null, isEdited: false, editedAt: null, thirdPartyEditorId: null,
    thirdPartyEditorRole: null, deletedAt: null, replyToId: null, forwardedFromId: null, forwardedFromConversationId: null,
    expiresAt: null, ephemeralDuration: null, viewOnceBurnedAt: null, maxViewOnceCount: null, viewOnceCount: 0,
    isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null, pinnedAt: null,
    pinnedBy: null, validatedMentions: [], reactionSummary: {}, reactionCount: 0, translations: {}, metadata: null,
    encryptedContent: null, encryptionMetadata: null,
    createdAt: new Date('2026-07-02T10:00:00.000Z'), updatedAt: new Date('2026-07-02T10:00:00.000Z'),
    sender: senderFor(equippedAvatarRing, withAccount),
    conversation: { participants: [{ id: ME, userId: READER, conversationId: CONVERSATION, joinedAt: new Date(0), shareLinkId: null, permissions: null }] },
    attachments: [],
  };
  const findFirstCalls: unknown[] = [];
  const known: Readonly<Record<string, () => unknown>> = {
    'message.findFirst': () => row,
    'message.findUnique': () => row,
    'messageStatusEntry.findFirst': () => null,
    'messageStatusEntry.findMany': () => [],
    'participant.findMany': () => [{ id: ME }, { id: AUTHOR }],
    'participant.count': () => 2,
  };
  const prisma = new Proxy({}, {
    get: (_target, table: string) => new Proxy({}, {
      get: (_model, method: string) => async (args?: unknown) => {
        if (table === 'message' && method === 'findFirst') findFirstCalls.push(args);
        return (known[`${table}.${method}`] ?? (() => (method === 'findMany' ? [] : null)))();
      },
    }),
  });
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  const requiredAuth = async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, isAnonymous: false, type: 'registered', userId: READER, registeredUser: { id: READER, role: 'USER' } } });
  };
  registerMessagesReadRoutes(app, { prisma, requiredAuth } as never);
  const response = await app.inject({ method: 'GET', url: `/messages/${MESSAGE}` });
  await app.close();
  return { status: response.statusCode, body: response.json(), text: response.body, findFirstCalls };
}

describe('#10713 — GET /messages/:messageId sert le contour de l’auteur', () => {
  it('sert sender.profileDecor.avatarRing résolu au registre, jamais la colonne brute', async () => {
    const { status, body, text } = await detail('contours-essentiels/filet');
    expect(status).toBe(200);
    expect(body.data.sender.profileDecor).toEqual({
      avatarRing: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null },
    });
    expect(text).not.toContain('equippedAvatarRing');
  });

  it('demande equippedAvatarRing au chargement de l’expéditeur', async () => {
    const { findFirstCalls } = await detail('contours-essentiels/filet');
    const [call] = findFirstCalls as Array<{ select?: { sender?: { select?: { user?: { select?: Record<string, unknown> } } } } }>;
    expect(call?.select?.sender?.select?.user?.select).toMatchObject({ equippedAvatarRing: true });
  });

  it('sans contour équipé, aucune clé — l’avatar d’avant, sans erreur', async () => {
    const { status, body } = await detail(null);
    expect(status).toBe(200);
    expect(body.data.sender).not.toHaveProperty('profileDecor');
  });

  it('un contour sorti du registre ne sert aucune clé', async () => {
    const { status, body } = await detail('disparu/rien');
    expect(status).toBe(200);
    expect(body.data.sender).not.toHaveProperty('profileDecor');
  });

  it('un auteur sans compte ne porte aucun décor', async () => {
    const { status, body } = await detail(undefined, false);
    expect(status).toBe(200);
    expect(body.data.sender).not.toHaveProperty('profileDecor');
  });
});
