import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import { memoryDeviceRecords, type DeviceRecords } from '@/lib/send/send-queue';
import { createStudioDraftStore } from '@/lib/stories/studio-draft-store';
import { createStudioOutbox } from '@/lib/stories/studio-outbox';
import { VIEWER_ID, flush, harness, image, mount, publishButton, registerStudioBench, selectFile, typeText, unmountAll } from '@/test-support/story-studio-bench';

/**
 * **UNE PUBLICATION NE SE PERD JAMAIS AVANT D'ÊTRE PUBLIÉE** (#13416) — une
 * création et ses médias restent sur l'appareil jusqu'à la confirmation du
 * serveur ou jusqu'à leur suppression EXPLICITE par l'auteur. Le rechargement
 * se rejoue en démontant le studio puis en le remontant sur les MÊMES
 * magasins (brouillon, publications non envoyées) et un réseau neuf.
 */

registerStudioBench();

function goOffline(): void {
  Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
  window.dispatchEvent(new Event('offline'));
}

function goOnline(): void {
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  window.dispatchEvent(new Event('online'));
}

const device = () => ({ drafts: createStudioDraftStore(null), outbox: createStudioOutbox(memoryDeviceRecords()) });

describe('StoryComposeScreen — une publication en cours se retrouve après un rechargement (#13416)', () => {
  test('un média choisi, la page rechargée pendant sa montée : il revient, remonte, et part avec la publication', async () => {
    const stores = device();
    const before = harness({ ...stores, uploadsHold: () => true });
    const first = mount(before.deps, 'POST');
    selectFile(first, 'visual', image());
    await flush(() => before.uploadCreations() === 1);
    unmountAll();

    const after = harness(stores);
    const el = mount(after.deps, 'POST');
    await flush(() => after.uploadCreations() === 1);
    expect(after.uploadCreations()).toBe(1);
    await flush(() => publishButton(el)?.disabled === false);
    act(() => publishButton(el)!.click());
    await flush(() => after.posts.length === 1);
    expect(after.posts[0]!.mediaIds).toEqual(['pm-1']);
    expect(await stores.outbox.load(VIEWER_ID)).toBeNull();
  });

  test('armée hors ligne puis la page rechargée : elle attend encore le réseau, et part seule à son retour', async () => {
    const stores = device();
    goOffline();
    const before = harness({ ...stores, uploadsHold: () => true });
    const first = mount(before.deps, 'POST');
    typeText(first, 'Écrit dans le métro');
    selectFile(first, 'visual', image());
    act(() => publishButton(first)!.click());
    await flush();
    unmountAll();

    const after = harness(stores);
    const el = mount(after.deps, 'POST');
    await flush(() => el.querySelector('[data-studio-pending]') !== null);
    expect(el.querySelector('[data-studio-pending]')?.getAttribute('data-studio-pending')).toBe('awaiting');
    expect(after.posts).toHaveLength(0);

    act(() => goOnline());
    await flush(() => after.posts.length === 1);
    expect(after.posts[0]!.mediaIds).toEqual(['pm-1']);
  });

  test('l’envoi retiré n’est pas rejoué au rechargement, mais le brouillon et son média restent', async () => {
    const stores = device();
    goOffline();
    const before = harness({ ...stores, uploadsHold: () => true });
    const first = mount(before.deps, 'POST');
    selectFile(first, 'visual', image());
    act(() => publishButton(first)!.click());
    await flush();
    act(() => first.querySelector<HTMLButtonElement>('[data-studio-cancel-send]')!.click());
    await flush();
    unmountAll();

    goOnline();
    const after = harness(stores);
    mount(after.deps, 'POST');
    await flush(() => after.uploadCreations() === 1);
    await flush();
    expect(after.uploadCreations()).toBe(1);
    expect(after.posts).toHaveLength(0);
  });

  test('ÉCHOUÉE puis la page rechargée : elle est PROPOSÉE — un seul geste d’envoi, Publier, qui repart sous le format restauré (#25401)', async () => {
    const stores = device();
    const before = harness({ ...stores, postsStatus: () => 500 });
    const first = mount(before.deps, 'POST');
    selectFile(first, 'visual', image());
    await flush(() => publishButton(first)?.disabled === false);
    act(() => publishButton(first)!.click());
    await flush(() => before.posts.length === 1);
    await flush();
    unmountAll();

    const after = harness(stores);
    const el = mount(after.deps, 'STORY');
    await flush(() => el.querySelector('[data-studio-unsent]') !== null);
    expect(el.querySelector('[data-studio-unsent]')?.textContent).toContain('Publication non envoyée');
    await flush();
    expect(after.posts).toHaveLength(0);
    expect(el.querySelector('[data-studio-unsent-retry]')).toBeNull();
    expect(el.querySelector('[data-studio-unsent] [data-studio-unsent-discard]')).not.toBeNull();
    await flush(() => publishButton(el)?.disabled === false);
    act(() => publishButton(el)!.click());
    await flush(() => after.posts.length === 1);
    expect(after.posts[0]!.mediaIds).toEqual(['pm-1']);
    expect(after.posts[0]!.type).toBe('POST');
    expect(el.querySelector('[data-studio-unsent]')).toBeNull();
  });

  test('ÉCHOUÉE puis la page rechargée : Supprimer efface le brouillon et ses médias de l’appareil', async () => {
    const stores = device();
    const before = harness({ ...stores, postsStatus: () => 500 });
    const first = mount(before.deps, 'POST');
    typeText(first, 'À oublier');
    selectFile(first, 'visual', image());
    await flush(() => publishButton(first)?.disabled === false);
    act(() => publishButton(first)!.click());
    await flush(() => before.posts.length === 1);
    await flush();
    unmountAll();

    const after = harness(stores);
    const el = mount(after.deps, 'POST');
    await flush(() => el.querySelector('[data-studio-unsent-discard]') !== null);
    act(() => el.querySelector<HTMLButtonElement>('[data-studio-unsent-discard]')!.click());
    await flush();
    expect(el.querySelector('[data-studio-unsent]')).toBeNull();
    expect(el.querySelector('[data-scene-text]')?.textContent ?? '').toBe('');
    expect(stores.drafts.get(VIEWER_ID)).toBeNull();
    expect(await stores.outbox.load(VIEWER_ID)).toBeNull();
  });

  test('ÉCHOUÉE, rechargée HORS LIGNE : la même plaque dit la publication non envoyée ET l’absence de réseau, une seule fois (#25509)', async () => {
    const stores = device();
    const before = harness({ ...stores, postsStatus: () => 500 });
    const first = mount(before.deps, 'POST');
    selectFile(first, 'visual', image());
    await flush(() => publishButton(first)?.disabled === false);
    act(() => publishButton(first)!.click());
    await flush(() => before.posts.length === 1);
    await flush();
    unmountAll();

    goOffline();
    const after = harness(stores);
    const el = mount(after.deps, 'POST');
    await flush(() => el.querySelector('[data-studio-unsent]') !== null);
    const band = el.querySelector('[data-studio-unsent]');
    expect(band?.hasAttribute('data-studio-offline')).toBe(true);
    expect(band?.textContent).toContain('Publication non envoyée');
    expect(band?.textContent).toContain('hors ligne');
    expect(el.querySelectorAll('[data-studio-offline]')).toHaveLength(1);
    expect(band?.querySelector('[data-studio-unsent-discard]')).not.toBeNull();

    act(() => goOnline());
    await flush();
    expect(el.querySelector('[data-studio-unsent]')?.hasAttribute('data-studio-offline')).toBe(false);
    expect(el.querySelector('[data-studio-unsent]')?.textContent).not.toContain('hors ligne');
  });

  test('un appareil qui refuse de garder les médias (navigation privée) : le studio marche, et le DIT', async () => {
    const refusing: DeviceRecords = { load: async () => undefined, save: () => Promise.reject(new DOMException('plein', 'QuotaExceededError')) };
    const bench = harness({ outbox: createStudioOutbox(refusing), uploadsHold: () => true });
    const el = mount(bench.deps, 'POST');
    selectFile(el, 'visual', image());
    await flush(() => el.querySelector('[data-studio-volatile]') !== null);
    expect(el.querySelector('[data-studio-volatile]')?.textContent).toContain('ne rechargez pas la page');
    expect(bench.uploadCreations()).toBe(1);
  });
});

