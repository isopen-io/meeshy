import { heldAccount } from '@/test-support/account-hold';
import { QueryClient } from '@tanstack/react-query';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { uploadAttachments } from '@/lib/api/attachments';
import { createHttpTransport } from '@/lib/api/http';
import { uploadMessageAttachment } from '@/lib/api/post-media-upload';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { acceptPendingFiles, attachmentPreviewOf, pendingAttachmentOf, replacePendingAttachment } from './attachments';
import { createOutboxStore } from './outbox-store';
import { textOriginAfterEdit, textOriginAfterPaste, textOriginAfterSuggestion } from './paste-route';
import { performSend, type SendDeps } from './perform-send';
import { uploadPending } from './upload-pending';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const file = (name: string, type: string, bytes = 3): File => new File([new Uint8Array(bytes)], name, { type });

function recordingFetch() {
  const calls: { readonly url: string; readonly init: RequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    if (String(input).includes('/attachments/upload')) {
      return new Response(JSON.stringify({ success: true, data: { attachments: [{ id: 'att-1' }, { id: 'att-2' }] } }), { status: 200 });
    }
    return new Response(
      JSON.stringify({ success: true, data: { id: 'm9', clientMessageId: 'x', conversationId: 'c-a', senderId: 'u-v', createdAt: '2026-11-30T14:00:00.000Z' } }),
      { status: 200 },
    );
  }) as typeof fetch;
  return { impl, calls };
}

const metadataOf = (form: FormData, index: number): unknown => {
  const raw = form.get(`metadata_${index}`);
  return typeof raw === 'string' ? JSON.parse(raw) : null;
};

function decodeTusMetadata(raw: string): Record<string, string> {
  return Object.fromEntries(
    raw.split(',').map((pair) => {
      const space = pair.indexOf(' ');
      return [pair.slice(0, space), Buffer.from(pair.slice(space + 1), 'base64').toString('utf8')];
    }),
  );
}

describe('le brouillon sait s’il a été collé (#21177)', () => {
  test('un texte collé dans le champ fait passer le brouillon à « collé »', () => {
    expect(textOriginAfterPaste('typed', { kind: 'native' }, 'Le train a 20 min de retard')).toBe('pasted');
  });

  test('un fichier collé ou un texte trop long devenu pièce ne change pas l’origine du texte', () => {
    expect(textOriginAfterPaste('typed', { kind: 'attach', files: [file('a.png', 'image/png')] }, '')).toBe('typed');
    expect(textOriginAfterPaste('typed', { kind: 'native' }, '')).toBe('typed');
  });

  test('un brouillon vidé repart à « tapé », sinon l’origine se garde', () => {
    expect(textOriginAfterEdit('pasted', '')).toBe('typed');
    expect(textOriginAfterEdit('pasted', 'Le train a 20 min de retard, ok')).toBe('pasted');
  });

  test('un brouillon restauré, d’origine inconnue, le reste jusqu’à un collage ou à son vidage', () => {
    expect(textOriginAfterEdit(undefined, 'reprise et suite')).toBeUndefined();
    expect(textOriginAfterEdit(undefined, '')).toBe('typed');
    expect(textOriginAfterPaste(undefined, { kind: 'native' }, 'collé')).toBe('pasted');
    expect(textOriginAfterPaste(undefined, { kind: 'native' }, '')).toBeUndefined();
  });
});

describe('chaque pièce déclare son origine (#21177)', () => {
  test('le sélecteur donne « importé », le collage « collé », et une retouche garde l’origine', () => {
    const imported = acceptPendingFiles({ current: [], files: [file('a.png', 'image/png')], origin: 'imported' }).list;
    expect(imported[0]?.origin).toBe('imported');
    const pasted = acceptPendingFiles({ current: imported, files: [file('b.png', 'image/png')], origin: 'pasted' }).list;
    expect(pasted[1]?.origin).toBe('pasted');
    const retouched = replacePendingAttachment(pasted, pasted[1]!.localId, file('b-retouche.png', 'image/png'));
    expect(retouched[1]?.origin).toBe('pasted');
  });

  test('sans origine déclarée, la pièce n’en porte aucune', () => {
    const list = acceptPendingFiles({ current: [], files: [file('carte.vcf', 'text/vcard')] }).list;
    expect('origin' in list[0]!).toBe(false);
  });

  test('la bulle optimiste porte l’origine de sa pièce', () => {
    expect(attachmentPreviewOf(pendingAttachmentOf(file('a.png', 'image/png'), { origin: 'pasted' })).origin).toBe('pasted');
  });

  test('multipart : metadata_<i> dit l’origine, et capturedInApp reste posé pour une capture', async () => {
    const { impl, calls } = recordingFetch();
    await uploadAttachments({
      source: 'gateway',
      transport: createHttpTransport({ base: '', fetchImpl: impl }),
      pending: [
        { file: file('a.png', 'image/png'), origin: 'imported' },
        { file: file('voix.webm', 'audio/webm'), durationMs: 1200, origin: 'captured' },
        { file: file('b.png', 'image/png') },
      ],
    });
    const form = calls[0]!.init.body as FormData;
    expect(metadataOf(form, 0)).toEqual({ origin: 'imported' });
    expect(metadataOf(form, 1)).toEqual({ duration: 1200, origin: 'captured', capturedInApp: true });
    expect(metadataOf(form, 2)).toBeNull();
  });

  test('TUS : origin en métadonnée, capturedinapp pour une capture, rien de plus sans origine', async () => {
    const created: Record<string, string>[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        created.push(decodeTusMetadata(new Headers(init.headers).get('Upload-Metadata') ?? ''));
        return new Response(null, { status: 201, headers: { Location: '/api/v1/uploads/up-1' } });
      }
      return new Response(JSON.stringify({ success: true, data: { attachment: { id: 'att-9', fileUrl: 'x', mimeType: 'video/mp4' } } }), {
        status: 200,
        headers: { 'Upload-Offset': '3' },
      });
    }) as typeof fetch;
    const base = { source: 'gateway', base: 'https://gate.example', credential: () => ({ kind: 'registered', token: 't' }) as const, fetchImpl, checkpoints: null } as const;
    await uploadMessageAttachment({ owner: heldAccount(), ...base, file: file('film.mp4', 'video/mp4'), origin: 'captured' });
    await uploadMessageAttachment({ owner: heldAccount(), ...base, file: file('doc.pdf', 'application/pdf'), origin: 'pasted' });
    await uploadMessageAttachment({ owner: heldAccount(), ...base, file: file('vieux.pdf', 'application/pdf') });
    expect(created[0]).toEqual({ filename: 'film.mp4', filetype: 'video/mp4', origin: 'captured', capturedinapp: 'true' });
    expect(created[1]).toEqual({ filename: 'doc.pdf', filetype: 'application/pdf', origin: 'pasted' });
    expect(created[2]).toEqual({ filename: 'vieux.pdf', filetype: 'application/pdf' });
  });

  test('la reprise d’un envoi transmet l’origine de chaque fichier lourd', async () => {
    const seen: unknown[] = [];
    const { impl } = recordingFetch();
    const deps: SendDeps = {
      source: 'gateway',
      transport: createHttpTransport({ base: '', fetchImpl: impl }),
      queryClient: new QueryClient(),
      outbox: createOutboxStore(),
      online: true,
      transfer: {
        progress: { getState: () => ({ report: () => {}, clear: () => {} }) } as never,
        media: { source: 'gateway', base: '', credential: () => null },
        limits: { maxFiles: 30, maxBytes: 1 },
        resumable: async (piece) => {
          seen.push(piece.origin);
          return { ok: true, data: { attachmentId: 'att-r' } };
        },
      },
    };
    await uploadPending({ owner: heldAccount(), deps, pending: [{ file: file('film.mp4', 'video/mp4'), origin: 'imported' }], clientMessageId: 'c1' });
    expect(seen).toEqual(['imported']);
  });
});

