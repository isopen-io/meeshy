import { describe, expect, test } from 'bun:test';

import { RELATION_CHECK_ERROR_CODES } from '@meeshy/shared/types/relation-check';

import { askRelationCheck, RELATION_CHECK_REFUSALS } from './relation-check';
import type { ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * « TU VAS BIEN ? » ET « DISPO POUR UN APPEL ? » (#25271, iso `RelationCheckService.ask` d'iOS #25269) — la demande
 * part vers la route de la personne avec son seul type ; chaque refus de la passerelle se dit par son nom, et « déjà
 * demandé » n'est pas un échec : la personne a bien une demande en cours.
 */

const PEER = '65a1b2c3d4e5f60718293a4b';

function transport(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const port = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return reply as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport: port }, calls };
}

const refused = (code: string, status: number) => ({ ok: false, code, status, error: 'refus' }) as unknown as ApiResult<unknown>;

describe('demander « Tu vas bien ? » / « Dispo pour un appel ? »', () => {
  for (const kind of ['wellbeing', 'call'] as const) {
    test(`« ${kind} » part vers la route de la personne, son type pour seul corps`, async () => {
      const { deps, calls } = transport({ ok: true, data: { askId: '0123456789abcdef0123456789abcdef', kind, askedAt: '2026-12-21T10:00:00.000Z' } });
      expect(await askRelationCheck({ deps, userId: PEER, kind })).toBe('sent');
      expect(calls).toEqual([{ method: 'POST', path: `/api/v1/relations/${PEER}/check/ask`, body: { kind } }]);
    });
  }

  test('déjà demandé il y a moins de 10 minutes : « too-soon », pas un échec', async () => {
    expect(await askRelationCheck({ deps: transport(refused('RELATION_CHECK_TOO_SOON', 429)).deps, userId: PEER, kind: 'call' })).toBe('too-soon');
  });

  test('la loi de la paire refuse : « forbidden »', async () => {
    expect(await askRelationCheck({ deps: transport(refused('RELATION_CHECK_FORBIDDEN', 403)).deps, userId: PEER, kind: 'wellbeing' })).toBe('forbidden');
  });

  test('sans réseau : hors ligne ; un autre échec : non envoyée', async () => {
    expect(await askRelationCheck({ deps: transport({ ok: false, status: 0, error: 'réseau' } as unknown as ApiResult<unknown>).deps, userId: PEER, kind: 'call' })).toBe('offline');
    expect(await askRelationCheck({ deps: transport(refused('RELATION_CHECK_INVALID', 400)).deps, userId: PEER, kind: 'call' })).toBe('failed');
    expect(await askRelationCheck({ deps: transport({ ok: false, status: 503, error: 'boum' } as unknown as ApiResult<unknown>).deps, userId: PEER, kind: 'call' })).toBe('unavailable');
  });
});

describe('les refus nommés', () => {
  test('sont ceux du contrat, à la lettre', () => {
    expect(Object.keys(RELATION_CHECK_REFUSALS).sort()).toEqual([RELATION_CHECK_ERROR_CODES.FORBIDDEN, RELATION_CHECK_ERROR_CODES.TOO_SOON].sort());
  });
});
