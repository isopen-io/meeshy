import { heldAccount } from '@/test-support/account-hold';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { uploadAttachments } from '@/lib/api/attachments';
import { createHttpTransport } from '@/lib/api/http';
import { uploadMessageAttachment } from '@/lib/api/post-media-upload';
import { useRecorder, type RecorderEngine } from '@/lib/view/use-recorder';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { attachmentPreviewOf, pendingAttachmentOf, type PendingAttachment } from './attachments';

/**
 * **UNE MESSAGERIE DÉCLARE SA NATURE ET L'APPEL QU'ELLE SUIT** (#21180) — la
 * prise lancée depuis « Laisser un message » part `audioKind = voicemail` avec
 * `voicemailCallId`, sur le multipart (`metadata_<i>`) comme sur TUS
 * (`voicemailcallid`) ; la passerelle la juge, et la prise suivante redevient
 * un vocal ordinaire.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };

afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.container?.remove();
});

const CALL_ID = '65a0c0ffee0000000000abcd';

const file = (name: string, type: string): File => new File([new Uint8Array(3)], name, { type });

const engine = (): RecorderEngine => ({
  requestStream: async () => ({ ok: true, stream: {} as MediaStream }),
  start: () => {},
  stop: async () => ({ blob: new Blob([new Uint8Array([1, 2, 3])]), mimeType: 'audio/webm' }),
  release: () => {},
});

function mountRecorder() {
  const clock = { ms: 0 };
  const box: { recorder: ReturnType<typeof useRecorder> | null } = { recorder: null };
  function Harness() {
    box.recorder = useRecorder({ engine: engine(), now: () => clock.ms, interval: () => () => {}, microphone: { hold: () => {}, release: () => {} } });
    return null;
  }
  mounted.container = document.createElement('div');
  document.body.appendChild(mounted.container);
  mounted.root = createRoot(mounted.container);
  act(() => mounted.root?.render(<Harness />));
  const take = async (start: () => void): Promise<PendingAttachment | null> => {
    await act(async () => {
      start();
      await Promise.resolve();
      await Promise.resolve();
    });
    clock.ms += 4_000;
    const box2: { piece: PendingAttachment | null } = { piece: null };
    await act(async () => {
      box2.piece = (await box.recorder?.stop()) ?? null;
    });
    return box2.piece;
  };
  return { box, take };
}

describe('la prise de messagerie (#21180)', () => {
  test('lancée pour un appel, elle part « voicemail » avec cet appel ; la suivante redevient un vocal', async () => {
    const { box, take } = mountRecorder();
    const voicemail = await take(() => box.recorder?.start({ voicemailCallId: CALL_ID }));
    expect(voicemail).toMatchObject({ origin: 'captured', audioKind: 'voicemail', voicemailCallId: CALL_ID });
    const voice = await take(() => box.recorder?.start());
    expect(voice?.audioKind).toBe('voice');
    expect(voice === null ? true : 'voicemailCallId' in voice).toBe(false);
  });

  test('la bulle optimiste porte l’appel, pour se ranger sous lui dès l’envoi', () => {
    const piece = pendingAttachmentOf(file('Message vocal.webm', 'audio/webm'), { origin: 'captured', audioKind: 'voicemail', voicemailCallId: CALL_ID });
    expect(attachmentPreviewOf(piece)).toMatchObject({ audioKind: 'voicemail', voicemailCallId: CALL_ID });
  });

  test('un appel sans nature « voicemail » ne se déclare jamais', () => {
    const piece = pendingAttachmentOf(file('v.webm', 'audio/webm'), { origin: 'captured', audioKind: 'voice', voicemailCallId: CALL_ID });
    expect('voicemailCallId' in piece).toBe(false);
  });

  test('multipart : metadata_<i> déclare la nature et l’appel', async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Response(JSON.stringify({ success: true, data: { attachments: [{ id: 'att-1' }] } }), { status: 200 });
    }) as typeof fetch;
    await uploadAttachments({
      source: 'gateway',
      transport: createHttpTransport({ base: '', fetchImpl }),
      pending: [{ file: file('Message vocal.webm', 'audio/webm'), durationMs: 4000, origin: 'captured', audioKind: 'voicemail', voicemailCallId: CALL_ID }],
    });
    const raw = (calls[0]?.body as FormData).get('metadata_0');
    expect(JSON.parse(String(raw))).toEqual({ duration: 4000, origin: 'captured', capturedInApp: true, audioKind: 'voicemail', voicemailCallId: CALL_ID });
  });

  test('TUS : voicemailcallid accompagne audiokind', async () => {
    const created: Record<string, string>[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const header = new Headers(init.headers).get('Upload-Metadata') ?? '';
        created.push(
          Object.fromEntries(
            header.split(',').map((pair) => {
              const space = pair.indexOf(' ');
              return [pair.slice(0, space), Buffer.from(pair.slice(space + 1), 'base64').toString('utf8')];
            }),
          ),
        );
        return new Response(null, { status: 201, headers: { Location: '/api/v1/uploads/up-1' } });
      }
      return new Response(JSON.stringify({ success: true, data: { attachment: { id: 'att-9', fileUrl: 'x', mimeType: 'audio/webm' } } }), {
        status: 200,
        headers: { 'Upload-Offset': '3' },
      });
    }) as typeof fetch;
    await uploadMessageAttachment({ owner: heldAccount(),
      source: 'gateway',
      base: 'https://gate.example',
      credential: () => ({ kind: 'registered', token: 't' }) as const,
      fetchImpl,
      checkpoints: null,
      file: file('Message vocal.webm', 'audio/webm'),
      origin: 'captured',
      audioKind: 'voicemail',
      voicemailCallId: CALL_ID,
    });
    expect(created[0]).toMatchObject({ audiokind: 'voicemail', voicemailcallid: CALL_ID });
  });
});
