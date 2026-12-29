import { describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { HttpRequest } from '@/lib/api/http';
import { communityFixture, setupCommunityScreenTests } from '@/test-support/community-screen-harness';
import { pathOf } from '@/test-support/routed-transport';

/**
 * #26812 — L'IMAGE D'UNE COMMUNAUTÉ QUI PART SE VOIT DANS LE GESTE. Un HEIC que
 * ce navigateur ne décode pas garde l'image servie sous son voile (#11315) :
 * jamais une image cassée. Le cercle suit la part montée.
 */
const { mountAt } = setupCommunityScreenTests();

const SERVED = '2026/11/65f0c0ffee/avatar.webp';

async function pickHeic() {
  const uploads: HttpRequest[] = [];
  const { host } = await mountAt({
    url: '/communities/m-club/settings',
    community: communityFixture({ avatar: SERVED }),
    ready: '[data-community-settings-images]',
    replies: [
      (req) => {
        if (!pathOf(req).endsWith('/attachments/upload')) return undefined;
        uploads.push(req);
        return new Promise(() => undefined);
      },
    ],
  });
  const input = host.querySelector<HTMLInputElement>('[data-community-settings-file="avatar"]');
  if (input === null) throw new Error('sélecteur absent');
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([new Uint8Array(16)], 'IMG_0042.HEIC', { type: '' })] });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { host, uploads };
}

const ringForm = (host: ParentNode) => host.querySelector('[data-community-settings-uploading] [data-kit-progress-ring]')?.getAttribute('data-form');

describe('changer l’avatar d’une communauté', () => {
  test('un HEIC que ce navigateur ne lit pas : le voile, et l’image servie dessous', async () => {
    const { host } = await pickHeic();
    expect(ringForm(host)).toBe('indeterminate');
    const sources = [...host.querySelectorAll<HTMLImageElement>('[data-community-settings-images] img')].map((image) => image.getAttribute('src') ?? '');
    expect(sources.some((src) => src.includes(encodeURIComponent(SERVED)))).toBe(true);
    expect(sources.some((src) => src.startsWith('blob:'))).toBe(false);
  });

  test('le cercle suit la part montée', async () => {
    const { host, uploads } = await pickHeic();
    expect(uploads).toHaveLength(1);
    await act(async () => uploads[0]?.onUploadProgress?.(1, 2));
    expect(ringForm(host)).toBe('determinate');
  });
});
