import { describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import type { SendMessageBody } from '@/lib/api/messages';

import { planSend, type SendGrouping, type SendPayload, type SendTarget } from './send-sheet-plan';
import { createSendRun, pendingKeysOf, type ReadyMedia, type SendRunSnapshot, type SendSheetPorts } from './send-sheet-run';
import { sendToastOf } from './send-toast';

/** UN FICHIER S'ANNULE SEUL (#26814) — les autres partent, dans l'ordre ; tout annulé, rien ne part. */
type Uploading = { readonly names: readonly string[]; readonly finish: (failure?: ApiResult<never>) => Promise<void> };

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const file = (name: string): File => new File([new Uint8Array(2)], name, { type: 'image/png' });
const conversation = (id: string): SendTarget => ({ kind: 'conversation', conversationId: id, label: id });

/** Des téléversements que le témoin termine ; un fichier dont le signal tombe quitte le lot, comme sous les vrais ports. */
function heldPorts() {
  const uploads: Uploading[] = [];
  const messages: { readonly to: string; readonly body: SendMessageBody }[] = [];
  const published: string[] = [];
  let cid = 0;
  const held = <T,>(names: readonly string[], result: () => ApiResult<T>): Promise<ApiResult<T>> =>
    new Promise((resolve) => {
      uploads.push({
        names,
        finish: async (failure) => {
          resolve(failure ?? result());
          await turn();
        },
      });
    });
  const nothing = async (): Promise<ApiResult<never>> => ({ ok: false, status: 400, error: 'hors sujet' });
  const ports: SendSheetPorts = {
    online: () => true,
    openDirect: nothing,
    openGroup: nothing,
    forward: async () => ({ ok: false, error: 'hors sujet' }),
    sendMessage: async (sent) => {
      messages.push({ to: sent.conversationId, body: sent.body });
      return { ok: true, data: { id: `m-${messages.length}`, conversationId: sent.conversationId, createdAt: '2026-12-29T10:00:00.000Z' } };
    },
    uploadFiles: (files, signals) => {
      const leaving = files.filter((_, index) => signals?.[index]?.aborted !== true);
      if (leaving.length === 0) return Promise.resolve({ ok: true, data: { attachmentIds: [] } });
      return held(
        leaving.map(({ name }) => name),
        () => ({ ok: true, data: { attachmentIds: files.flatMap(({ name }, index) => (signals?.[index]?.aborted === true ? [] : [`att-${name}`])) } }),
      );
    },
    fetchFile: async () => null,
    uploadMedia: (one, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => resolve({ ok: false, status: 0, error: 'annulé', code: 'ABORTED' }));
        void held<ReadyMedia>([one.name], () => ({ ok: true, data: { postMediaId: `pm-${one.name}`, fileUrl: 'u', mimeType: 'image/png' } })).then(resolve);
      }),
    publishMedia: async ({ media }) => {
      published.push(media.postMediaId);
      return { ok: true, data: { id: 'p' } };
    },
    publishFromAttachment: nothing,
    repost: nothing,
    createTextPost: nothing,
    newClientMessageId: () => `cid-${(cid += 1)}`,
  };
  return { ports, uploads, messages, published };
}

function sending(names: readonly string[], options: { readonly targets?: readonly SendTarget[]; readonly caption?: string; readonly grouping?: SendGrouping; readonly resume?: SendRunSnapshot } = {}) {
  const held = heldPorts();
  const payload: SendPayload = { kind: 'files', files: names.map(file) };
  const planned = planSend({ payload, targets: options.targets ?? [conversation('c1')], caption: options.caption ?? '', viewerId: 'me', ...(options.grouping === undefined ? {} : { grouping: options.grouping }) });
  if (!planned.ok) throw new Error('plan refusé');
  const run = createSendRun({ entries: planned.entries, payload, language: 'fr', ports: held.ports, ...(options.resume === undefined ? {} : { resume: options.resume }) });
  const states = () => Object.values(run.getState().statuses).map(({ state }) => state);
  return { ...held, run, states, entries: planned.entries, payload };
}

const attachmentsOf = (body: SendMessageBody | undefined): unknown => body?.attachmentIds;

