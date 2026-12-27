/**
 * `GET /calls/active?absence=ok` — « AUCUN APPEL » EST UNE RÉPONSE, PAS UNE ERREUR (#10136, #26649).
 *
 * La sonde de reprise rend 404 quand rien n'est à reprendre, c'est-à-dire presque toujours : chaque lecture écrit une
 * erreur dans la console du navigateur. Un client qui sait lire l'absence la demande ; les autres gardent leur 404.
 *
 * La VRAIE route sur un vrai Fastify : c'est le schéma de réponse qui décide si `data: null` atteint le fil.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';
import { registerCallsConsultationRoutes } from '../../../routes/calls-consultation';
import type { CallRouteDeps } from '../../../routes/calls-shared';

const ACCOUNT = '507f1f77bcf86cd799439022';
const CALL_ID = '507f1f77bcf86cd799439033';

const callOf = (line: Record<string, unknown>) => ({
  id: CALL_ID,
  conversationId: '507f1f77bcf86cd799439044',
  initiatorId: 'p-other',
  mode: 'sfu',
  status: 'active',
  startedAt: new Date('2026-12-27T10:00:00Z'),
  answeredAt: null,
  endedAt: null,
  metadata: { type: 'audio' },
  participants: [{ id: 'line-1', participantId: 'p-1', leftAt: null, participant: { id: 'p-1', userId: ACCOUNT, user: null }, ...line }],
});

async function probe(url: string, call: unknown) {
  const app = Fastify({ logger: false });
  registerCallsConsultationRoutes(app, {
    prisma: { callSession: { findFirst: jest.fn<any>().mockResolvedValue(call) } },
    callService: {},
    requiredAuth: async (request: { authContext?: unknown }) => {
      request.authContext = { userId: ACCOUNT, type: 'registered', hasFullAccess: true };
    },
  } as unknown as CallRouteDeps);
  await app.ready();
  const response = await app.inject({ method: 'GET', url });
  await app.close();
  return { status: response.statusCode, body: response.json() };
}

describe('GET /calls/active?absence=ok (#10136)', () => {
  it('no call: 200 with `data: null`', async () => {
    expect(await probe('/calls/active?absence=ok', null)).toEqual({ status: 200, body: { success: true, data: null } });
  });

  it('a line that only rings is still not a call to resume', async () => {
    const ringing = callOf({ ringJoinedAt: new Date('2026-12-27T10:00:00Z'), answeredAt: null });
    expect(await probe('/calls/active?absence=ok', ringing)).toEqual({ status: 200, body: { success: true, data: null } });
  });

  it('a live call is served exactly as without the parameter', async () => {
    const plain = await probe('/calls/active', callOf({}));
    const asked = await probe('/calls/active?absence=ok', callOf({}));
    expect(plain.status).toBe(200);
    expect(plain.body.data.id).toBe(CALL_ID);
    expect(asked).toEqual(plain);
  });

  it('without the parameter, or with a value this gateway does not know, the 404 stays', async () => {
    for (const url of ['/calls/active', '/calls/active?absence=autre']) {
      const { status, body } = await probe(url, null);
      expect(status).toBe(404);
      expect(body.success).toBe(false);
    }
  });
});
