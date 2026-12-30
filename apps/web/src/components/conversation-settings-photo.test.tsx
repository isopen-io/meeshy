import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpRequest } from '@/lib/api/http';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { ConversationSettingsSection } from './conversation-settings-section';
import type { EntityImageEditProps } from './entity-image-retouch';

/**
 * #26812 — LA PHOTO DU GROUPE QUI PART SE VOIT TOUT DE SUITE : l'image choisie
 * prend la place de l'ancienne sous un voile, son cercle suit la part montée,
 * et un refus rend l'ancienne.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadConversationManageCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const SERVED = 'https://cdn.test/avant.jpg';
const group = { id: 'c-1', type: 'group', title: 'Voyage', avatar: SERVED, memberCount: 3, participants: [] } as unknown as Conversation;

/** La retouche rend l'image choisie telle quelle — son vrai comportement est témoigné ailleurs. */
function KeepAsIs({ file, onDone }: EntityImageEditProps) {
  return <button type="button" data-fake-done onClick={() => onDone(file)} />;
}

const NEW_PHOTO = 'https://cdn.test/apres.jpg';

async function pick(file: File, decode?: (src: string) => Promise<void>) {
  const uploads: { readonly req: HttpRequest; readonly refuse: () => void; readonly accept: () => void }[] = [];
  const { transport } = routedTransport((req) => {
    if (req.method === 'PATCH') return Promise.resolve({ ok: true, status: 200, data: { id: 'c-1', avatar: NEW_PHOTO } });
    if (!pathOf(req).endsWith('/attachments/upload')) return undefined;
    return new Promise((resolve) =>
      uploads.push({
        req,
        refuse: () => resolve({ ok: false, status: 500, error: 'non' }),
        accept: () => resolve({ ok: true, status: 200, data: { attachments: [{ id: 'a-1', fileUrl: NEW_PHOTO }] } }),
      }),
    );
  });
  const client = new QueryClient();
  const section = (conversation: Conversation) => (
    <QueryClientProvider client={client}>
      <ConversationSettingsSection
        conversation={conversation}
        title="Voyage"
        accent="#4F46E5"
        deps={{ source: 'gateway', transport }}
        language="fr"
        management={{ editIdentity: true, editPermissions: false, addMembers: false, liftBans: false }}
        photoDeps={{ editor: KeepAsIs, recompress: async (blob) => blob, ...(decode === undefined ? {} : { decode }) }}
      />
    </QueryClientProvider>
  );
  const host = await mount(section(group));
  const input = host.querySelector<HTMLInputElement>('[data-conversation-photo-input]');
  if (input === null) throw new Error('sélecteur absent');
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
  await act(async () => document.querySelector<HTMLButtonElement>('[data-fake-done]')?.click());
  await settle();
  /** La conversation relue porte la nouvelle photo, comme après le `PATCH`. */
  const serve = () => rerender(host, section({ ...group, avatar: NEW_PHOTO }));
  return { host, uploads, serve };
}

const veil = (host: ParentNode) => host.querySelector('[data-conversation-photo-uploading]');
const ringForm = (host: ParentNode) => veil(host)?.querySelector('[data-kit-progress-ring]')?.getAttribute('data-form');
const photo = (host: ParentNode) => host.querySelector('[data-conversation-photo] img')?.getAttribute('src') ?? '';

describe('changer la photo d’un groupe', () => {
  test('l’image choisie prend la place de l’ancienne, sous un cercle qui suit sa montée ; un refus rend l’ancienne', async () => {
    const { host, uploads } = await pick(new File(['jpeg'], 'plage.jpg', { type: 'image/jpeg' }));
    expect(photo(host)).toMatch(/^blob:/);
    expect(ringForm(host)).toBe('indeterminate');
    await act(async () => uploads[0]?.req.onUploadProgress?.(1, 2));
    expect(ringForm(host)).toBe('determinate');
    await act(async () => uploads[0]?.refuse());
    await settle();
    expect(veil(host)).toBeNull();
    expect(photo(host)).toContain('avant.jpg');
  });

  test('la photo servie ne prend la place de l’aperçu qu’une fois décodée', async () => {
    const decoding: { readonly src: string; readonly done: () => void }[] = [];
    const { host, uploads } = await pick(new File(['jpeg'], 'plage.jpg', { type: 'image/jpeg' }), (src) => new Promise((done) => decoding.push({ src, done })));
    await act(async () => uploads[0]?.accept());
    await settle();
    expect(decoding.map(({ src }) => src)).toEqual([NEW_PHOTO]);
    expect(photo(host)).toMatch(/^blob:/);
    expect(veil(host)).not.toBeNull();
    await act(async () => decoding[0]?.done());
    await settle();
    expect(veil(host)).toBeNull();
  });

  test('un HEIC que ce navigateur ne lit pas garde l’ancienne photo sous le voile', async () => {
    const { host } = await pick(new File([new Uint8Array(16)], 'IMG_0042.HEIC', { type: '' }));
    expect(veil(host)).not.toBeNull();
    expect(photo(host)).toContain('avant.jpg');
  });

  test('un HEIC : l’ancienne photo reste jusqu’au décodage de la nouvelle, même quand la conversation la porte déjà', async () => {
    const decoding: (() => void)[] = [];
    const { host, uploads, serve } = await pick(new File([new Uint8Array(16)], 'IMG_0042.HEIC', { type: '' }), () => new Promise((done) => decoding.push(done)));
    await act(async () => uploads[0]?.accept());
    await settle();
    await serve();
    expect(photo(host)).toContain('avant.jpg');
    await act(async () => decoding[0]?.());
    await settle();
    expect(photo(host)).toBe(NEW_PHOTO);
  });
});
