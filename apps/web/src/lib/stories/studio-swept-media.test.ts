import { describe, expect, test } from 'bun:test';

import { emptyStudioDraft, withPage, type StudioDraft } from './studio';
import { IDENTITY_POSE } from './studio-pose';
import type { StudioUploadState } from './studio-page';
import { studioSweep } from './studio-swept-media';

/**
 * **UN MÉDIA BALAYÉ REPART DEPUIS L'APPAREIL** (#13422) — la passerelle refuse
 * une publication qui désigne un média pré-téléversé qu'elle a balayé après
 * 24 h (`400 MEDIA_NOT_CLAIMED` + `mediaIds`). Ce que l'appareil garde encore
 * (`studio-outbox.<compte>.files`) remonte ; ce qu'il n'a plus est « à reposer ».
 */

const ready = (postMediaId: string): StudioUploadState => ({ phase: 'ready', postMediaId, fileUrl: `2026/11/u/${postMediaId}.jpg` });
const file = (name: string): File => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });

function draftWith(assets: { readonly background?: { readonly id: string; readonly file?: File }; readonly sound?: { readonly id: string; readonly file?: File } }): StudioDraft {
  const draft = emptyStudioDraft('fr');
  const pageId = draft.pages[0]!.id;
  return withPage(draft, pageId, (page) => ({
    ...page,
    ...(assets.background !== undefined
      ? {
          background: {
            ...(assets.background.file !== undefined ? { file: assets.background.file } : {}),
            previewUrl: `blob:${assets.background.id}`,
            mediaType: 'image' as const,
            upload: ready(assets.background.id),
            caption: '',
            pose: IDENTITY_POSE,
          },
        }
      : {}),
    ...(assets.sound !== undefined
      ? {
          sound: {
            ...(assets.sound.file !== undefined ? { file: assets.sound.file } : {}),
            previewUrl: `blob:${assets.sound.id}`,
            upload: ready(assets.sound.id),
            plane: 'background' as const,
          },
        }
      : {}),
  }));
}

describe('studioSweep — ce que l’appareil fait d’un média balayé (#13422)', () => {
  test('le fichier est encore sur l’appareil : le média REMONTE, rien n’est à reposer', () => {
    const kept = file('a.jpg');
    const draft = draftWith({ background: { id: 'pm-1', file: kept }, sound: { id: 'pm-2', file: file('s.m4a') } });
    const pageId = draft.pages[0]!.id;

    const sweep = studioSweep(draft, ['pm-1']);

    expect(sweep.repose).toBe(0);
    expect(sweep.resend).toEqual([{ pageId, door: 'visual', file: kept, previewUrl: 'blob:pm-1' }]);
    expect(sweep.draft.pages[0]!.background?.upload).toEqual({ phase: 'uploading', progress: 0 });
    expect(sweep.draft.pages[0]!.sound?.upload).toEqual(ready('pm-2'));
  });

  test('le fichier n’est plus là : le média est « à reposer », le brouillon garde tout le reste', () => {
    const draft = draftWith({ background: { id: 'pm-1' }, sound: { id: 'pm-2', file: file('s.m4a') } });

    const sweep = studioSweep(draft, ['pm-1', 'pm-2']);

    expect(sweep.repose).toBe(1);
    expect(sweep.resend.map((slot) => slot.door)).toEqual(['sound']);
    expect(sweep.draft.pages[0]!.background?.upload).toEqual({ phase: 'failed', reasonKey: 'story.studio.failure.mediaExpired' });
    expect(sweep.draft.pages[0]!.background?.previewUrl).toBe('blob:pm-1');
    expect(sweep.draft.pages[0]!.sound?.upload).toEqual({ phase: 'uploading', progress: 0 });
  });

  test('un refus qui ne nomme aucun média du brouillon ne change rien', () => {
    const draft = draftWith({ background: { id: 'pm-1', file: file('a.jpg') } });

    const sweep = studioSweep(draft, ['pm-inconnu']);

    expect(sweep).toEqual({ draft, resend: [], repose: 0 });
  });
});
