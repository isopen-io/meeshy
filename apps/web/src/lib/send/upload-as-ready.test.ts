import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { createSendProgressStore } from './send-progress';
import { createSendSheetPorts } from './send-sheet-ports';
import { sharedPieceId } from './shared-piece-id';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const photo = (name: string, bytes = 4): File => new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

/** Un préparateur dont chaque photo se termine quand le témoin le dit. */
function handPrepared(): { readonly prepare: ImagePreparer; readonly finish: (name: string) => Promise<void> } {
  const waiting = new Map<string, () => void>();
  const prepareOne = (file: File): Promise<File> =>
    file.type === 'image/jpeg' ? new Promise((resolve) => void waiting.set(file.name, () => resolve(file))) : Promise.resolve(file);
  return {
    prepare: {
      prepare: prepareOne,
      transcode: async () => null,
      prepareUploads: (pending, onPrepared) =>
        Promise.all(
          pending.map(async (piece) => {
            const ready = { ...piece, file: await prepareOne(piece.file) };
            onPrepared?.(ready);
            return ready;
          }),
        ),
    },
    finish: async (name) => {
      waiting.get(name)?.();
      await turn();
    },
  };
}

type Held = { readonly names: readonly string[]; readonly signal: AbortSignal | undefined; readonly answer: (result?: ApiResult<unknown>) => Promise<void> };

/** Une passerelle dont chaque requête attend sa réponse, et tombe si son signal l'annule. */
function heldGateway(): { readonly transport: HttpTransport; readonly requests: Held[] } {
  const requests: Held[] = [];
  const transport = {
    request: <T,>(request: HttpRequest): Promise<ApiResult<T>> =>
      new Promise((resolve) => {
        const names = ((request.body as FormData).getAll('files') as File[]).map((file) => file.name);
        const kept = { ok: true, data: { attachments: names.map((name) => ({ id: `att-${name}` })) } };
        request.signal?.addEventListener('abort', () => resolve({ ok: false, status: 0, error: 'annulé', code: 'ABORTED' }));
        requests.push({
          names,
          signal: request.signal,
          answer: async (result = kept as ApiResult<unknown>) => {
            resolve(result as ApiResult<T>);
            await turn();
          },
        });
      }),
  } as unknown as HttpTransport;
  return { transport, requests };
}

function sharing() {
  const { prepare, finish } = handPrepared();
  const { transport, requests } = heldGateway();
  const progress = createSendProgressStore();
  const ports = createSendSheetPorts({ language: 'fr', deps: { source: 'gateway', transport }, prepare, progress });
  return { ports, finish, requests, progress, sent: () => requests.map((request) => request.names) };
}

const idsOf = (...names: readonly string[]) => ({ ok: true as const, data: { attachmentIds: names.map((name) => `att-${name}`) } });

describe('un partage part dès que sa première pièce est prête (#26814)', () => {
  test('le premier octet part pendant que la dernière photo se compresse encore ; les identifiants gardent l’ordre', async () => {
    const { ports, finish, requests, sent } = sharing();
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    await finish('a.jpg');
    expect(sent()).toEqual([['a.jpg']]);
    await finish('b.jpg');
    await finish('c.jpg');
    expect(sent()).toEqual([['a.jpg']]);
    await requests[0]!.answer();
    expect(sent()).toEqual([['a.jpg'], ['b.jpg', 'c.jpg']]);
    await requests[1]!.answer();
    expect(await upload).toEqual(idsOf('a.jpg', 'b.jpg', 'c.jpg'));
  });

  test('une photo prête avant celle qui la précède attend son rang', async () => {
    const { ports, finish, requests, sent } = sharing();
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg')]);
    await finish('b.jpg');
    expect(sent()).toEqual([]);
    await finish('a.jpg');
    expect(sent()).toEqual([['a.jpg', 'b.jpg']]);
    await requests[0]!.answer();
    expect(await upload).toEqual(idsOf('a.jpg', 'b.jpg'));
  });

  test('pendant le premier envoi, la photo qui se compresse garde son cercle sans part connue', async () => {
    const { ports, finish, requests, progress } = sharing();
    const [a, b] = [photo('a.jpg'), photo('b.jpg')];
    const upload = ports.uploadFiles([a, b]);
    await finish('a.jpg');
    expect(progress.getState().pieces[sharedPieceId(a)]).toMatchObject({ total: 4 });
    expect(progress.getState().pieces[sharedPieceId(a)]).not.toMatchObject({ isPreparing: true });
    expect(progress.getState().pieces[sharedPieceId(b)]).toMatchObject({ isPreparing: true });
    await requests[0]!.answer();
    expect(progress.getState().pieces[sharedPieceId(a)]).toMatchObject({ sent: 4, total: 4 });
    await finish('b.jpg');
    await requests[1]!.answer();
    expect((await upload).ok).toBe(true);
    expect(progress.getState().pieces).toEqual({});
  });

  test('un refus au milieu arrête l’envoi ; « Réessayer » ne remonte pas ce qui était parti', async () => {
    const { ports, finish, requests, sent } = sharing();
    const files = [photo('a.jpg'), photo('b.jpg')];
    const refused = ports.uploadFiles(files);
    await finish('a.jpg');
    await requests[0]!.answer();
    await finish('b.jpg');
    await requests[1]!.answer({ ok: false, status: 503, error: 'indisponible' });
    expect(await refused).toMatchObject({ ok: false, status: 503 });
    const again = ports.uploadFiles(files);
    await finish('a.jpg');
    await finish('b.jpg');
    expect(sent()).toEqual([['a.jpg'], ['b.jpg'], ['b.jpg']]);
    await requests[2]!.answer();
    expect(await again).toEqual(idsOf('a.jpg', 'b.jpg'));
  });
});
