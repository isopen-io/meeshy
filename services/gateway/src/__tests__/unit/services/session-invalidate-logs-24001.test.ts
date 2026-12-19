/**
 * #24001 — `invalidateSession` ne révoque pas en silence : une écriture qui
 * lève rend `false` ET se journalise en `error`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

const mockError = jest.fn();
jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: (...args: unknown[]) => mockError(...args) })),
  },
}));

import { initSessionService, invalidateSession } from '../../../services/SessionService';

describe('invalidateSession (#24001)', () => {
  it('une écriture qui lève rend false et laisse une trace en error, avec la session et le motif', async () => {
    initSessionService({ userSession: { updateMany: jest.fn<any>(async () => { throw new Error('base'); }) } } as never);

    const closed = await invalidateSession('507f1f77bcf86cd799439012', 'token_replay');

    expect(closed).toBe(false);
    expect(mockError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ sessionId: '507f1f77bcf86cd799439012', reason: 'token_replay' })
    );
  });
});