/** Le refus de la passerelle quand un média pré-téléversé a été balayé (#13422, `routes/posts/core.ts`). */
const swept = (mediaIds: unknown) => ({ status: 400, body: { success: false, error: 'Média introuvable', code: 'MEDIA_NOT_CLAIMED', mediaIds } });

describe('StoryComposeScreen — un média balayé par le serveur après 24 h repart depuis l’appareil (#13422)', () => {
  test('le fichier est gardé : il est re-téléversé, puis la publication repart UNE fois, sous une clé neuve', async () => {
    const bench = harness({ ...device(), postsRefusal: (posted, index) => (index === 0 ? swept(posted.mediaIds) : null) });
    const el = mount(bench.deps, 'POST');
    selectFile(el, 'visual', image());
    await flush(() => publishButton(el)?.disabled === false);
    act(() => publishButton(el)!.click());
    await flush(() => bench.posts.length === 2);
    await flush();

    expect(bench.uploadCreations()).toBe(2);
    expect(bench.posts.map((posted) => posted.mediaIds)).toEqual([['pm-1'], ['pm-2']]);
    expect(bench.postMutationIds[1]).not.toBe(bench.postMutationIds[0]);
  });

  test('le serveur refuse encore après le renvoi : la publication ne repart pas une troisième fois, le brouillon reste', async () => {
    const stores = device();
    const bench = harness({ ...stores, postsRefusal: (posted) => swept(posted.mediaIds) });
    const el = mount(bench.deps, 'POST');
    selectFile(el, 'visual', image());
    await flush(() => publishButton(el)?.disabled === false);
    act(() => publishButton(el)!.click());
    await flush(() => bench.posts.length === 2);
    await flush();
    await flush();

    expect(bench.posts).toHaveLength(2);
    expect(bench.uploadCreations()).toBe(2);
    expect(stores.drafts.get(VIEWER_ID)).not.toBeNull();
  });

  test('le fichier n’est plus sur l’appareil : le média est « à reposer », le brouillon reste et rien ne repart', async () => {
    const refusing: DeviceRecords = { load: async () => undefined, save: () => Promise.reject(new DOMException('plein', 'QuotaExceededError')) };
    const drafts = createStudioDraftStore(null);
    const before = harness({ drafts, outbox: createStudioOutbox(refusing) });
    const first = mount(before.deps, 'POST');
    typeText(first, 'Le texte reste');
    selectFile(first, 'visual', image());
    await flush(() => publishButton(first)?.disabled === false);
    await flush(() => drafts.get(VIEWER_ID) !== null);
    unmountAll();

    const after = harness({ drafts, outbox: createStudioOutbox(refusing), postsRefusal: (posted) => swept(posted.mediaIds) });
    const el = mount(after.deps, 'POST');
    await flush(() => publishButton(el)?.disabled === false);
    act(() => publishButton(el)!.click());
    await flush(() => after.posts.length === 1);
    await flush();

    expect(after.posts).toHaveLength(1);
    expect(after.uploadCreations()).toBe(0);
    expect(el.textContent).toContain('posez-le de nouveau');
    expect(el.querySelector('[data-scene-text]')?.textContent).toContain('Le texte reste');
    expect(drafts.get(VIEWER_ID)).not.toBeNull();
  });
});
