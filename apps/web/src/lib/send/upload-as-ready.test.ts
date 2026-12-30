import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';
import { heldAccount } from '@/test-support/account-hold';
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

/** Attend un fait, jamais une durée : sur une machine chargée, un tour ne suffit pas toujours. */
async function until(fact: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`jamais vu : ${fact}`);
    await turn();
  }
}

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

function sharing(owner = heldAccount()) {
  const { prepare, finish } = handPrepared();
  const { transport, requests } = heldGateway();
  const progress = createSendProgressStore();
  const ports = createSendSheetPorts({ language: 'fr', deps: { source: 'gateway', transport }, prepare, progress, owner });
  const arrived = (count: number): Promise<void> => until(`${count} requête(s)`, () => requests.length >= count);
  /** Les noms de chaque requête partie, une fois `count` d'entre elles arrivées. */
  const sent = async (count: number): Promise<readonly (readonly string[])[]> => {
    await arrived(count);
    await turn();
    return requests.map((request) => request.names);
  };
  const request = async (index: number): Promise<Held> => {
    await arrived(index + 1);
    const held = requests[index];
    if (held === undefined) throw new Error('requête absente');
    return held;
  };
  return { ports, finish, request, progress, sent };
}

const idsOf = (...names: readonly string[]) => ({ ok: true as const, data: { attachmentIds: names.map((name) => `att-${name}`) } });

describe('un partage part dès que sa première pièce est prête (#26814)', () => {
  test('le premier octet part pendant que la dernière photo se compresse encore ; les identifiants gardent l’ordre', async () => {
    const { ports, finish, request, sent } = sharing();
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    await finish('a.jpg');
    expect(await sent(1)).toEqual([['a.jpg']]);
    await finish('b.jpg');
    await finish('c.jpg');
    expect(await sent(1)).toEqual([['a.jpg']]);
    await (await request(0)).answer();
    expect(await sent(2)).toEqual([['a.jpg'], ['b.jpg', 'c.jpg']]);
    await (await request(1)).answer();
    expect(await upload).toEqual(idsOf('a.jpg', 'b.jpg', 'c.jpg'));
  });

  test('le compte part pendant une compression : l’envoi finit aussitôt, refusé, et rien de plus ne monte (#8682)', async () => {
    const owner = heldAccount();
    const { ports, finish, request, sent } = sharing(owner);
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg')]);
    await finish('a.jpg');
    await (await request(0)).answer();
    owner.leave();
    expect((await upload).ok).toBe(false);
    await finish('b.jpg');
    expect(await sent(1)).toEqual([['a.jpg']]);
  });

  test('une photo prête avant celle qui la précède attend son rang', async () => {
    const { ports, finish, request, sent } = sharing();
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg')]);
    await finish('b.jpg');
    expect(await sent(0)).toEqual([]);
    await finish('a.jpg');
    expect(await sent(1)).toEqual([['a.jpg', 'b.jpg']]);
    await (await request(0)).answer();
    expect(await upload).toEqual(idsOf('a.jpg', 'b.jpg'));
  });

  test('pendant le premier envoi, la photo qui se compresse garde son cercle sans part connue', async () => {
    const { ports, finish, request, progress } = sharing();
    const [a, b] = [photo('a.jpg'), photo('b.jpg')];
    const upload = ports.uploadFiles([a, b]);
    await finish('a.jpg');
    expect(progress.getState().pieces[sharedPieceId(a)]).toMatchObject({ total: 4 });
    expect(progress.getState().pieces[sharedPieceId(a)]).not.toMatchObject({ isPreparing: true });
    expect(progress.getState().pieces[sharedPieceId(b)]).toMatchObject({ isPreparing: true });
    await (await request(0)).answer();
    expect(progress.getState().pieces[sharedPieceId(a)]).toMatchObject({ sent: 4, total: 4 });
    await finish('b.jpg');
    await (await request(1)).answer();
    expect((await upload).ok).toBe(true);
    expect(progress.getState().pieces).toEqual({});
  });

  test('un refus au milieu arrête l’envoi ; « Réessayer » ne remonte pas ce qui était parti', async () => {
    const { ports, finish, request, sent } = sharing();
    const files = [photo('a.jpg'), photo('b.jpg')];
    const refused = ports.uploadFiles(files);
    await finish('a.jpg');
    await (await request(0)).answer();
    await finish('b.jpg');
    await (await request(1)).answer({ ok: false, status: 503, error: 'indisponible' });
    expect(await refused).toMatchObject({ ok: false, status: 503 });
    const again = ports.uploadFiles(files);
    await finish('a.jpg');
    await finish('b.jpg');
    expect(await sent(3)).toEqual([['a.jpg'], ['b.jpg'], ['b.jpg']]);
    await (await request(2)).answer();
    expect(await again).toEqual(idsOf('a.jpg', 'b.jpg'));
  });
});