describe('ensemble : un message de fichiers', () => {
  test('le fichier annulé ne part pas ; le message porte les autres, dans l’ordre, avec sa légende', async () => {
    const { run, uploads, messages, states } = sending(['a', 'b', 'c'], { caption: 'Regarde' });
    const done = run.start();
    await turn();
    expect(run.withdraw(1)).toBe(true);
    expect(run.getState().withdrawn).toEqual([1]);
    await uploads[0]!.finish();
    await done;
    expect(messages.map(({ body }) => attachmentsOf(body))).toEqual([['att-a', 'att-c']]);
    expect(messages[0]?.body.content).toBe('Regarde');
    expect(states()).toEqual(['sent']);
  });

  test('une fois les fichiers arrivés, plus aucun ne s’annule : le geste ne ment pas', async () => {
    const { run, uploads, messages } = sending(['a', 'b'], { targets: [conversation('c1'), conversation('c2')] });
    const done = run.start();
    await turn();
    await uploads[0]!.finish();
    expect(run.getState().arrived).toEqual([0, 1]);
    expect(run.withdraw(0)).toBe(false);
    await done;
    expect(run.getState().withdrawn).toEqual([]);
    expect(messages.map(({ body }) => body.copyAttachmentsFromMessageId ?? body.attachmentIds)).toEqual([['att-a', 'att-b'], 'm-1']);
  });

  test('tout annulé : aucun message, la légende non plus, et l’envoi ne se dit ni parti ni échoué', async () => {
    const { run, uploads, messages, states } = sending(['a', 'b'], { caption: 'Regarde', targets: [conversation('c1'), conversation('c2')] });
    const done = run.start();
    await turn();
    run.withdraw(0);
    run.withdraw(1);
    expect(states()).toEqual(['cancelled', 'cancelled']);
    await uploads[0]!.finish();
    await done;
    expect(messages).toEqual([]);
    expect(states()).toEqual(['cancelled', 'cancelled']);
    expect(run.getState().phase).toBe('done');
    expect(pendingKeysOf(run.getState())).toEqual([]);
    expect(sendToastOf({ id: 'x', viewerId: 'me', run, labels: {}, entries: [], payload: { kind: 'text', text: '' } })).toBeNull();
  });

  test('le fichier qui fait échouer l’envoi se retire, et « Réessayer » envoie les autres', async () => {
    const { run, uploads, messages, states } = sending(['a', 'b']);
    const failed = run.start();
    await turn();
    await uploads[0]!.finish({ ok: false, status: 503, error: 'indisponible' });
    await failed;
    expect(states()).toEqual(['failed']);
    expect(run.withdraw(0)).toBe(true);
    const again = run.retryFailed();
    await turn();
    expect(uploads[1]?.names).toEqual(['b']);
    await uploads[1]!.finish();
    await again;
    expect(messages.map(({ body }) => attachmentsOf(body))).toEqual([['att-b']]);
  });
});

describe('séparément : un message par fichier', () => {
  test('le premier fichier annulé cède sa légende au suivant ; un fichier pas encore parti est sauté', async () => {
    const { run, uploads, messages } = sending(['a', 'b', 'c'], { caption: 'Regarde', grouping: 'separate' });
    const done = run.start();
    await turn();
    run.withdraw(0);
    run.withdraw(2);
    await uploads[0]!.finish();
    await uploads[1]!.finish();
    await done;
    expect(uploads.map(({ names }) => names)).toEqual([['a'], ['b']]);
    expect(messages.map(({ body }) => [attachmentsOf(body), body.content])).toEqual([[['att-b'], 'Regarde']]);
  });
});

describe('publier', () => {
  test('la publication d’un fichier annulé ne paraît pas ; les autres oui', async () => {
    const { run, uploads, published, states } = sending(['a', 'b'], { targets: [{ kind: 'publish', as: 'STORY' }] });
    const done = run.start();
    await turn();
    run.withdraw(0);
    await turn();
    await uploads[1]!.finish();
    await done;
    expect(published).toEqual(['pm-b']);
    expect(states()).toEqual(['sent']);
  });
});

describe('après la fermeture de l’application', () => {
  test('le fichier annulé le reste : l’envoi repris ne le renvoie pas', async () => {
    const first = sending(['a', 'b']);
    void first.run.start();
    await turn();
    first.run.withdraw(0);
    const second = sending(['a', 'b'], { resume: first.run.snapshot() });
    expect(second.run.getState().withdrawn).toEqual([0]);
    const done = second.run.start();
    await turn();
    expect(second.uploads[0]?.names).toEqual(['b']);
    await second.uploads[0]!.finish();
    await done;
    expect(second.messages.map(({ body }) => attachmentsOf(body))).toEqual([['att-b']]);
  });
});

describe('ce qui ne porte pas de fichier', () => {
  test('rien à annuler', () => {
    const held = heldPorts();
    const payload: SendPayload = { kind: 'text', text: 'Salut' };
    const planned = planSend({ payload, targets: [conversation('c1')], caption: '', viewerId: 'me' });
    if (!planned.ok) throw new Error('plan refusé');
    const run = createSendRun({ entries: planned.entries, payload, language: 'fr', ports: held.ports });
    expect(run.withdraw(0)).toBe(false);
  });
});
