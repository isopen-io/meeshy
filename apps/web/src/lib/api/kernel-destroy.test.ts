import { describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from './http';
import { confirmKernelDestroy, kernelAccountHasPassword, kernelDestroyFailureOf, sendKernelPasswordLink } from './kernel-destroy';

/** `/kernel/destroy` (#26091) : le mot de passe part avec le jeton, et chaque refus a son sens. */

function wire(...replies: readonly ApiResult<unknown>[]) {
  const sent: HttpRequest[] = [];
  const request = async (call: HttpRequest) => {
    sent.push(call);
    return replies[sent.length - 1] ?? { ok: true, data: null };
  };
  return { sent, deps: { source: 'gateway', transport: { request } as unknown as HttpTransport } as const };
}

const refusal = (status: number, code?: string): ApiFailure => ({ ok: false, status, error: 'x', ...(code === undefined ? {} : { code }) });

describe('confirmer l’effacement', () => {
  test('envoie le jeton et le mot de passe dans le corps', async () => {
    const { deps, sent } = wire();
    expect((await confirmKernelDestroy(deps, 'tok', 'secret')).ok).toBe(true);
    expect(sent.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      { method: 'POST', path: '/api/v1/me/kernel/destroy/confirm', body: { token: 'tok', password: 'secret' } },
    ]);
  });

  const REFUSALS = [
    [400, 'INVALID_PASSWORD', 'wrong-password'],
    [400, 'PASSWORD_REQUIRED', 'wrong-password'],
    [409, 'PASSWORD_NOT_SET', 'no-password'],
    [400, 'KERNEL_INVALID_INPUT', 'invalid'],
    [410, 'KERNEL_VAULT_DESTROYED', 'gone'],
    [401, undefined, 'signed-out'],
    [429, 'RATE_LIMIT_EXCEEDED', 'rate-limited'],
    [503, 'KERNEL_DESTROY_UNAVAILABLE', 'unavailable'],
    [0, undefined, 'offline'],
  ] as const;
  for (const [status, code, expected] of REFUSALS) {
    test(`${status} ${code ?? 'sans code'} se lit « ${expected} »`, () => {
      expect(kernelDestroyFailureOf(refusal(status, code))).toBe(expected);
    });
  }
});

describe('le lien pour créer un mot de passe', () => {
  test('part à l’adresse que la passerelle connaît', async () => {
    const { deps, sent } = wire({ ok: true, data: { user: { email: 'awa@example.com' } } });
    expect((await sendKernelPasswordLink(deps)).ok).toBe(true);
    expect(sent.at(-1)).toMatchObject({ method: 'POST', path: '/api/v1/auth/forgot-password', body: { email: 'awa@example.com' } });
  });

  test('sans adresse connue, rien ne part', async () => {
    const { deps, sent } = wire({ ok: true, data: { user: { email: null } } });
    expect((await sendKernelPasswordLink(deps)).ok).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe('le compte a-t-il un mot de passe ?', () => {
  for (const hasPassword of [true, false])
    test(`la passerelle le dit : ${hasPassword}`, async () => {
      const { deps, sent } = wire({ ok: true, data: { user: { id: 'u', security: { hasPassword } } } });
      expect(await kernelAccountHasPassword(deps)).toBe(hasPassword);
      expect(sent.map(({ method, path }) => [method, path])).toEqual([['GET', '/api/v1/me?fields=id&expand=security']]);
    });

  test('un refus ou une réponse muette reste inconnu', async () => {
    expect(await kernelAccountHasPassword(wire(refusal(503)).deps)).toBe(null);
    expect(await kernelAccountHasPassword(wire({ ok: true, data: { user: { id: 'u' } } }).deps)).toBe(null);
  });
});
