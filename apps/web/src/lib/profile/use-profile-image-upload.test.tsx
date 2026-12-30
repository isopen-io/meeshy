import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import type { ProfileImageKind } from '@/lib/api/profile';
import type { ImageUpdateOutcome } from '@/lib/api/profile-actions';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useProfileImageUpload, type ProfileImageUpdate, type ProfileImageUploads } from './use-profile-image-upload';

/** MA PHOTO NE CLIGNOTE PLUS (#26814) — l'aperçu ne cède la place qu'à une image servie déjà décodée. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const OLD = '2026/12/u-ada/avant.jpg';
const NEW = '/api/v1/attachments/file/2026%2F12%2Fu-ada%2Fapres.jpg';
const SAVED: ImageUpdateOutcome = { status: 'saved', url: NEW, bytesSent: 4 };
const photo = new File(['jpeg'], 'plage.jpg', { type: 'image/jpeg' });

async function bench({ preview = 'blob:plage', isReal = false }: { readonly preview?: string | null; readonly isReal?: boolean } = {}) {
  const updates: { readonly signal: AbortSignal; readonly answer: (outcome: ImageUpdateOutcome) => void }[] = [];
  const decoding: { readonly src: string; readonly done: () => void }[] = [];
  const said: string[] = [];
  const update: ProfileImageUpdate = ({ signal }) => new Promise((answer) => updates.push({ signal, answer }));
  const seen: { current: ProfileImageUploads | null } = { current: null };
  function Host() {
    seen.current = useProfileImageUpload({
      update,
      onOutcome: (kind, { status }) => said.push(`${kind} ${status}`),
      preview: async () => preview,
      ...(isReal ? {} : { decode: (src: string) => new Promise<void>((done) => decoding.push({ src, done })) }),
    });
    return null;
  }
  await mount(<Host />);
  const screen = (): ProfileImageUploads => {
    if (seen.current === null) throw new Error('écran absent');
    return seen.current;
  };
  const choose = async (kind: ProfileImageKind = 'avatar') => {
    await act(async () => void screen().upload(kind, photo, OLD));
    await settle();
  };
  const answer = async (at: number, outcome: ImageUpdateOutcome) => {
    await act(async () => updates[at]?.answer(outcome));
    await settle();
  };
  const decoded = async (at: number) => {
    await act(async () => decoding[at]?.done());
    await settle();
  };
  return { screen, choose, answer, decoded, decoding, updates, said };
}

describe('changer ma photo ou ma bannière', () => {
  test('l’aperçu reste jusqu’au décodage de l’image servie, et la réussite se dit sans l’attendre', async () => {
    const { screen, choose, answer, decoded, decoding, said } = await bench();
    await choose();
    expect(screen().pending).toEqual({ avatar: 'blob:plage' });
    await answer(0, SAVED);
    expect(said).toEqual(['avatar saved']);
    expect(decoding.map(({ src }) => src)).toEqual([attachmentSrc(NEW)]);
    expect(screen().pending).toEqual({ avatar: 'blob:plage' });
    await decoded(0);
    expect(screen().pending).toEqual({});
  });

  test('sans aperçu lisible (HEIC), l’ancienne image reste jusqu’au décodage de la nouvelle', async () => {
    const { screen, choose, answer, decoded } = await bench({ preview: null });
    await choose('banner');
    expect(screen().pending).toEqual({ banner: OLD });
    await answer(0, SAVED);
    expect(screen().pending).toEqual({ banner: OLD });
    await decoded(0);
    expect(screen().pending).toEqual({});
  });

  test('un refus rend l’ancienne image aussitôt', async () => {
    const { screen, choose, answer, decoding, said } = await bench();
    await choose();
    await answer(0, { status: 'refused', error: 'indisponible' });
    expect(screen().pending).toEqual({});
    expect(decoding).toEqual([]);
    expect(said).toEqual(['avatar refused']);
  });

  test('« Annuler » pendant le décodage n’attend plus : la photo est déjà posée', async () => {
    const { screen, choose, answer } = await bench();
    await choose();
    await answer(0, SAVED);
    await act(async () => screen().cancel('avatar'));
    await settle();
    expect(screen().pending).toEqual({});
  });

  test('une seconde photo choisie pendant le décodage de la première garde son aperçu', async () => {
    const { screen, choose, answer, decoded } = await bench();
    await choose();
    await answer(0, SAVED);
    await choose();
    await decoded(0);
    expect(screen().pending).toEqual({ avatar: 'blob:plage' });
  });

  test('l’image servie se décode dans le mode où elle se peindra : un autre la redemanderait au réseau', async () => {
    const modes: (string | null)[] = [];
    const rendre = stubGlobal(window.Image.prototype, 'decode', async function (this: HTMLImageElement) {
      modes.push(this.getAttribute('crossorigin'));
    });
    try {
      const { choose, answer } = await bench({ isReal: true });
      await choose('avatar');
      await answer(0, SAVED);
      await choose('banner');
      await answer(1, SAVED);
    } finally {
      rendre();
    }
    expect(modes).toEqual(['anonymous', null]);
  });
});
