import { describe, expect, it, jest } from '@jest/globals';
import { candidatsDePseudo, pseudoIndisponible } from '../../../utils/username-candidates';
import { generateUsername } from '../../auth/registration-identity';
import { createSession, initSessionService } from '../../SessionService';
import { admitConversationMember } from '../../conversations/memberAdmission';
import { ADDABLE_ACCOUNT_WHERE } from '../../relations/usableAccount';
import { agentInvitationRefusal } from '../exclusions';

const requestContext = { ip: '127.0.0.1', geoData: null, deviceInfo: null } as never;
const agentRow = { id: 'agent', username: 'meeshy_ia', role: 'AGENT' };

describe('le pseudo de l’agent n’appartient à personne d’autre', () => {
  it('compte comme pris, sans interroger la base, casse et ponctuation comprises', () => {
    expect(['meeshy_ia', 'Meeshy.IA', 'MEESHY-ia', 'agent_meeshy'].map(pseudoIndisponible)).toEqual([true, true, true, true]);
    expect(['meeshy_fan', 'mia', 'awa'].map(pseudoIndisponible)).toEqual([false, false, false]);
  });

  it('n’est jamais proposé en rechange', () => {
    expect(candidatsDePseudo('meeshy_ia')).not.toContain('meeshy_ia_');
  });

  it('n’est jamais généré d’après un nom affiché', async () => {
    const lookup = { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null) };
    const generated = await generateUsername(lookup as never, { displayName: 'Meeshy IA' });
    expect(pseudoIndisponible(generated)).toBe(false);
  });
});

describe('le compte de l’agent n’ouvre aucune session', () => {
  it('refuse, et n’écrit rien', async () => {
    const create = jest.fn();
    initSessionService({
      user: { findUnique: jest.fn(async () => ({ birthDate: null, role: 'AGENT', username: 'meeshy_ia' })) },
      userSession: { create, findMany: jest.fn(async () => []), updateMany: jest.fn(), count: jest.fn(async () => 0) },
    } as never);
    await expect(createSession({ userId: 'agent', token: 'a'.repeat(64), requestContext })).rejects.toMatchObject({ statusCode: 401 });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('personne ne fait entrer l’agent dans une conversation', () => {
  it('la porte d’ajout le traite comme un compte introuvable', async () => {
    const participantCreate = jest.fn();
    const verdict = await admitConversationMember(
      {
        prisma: { user: { findFirst: jest.fn(async () => agentRow) }, participant: { create: participantCreate } } as never,
        io: undefined as never,
        joinRoom: null,
        notificationService: null,
        engagement: {} as never,
        communityBudget: null,
      },
      { conversationId: 'c1', conversation: null, userId: 'agent', currentUserId: undefined, addedBy: {} as never, community: null },
    );
    expect(verdict).toEqual({ userId: 'agent', outcome: 'not-found' });
    expect(participantCreate).not.toHaveBeenCalled();
  });

  it('les portes de communauté ne le voient pas', () => {
    expect(ADDABLE_ACCOUNT_WHERE).toMatchObject({ isActive: true, role: { not: 'AGENT' } });
  });

  it('une création le refuse : introuvable dans un groupe, à activer dans un tête-à-tête', () => {
    const person = { username: 'awa', role: 'USER' };
    expect(agentInvitationRefusal({ type: 'group', accounts: [person, agentRow] })).toMatchObject({ statusCode: 404 });
    expect(agentInvitationRefusal({ type: 'direct', accounts: [person, agentRow] })).toMatchObject({ statusCode: 409, code: 'AGENT_ACTIVATION_REQUIRED' });
    expect(agentInvitationRefusal({ type: 'group', accounts: [person, { username: 'meeshy_ia', role: 'USER' }] })).toBeNull();
  });
});
