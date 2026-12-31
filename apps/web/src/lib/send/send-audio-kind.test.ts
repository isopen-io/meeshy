import { heldAccount } from '@/test-support/account-hold';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { acceptPendingFiles, pendingAttachmentOf } from './attachments';
import { uploadPending } from './upload-pending';
import type { SendDeps } from './perform-send';

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const file = (name: string, type: string): File => new File([new Uint8Array(3)], name, { type });

describe('un audio choisi ou collé se déclare « fichier » (#21179)', () => {
  test('un MP3 importé ou collé est un fichier audio', () => {
    const imported = acceptPendingFiles({ current: [], files: [file('cours.mp3', 'audio/mpeg')], origin: 'imported' }).list;
    expect(imported[0]?.audioKind).toBe('file');
    const pasted = acceptPendingFiles({ current: [], files: [file('note.m4a', 'audio/mp4')], origin: 'pasted' }).list;
    expect(pasted[0]?.audioKind).toBe('file');
  });

  test('une image importée ne porte aucune nature d’audio', () => {
    const list = acceptPendingFiles({ current: [], files: [file('a.png', 'image/png')], origin: 'imported' }).list;
    expect('audioKind' in list[0]!).toBe(false);
  });

  test('sans origine déclarée, l’audio ne devine rien', () => {
    const list = acceptPendingFiles({ current: [], files: [file('cours.mp3', 'audio/mpeg')] }).list;
    expect('audioKind' in list[0]!).toBe(false);
  });

  test('une nature déclarée l’emporte sur la déduction', () => {
    expect(pendingAttachmentOf(file('v.webm', 'audio/webm'), { origin: 'captured', audioKind: 'voice' }).audioKind).toBe('voice');
  });

  test('la reprise d’un envoi lourd transmet la nature de l’audio', async () => {
    const seen: unknown[] = [];
    const deps = {
      source: 'gateway',
      transfer: {
        progress: { getState: () => ({ report: () => {}, clear: () => {} }) },
        media: { source: 'gateway', base: '', credential: () => null },
        limits: { maxFiles: 30, maxBytes: 1 },
        resumable: async (piece: { readonly audioKind?: string }) => {
          seen.push(piece.audioKind);
          return { ok: true, data: { attachmentId: 'att-r' } };
        },
      },
    } as unknown as SendDeps;
    await uploadPending({ owner: heldAccount(), deps, pending: [{ file: file('cours.mp3', 'audio/mpeg'), origin: 'imported', audioKind: 'file' }], clientMessageId: 'c1' });
    expect(seen).toEqual(['file']);
  });
});
