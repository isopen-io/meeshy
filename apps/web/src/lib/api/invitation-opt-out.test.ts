import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { invitationOptOutFailureOf, optOutOfInvitations, type InvitationOptOutLink, type InvitationOptOutResult } from './invitation-opt-out';

/**
 * LA DÉSINSCRIPTION DES INVITATIONS (#19321) — l'empreinte et sa clé, relevées
 * dans le lien de l'e-mail, partent dans le CORPS d'un POST public, jamais
 * dans une adresse journalisée et jamais en clair (l'adresse ne voyage pas).
 */

const LINK: InvitationOptOutLink = { address: 'a'.repeat(64), key: 'b'.repeat(64) };

function transportReplying(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const transport = (async () => reply) as unknown as HttpTransport;
  transport.request = (async (request: HttpRequest) => {
    calls.push(request);
    return reply;
  }) as HttpTransport['request'];
  return { calls, deps: { source: 'gateway' as const, transport } };
}

describe('optOutOfInvitations', () => {
  test('POST, empreinte et clé dans le corps, rend la confirmation de désinscription', async () => {
    const { calls, deps } = transportReplying({ ok: true, data: { optedOut: true } });
    const result: ApiResult<InvitationOptOutResult> = await optOutOfInvitations(deps, LINK);
    expect(calls).toEqual([{ method: 'POST', path: '/api/v1/invitations/email/opt-out', body: { address: LINK.address, key: LINK.key } }]);
    expect(result).toEqual({ ok: true, data: { optedOut: true } });
  });

  test('un refus de la passerelle est transmis tel quel', async () => {
    const refusal: ApiResult<unknown> = { ok: false, status: 404, error: 'Invitation introuvable', code: 'INVITATION_NOT_FOUND' };
    const { deps } = transportReplying(refusal);
    expect(await optOutOfInvitations(deps, LINK)).toEqual(refusal);
  });

  test('une réponse illisible est un échec nommé, jamais une confirmation devinée', async () => {
    for (const data of [{ optedOut: 'oui' }, {}]) {
      const { deps } = transportReplying({ ok: true, data });
      const result = await optOutOfInvitations(deps, LINK);
      expect(result.ok).toBe(false);
    }
  });
});

describe('invitationOptOutFailureOf', () => {
  test('une clé forgée ou un corps refusé se distingue d’une panne', () => {
    expect(invitationOptOutFailureOf({ ok: false, status: 404, error: 'x', code: 'INVITATION_NOT_FOUND' })).toBe('invalid');
    expect(invitationOptOutFailureOf({ ok: false, status: 404, error: 'x' })).toBe('invalid');
    expect(invitationOptOutFailureOf({ ok: false, status: 400, error: 'x', code: 'VALIDATION_ERROR' })).toBe('invalid');
    expect(invitationOptOutFailureOf({ ok: false, status: 400, error: 'x' })).toBe('invalid');
  });

  test('les refus qui ne tiennent pas au lien gardent le geste pour réessayer', () => {
    expect(invitationOptOutFailureOf({ ok: false, status: 429, error: 'x' })).toBe('rate-limited');
    expect(invitationOptOutFailureOf({ ok: false, status: 0, error: 'x' })).toBe('offline');
    expect(invitationOptOutFailureOf({ ok: false, status: 500, error: 'x' })).toBe('unavailable');
    expect(invitationOptOutFailureOf({ ok: false, status: 503, error: 'x' })).toBe('unavailable');
  });
});
