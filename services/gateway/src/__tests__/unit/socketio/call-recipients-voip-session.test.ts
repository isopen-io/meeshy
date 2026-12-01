/**
 * Un jeton VoIP ne compte que s'il vit avec une SESSION valide (#19224, suivi de #18910).
 *
 * `resolveVoipCapableUsers` choisit le type de poussée d'un appel entrant : VoIP si le callee a un jeton VoIP
 * actif, alerte APNs sinon. L'envoi, lui, ne garde que les jetons des sessions vivantes
 * (`keepTokensOfLiveSessions`) : un jeton resté après une déconnexion faisait donc choisir VoIP, puis l'envoi
 * ne trouvait plus rien à réveiller — l'appel sonnait dans le vide au lieu de retomber sur l'alerte.
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveVoipCapableUsers } from '../../../socketio/call-recipients';

type Token = { userId: string; sessionId: string | null };
type Session = { id: string; userId: string };

const world = (tokens: Token[], liveSessions: Session[], options: { sessionReadFails?: boolean } = {}) => {
  const prisma = {
    pushToken: { findMany: jest.fn(async () => tokens) },
    userSession: {
      findMany: jest.fn(async (query: { where: { OR: Array<{ id?: { in: string[] }; userId?: { in: string[] } }> } }) => {
        if (options.sessionReadFails) throw new Error('mongo down');
        const ids = new Set(query.where.OR.flatMap((clause) => clause.id?.in ?? []));
        const users = new Set(query.where.OR.flatMap((clause) => clause.userId?.in ?? []));
        return liveSessions.filter((session) => ids.has(session.id) || users.has(session.userId));
      }),
    },
  };
  return prisma as unknown as PrismaClient;
};

describe('resolveVoipCapableUsers — la session tient le jeton', () => {
  it('un jeton VoIP dont la session est close ne rend pas le callee joignable en VoIP', async () => {
    const prisma = world([{ userId: 'u1', sessionId: 's-closed' }], []);

    expect([...(await resolveVoipCapableUsers(prisma, ['u1']))]).toEqual([]);
  });

  it('un jeton VoIP dont la session est valide le rend joignable', async () => {
    const prisma = world([{ userId: 'u1', sessionId: 's1' }], [{ id: 's1', userId: 'u1' }]);

    expect([...(await resolveVoipCapableUsers(prisma, ['u1']))]).toEqual(['u1']);
  });

  it('un jeton sans session (client ancien) compte tant que le compte garde une session valide', async () => {
    const prisma = world(
      [{ userId: 'u1', sessionId: null }, { userId: 'u2', sessionId: null }],
      [{ id: 's9', userId: 'u1' }]
    );

    expect([...(await resolveVoipCapableUsers(prisma, ['u1', 'u2']))]).toEqual(['u1']);
  });

  it('une lecture des sessions en échec garde le verdict des jetons (la sonnerie part)', async () => {
    const prisma = world([{ userId: 'u1', sessionId: 's-closed' }], [], { sessionReadFails: true });

    expect([...(await resolveVoipCapableUsers(prisma, ['u1']))]).toEqual(['u1']);
  });
});
