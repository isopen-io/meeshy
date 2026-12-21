import { describe, expect, test } from 'bun:test';

import { abortSend, cancellableUpload, isUploading, SEND_CANCELLED } from './send-cancel';

describe('annuler un téléversement en vol (#25141)', () => {
  test('abortSend lève le signal reçu par le téléversement, qui rend SEND_CANCELLED', async () => {
    let received: AbortSignal | undefined;
    const run = cancellableUpload('cm-a', (signal) => {
      received = signal;
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, failure: { ok: false, status: 0, error: 'x', code: 'ABORTED' } })));
    });
    expect(isUploading('cm-a')).toBe(true);
    expect(abortSend('cm-a')).toBe(true);
    const outcome = await run;
    expect(received?.aborted).toBe(true);
    expect(outcome).toMatchObject({ ok: false, failure: { status: 0, code: SEND_CANCELLED } });
    expect(isUploading('cm-a')).toBe(false);
  });

  test('un envoi qui ne téléverse rien ne s’annule pas', () => {
    expect(abortSend('cm-inconnu')).toBe(false);
  });

  test('un téléversement terminé se relâche : annuler ensuite est sans effet', async () => {
    const outcome = await cancellableUpload('cm-b', async () => ({ ok: true, ids: ['att-1'] }));
    expect(outcome).toEqual({ ok: true, ids: ['att-1'] });
    expect(abortSend('cm-b')).toBe(false);
  });

  test('un échec réseau sans annulation garde sa cause', async () => {
    const failure = { ok: false as const, status: 500, error: 'boom' };
    expect(await cancellableUpload('cm-c', async () => ({ ok: false, failure }))).toEqual({ ok: false, failure });
  });

  test('deux envois en vol s’annulent chacun SEUL', async () => {
    const waits: Array<() => void> = [];
    const mk = (id: string) =>
      cancellableUpload(id, (signal) => new Promise((resolve) => {
        waits.push(() => resolve({ ok: true, ids: [id] }));
        signal.addEventListener('abort', () => resolve({ ok: false, failure: { ok: false, status: 0, error: 'a', code: 'ABORTED' } }));
      }));
    const a = mk('cm-1');
    const b = mk('cm-2');
    abortSend('cm-1');
    waits[1]!();
    expect((await a).ok).toBe(false);
    expect(await b).toEqual({ ok: true, ids: ['cm-2'] });
  });
});
