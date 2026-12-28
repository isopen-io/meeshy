import { describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '../api/http';

import { createTranslationPost } from './request-post';

/** UNE SUITE DE MESSAGES SE DEMANDE EN UN ENVOI (C19) — combien de `POST` partent, et ce que chaque demande reçoit. */
const message = (id: string) => ({ kind: 'message', id }) as const;
type Body = { readonly target?: { readonly id: string }; readonly targets?: readonly { readonly id: string; readonly kind: string }[]; readonly targetLanguage: string };

function gateway(answer: (body: Body) => ApiResult<unknown>) {
  const bodies: Body[] = [];
  const account = { id: 'u1' as string | null };
  const transport = {
    request: async ({ body }: HttpRequest) => {
      bodies.push(body as Body);
      return answer(body as Body);
    },
  } as unknown as HttpTransport;
  return { bodies, account, post: createTranslationPost({ transport, identity: () => account.id }) };
}

const groups = (body: Body): ApiResult<unknown> =>
  body.targets === undefined
    ? { ok: true, data: { id: body.target?.id } }
    : { ok: true, data: body.targets.map((target) => (target.id === 'm2' ? { target, refusal: { status: 403, code: 'TRANSLATION_REQUESTER_CONSENT_REQUIRED' } } : { target, request: { id: target.id } })) };

describe('une suite de messages', () => {
  test('part en UN envoi, et chaque demande reçoit sa réponse ou son refus', async () => {
    const { post, bodies } = gateway(groups);
    const answers = await Promise.all(['m1', 'm2', 'm3'].map((id) => post(message(id), 'fr')));
    expect(bodies).toEqual([{ targets: ['m1', 'm2', 'm3'].map(message), targetLanguage: 'fr' }]);
    expect(answers[0]).toEqual({ ok: true, data: { id: 'm1' } });
    expect(answers[1]).toMatchObject({ ok: false, status: 403, code: 'TRANSLATION_REQUESTER_CONSENT_REQUIRED' });
    expect(answers[2]).toEqual({ ok: true, data: { id: 'm3' } });
  });

  test('au-delà de vingt cibles, un second envoi ; une autre langue a le sien', async () => {
    const { post, bodies } = gateway(groups);
    await Promise.all([...Array.from({ length: 22 }, (_, i) => post(message(`x${i}`), 'fr')), post(message('es1'), 'es')]);
    expect(bodies.map((body) => body.targets?.length ?? 1)).toEqual([20, 2, 1]);
  });

  test('une demande seule garde l’envoi d’aujourd’hui', async () => {
    const { post, bodies } = gateway(groups);
    await post(message('m1'), 'fr');
    expect(bodies).toEqual([{ target: message('m1'), targetLanguage: 'fr' }]);
  });

  test('une passerelle d’avant refuse le lot : chacune part seule, et le lot n’est plus tenté', async () => {
    const { post, bodies } = gateway((body) => (body.targets === undefined ? { ok: true, data: { id: body.target?.id } } : { ok: false, status: 400, error: 'non' }));
    const first = await Promise.all([post(message('m1'), 'fr'), post(message('m3'), 'fr')]);
    await Promise.all([post(message('m4'), 'fr'), post(message('m5'), 'fr')]);
    expect(first.every((answer) => answer.ok)).toBe(true);
    expect(bodies.map((body) => (body.targets === undefined ? 'seule' : 'lot'))).toEqual(['lot', 'seule', 'seule', 'seule', 'seule']);
  });

  test('un élément absent de la réponse part seul ; une panne va à toutes', async () => {
    const partial = gateway((body) => (body.targets === undefined ? { ok: true, data: { id: body.target?.id } } : { ok: true, data: [{ target: body.targets[0], request: { id: 'm1' } }] }));
    expect((await Promise.all([partial.post(message('m1'), 'fr'), partial.post(message('m3'), 'fr')])).map((answer) => answer.ok)).toEqual([true, true]);
    expect(partial.bodies).toHaveLength(2);
    const down = gateway(() => ({ ok: false, status: 503, error: 'panne' }));
    expect((await Promise.all([down.post(message('m1'), 'fr'), down.post(message('m3'), 'fr')])).map((answer) => answer.ok)).toEqual([false, false]);
    expect(down.bodies).toHaveLength(1);
  });

  test('un compte fermé avant le départ n’envoie rien sous le suivant', async () => {
    const { post, bodies, account } = gateway(groups);
    const asked = post(message('m1'), 'fr');
    account.id = 'u2';
    expect((await asked).ok).toBe(false);
    expect(bodies).toEqual([]);
  });
});
