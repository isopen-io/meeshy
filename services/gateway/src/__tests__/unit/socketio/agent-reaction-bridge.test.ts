/**
 * Une réaction d'agent n'a qu'un auteur possible : le compte officiel (#24282).
 *
 * @jest-environment node
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { handleAgentReaction, type AgentReactionBridgeDeps, type AgentReactionPayload } from '../../../socketio/agent-reaction-bridge';

const AGENT = '507f1f77bcf86cd799439012';
const REACTION: AgentReactionPayload = {
  type: 'agent:reaction',
  conversationId: '507f1f77bcf86cd799439011',
  asUserId: AGENT,
  targetMessageId: '507f1f77bcf86cd799439014',
  emoji: '👍',
};

const depsWith = (officialAgentId: () => Promise<string | null>) => {
  const findFirst = jest.fn<any>().mockResolvedValue(null);
  const deps = {
    prisma: { participant: { findFirst } },
    manager: {},
    notificationService: { createReactionNotification: jest.fn() },
    officialAgentId,
  } as unknown as AgentReactionBridgeDeps;
  return { deps, findFirst };
};

describe('handleAgentReaction — la garde d’auteur', () => {
  it.each([
    ['un vrai membre', async () => '507f1f77bcf86cd7994390ff'],
    ['tout le monde tant que le compte n’existe pas', async () => null],
    ['tout le monde quand le compte est illisible', async () => Promise.reject(new Error('mongo'))],
  ])('refuse %s avant toute lecture', async (_cas, officialAgentId) => {
    const { deps, findFirst } = depsWith(officialAgentId as () => Promise<string | null>);
    await handleAgentReaction(deps, REACTION);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('laisse le compte officiel atteindre la porte de participation', async () => {
    const { deps, findFirst } = depsWith(async () => AGENT);
    await handleAgentReaction(deps, REACTION);
    expect(findFirst).toHaveBeenCalled();
  });
});