describe('un fichier d’un partage s’annule seul (#26814)', () => {
  const annulable = (count: number) => {
    const exits = Array.from({ length: count }, () => new AbortController());
    return { signals: exits.map(({ signal }) => signal), cancel: async (index: number) => (exits[index]!.abort(), turn()) };
  };
  const doc = (name: string, bytes = 4): File => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

  test('en vol avec d’autres : la requête s’arrête, et repart sans lui', async () => {
    const { ports, request, sent } = sharing();
    const { signals, cancel } = annulable(3);
    const upload = ports.uploadFiles([doc('a.pdf'), doc('b.pdf'), doc('c.pdf')], signals);
    await request(0);
    await cancel(1);
    expect((await request(0)).signal?.aborted).toBe(true);
    expect(await sent(2)).toEqual([['a.pdf', 'b.pdf', 'c.pdf'], ['a.pdf', 'c.pdf']]);
    await (await request(1)).answer();
    expect(await upload).toEqual(idsOf('a.pdf', 'c.pdf'));
  });

  test('en attente de son tour : les autres ne s’arrêtent pas', async () => {
    const { ports, finish, request, sent } = sharing();
    const { signals, cancel } = annulable(3);
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')], signals);
    await finish('a.jpg');
    await request(0);
    await finish('b.jpg');
    await cancel(1);
    expect((await request(0)).signal?.aborted).toBe(false);
    await finish('c.jpg');
    await (await request(0)).answer();
    expect(await sent(2)).toEqual([['a.jpg'], ['c.jpg']]);
    await (await request(1)).answer();
    expect(await upload).toEqual(idsOf('a.jpg', 'c.jpg'));
  });

  test('pendant qu’il se compresse : le suivant n’attend plus', async () => {
    const { ports, finish, request, sent } = sharing();
    const { signals, cancel } = annulable(2);
    const upload = ports.uploadFiles([photo('longue.jpg'), photo('b.jpg')], signals);
    await finish('b.jpg');
    expect(await sent(0)).toEqual([]);
    await cancel(0);
    expect(await sent(1)).toEqual([['b.jpg']]);
    await (await request(0)).answer();
    expect(await upload).toEqual(idsOf('b.jpg'));
  });

  test('déjà arrivé, mais le message pas encore parti : le message ne le porte pas', async () => {
    const { ports, finish, request } = sharing();
    const { signals, cancel } = annulable(2);
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg')], signals);
    await finish('a.jpg');
    await (await request(0)).answer();
    await cancel(0);
    await finish('b.jpg');
    await (await request(1)).answer();
    expect(await upload).toEqual(idsOf('b.jpg'));
  });

  test('tous annulés : plus rien ne part, et aucun cercle ne reste', async () => {
    const { ports, sent, progress } = sharing();
    const { signals, cancel } = annulable(2);
    const upload = ports.uploadFiles([photo('a.jpg'), photo('b.jpg')], signals);
    await cancel(0);
    await cancel(1);
    expect(await upload).toEqual({ ok: true, data: { attachmentIds: [] } });
    expect(await sent(0)).toEqual([]);
    expect(progress.getState().pieces).toEqual({});
  });

  test('un vrai refus reste un refus, même après une annulation', async () => {
    const { ports, request } = sharing();
    const { signals, cancel } = annulable(2);
    const upload = ports.uploadFiles([doc('a.pdf'), doc('b.pdf')], signals);
    await request(0);
    await cancel(0);
    await (await request(1)).answer({ ok: false, status: 503, error: 'indisponible' });
    expect(await upload).toMatchObject({ ok: false, status: 503 });
  });
});