describe('le texte part avec son origine (#21177)', () => {
  const sent = async (draft: Parameters<typeof performSend>[0]['draft']) => {
    const { impl, calls } = recordingFetch();
    await performSend({
      conversationId: 'c-a',
      draft,
      viewerId: 'u-v',
      deps: { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl: impl }), queryClient: new QueryClient(), outbox: createOutboxStore(), online: true },
    });
    const post = calls.find((call) => call.url.includes('/messages'));
    return JSON.parse(String(post?.init.body)) as Record<string, unknown>;
  };

  test('collé ou tapé, l’origine est sur le corps du POST', async () => {
    expect((await sent({ content: 'Le train a 20 min de retard', originalLanguage: 'fr', origin: 'pasted' })).origin).toBe('pasted');
    expect((await sent({ content: 'J’arrive', originalLanguage: 'fr', origin: 'typed' })).origin).toBe('typed');
  });

  test('sans texte ou sans origine, la clé est absente', async () => {
    expect('origin' in (await sent({ content: 'J’arrive', originalLanguage: 'fr' }))).toBe(false);
    expect('origin' in (await sent({ content: '  ', originalLanguage: 'fr', origin: 'pasted', attachments: [pendingAttachmentOf(file('a.png', 'image/png'))] }))).toBe(false);
  });
});

describe('un texte né d’une suggestion porte l’origine suggested tant qu’il est inchangé (D8, #26784)', () => {
  test('une suggestion insérée dans un champ vide fait passer le brouillon à « suggéré »', () => {
    expect(textOriginAfterSuggestion('typed', '')).toBe('suggested');
    expect(textOriginAfterSuggestion(undefined, '  ')).toBe('suggested');
  });

  test('ajoutée à un texte déjà écrit, elle ne change pas l’origine : le texte est mixte', () => {
    expect(textOriginAfterSuggestion('typed', 'Oui')).toBe('typed');
    expect(textOriginAfterSuggestion('pasted', 'lien')).toBe('pasted');
  });

  test('« suggéré » survit au texte inchangé, blancs de bord compris, et tombe à « tapé » à la première retouche', () => {
    expect(textOriginAfterEdit('suggested', 'Avec plaisir', 'Avec plaisir')).toBe('suggested');
    expect(textOriginAfterEdit('suggested', 'Avec plaisir ', 'Avec plaisir')).toBe('suggested');
    expect(textOriginAfterEdit('suggested', 'Avec plaisir !', 'Avec plaisir')).toBe('typed');
    expect(textOriginAfterEdit('suggested', '', 'Avec plaisir')).toBe('typed');
  });

  test('sans la suggestion insérée pour comparer, « suggéré » ne se garde pas', () => {
    expect(textOriginAfterEdit('suggested', 'Avec plaisir')).toBe('typed');
  });

  test('un collage l’emporte sur la suggestion', () => {
    expect(textOriginAfterPaste('suggested', { kind: 'native' }, 'collé')).toBe('pasted');
  });

  test('l’origine suggested part sur le corps du POST', async () => {
    const { impl, calls } = recordingFetch();
    await performSend({
      conversationId: 'c-a',
      draft: { content: 'Avec plaisir', originalLanguage: 'fr', origin: 'suggested' },
      viewerId: 'u-v',
      deps: { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl: impl }), queryClient: new QueryClient(), outbox: createOutboxStore(), online: true },
    });
    const post = calls.find((call) => call.url.includes('/messages'));
    expect((JSON.parse(String(post?.init.body)) as Record<string, unknown>).origin).toBe('suggested');
  });
});
