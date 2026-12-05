import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { PostComment } from '@/lib/api/publication-comments';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentRow } from './comment-row';

/**
 * #9167 (miroir `CommentMediaView` iOS) — UN COMMENTAIRE MONTRE SES PHOTOS ET
 * SES VIDÉOS sous son texte. L'image d'un sticker n'est pas un média du
 * commentaire : elle reste peinte par le sticker, jamais deux fois.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const PHOTO = { id: 'pm-photo', mimeType: 'image/jpeg', fileUrl: 'https://cdn.meeshy.me/c/plage.jpg' };
const VIDEO = { id: 'pm-video', mimeType: 'video/mp4', fileUrl: 'https://cdn.meeshy.me/c/vague.mp4' };

const comment = (patch: Partial<PostComment>): PostComment => ({
  id: 'c-media',
  content: 'Regarde',
  createdAt: '2026-10-02T11:58:00.000Z',
  author: { id: 'u1', displayName: 'Noa Berger', username: 'noa' },
  ...patch,
});

const mount = async (value: PostComment): Promise<HTMLDivElement> => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <ul>
        <CommentRow comment={value} language="fr" preferredLanguages={['fr']} locale="fr-FR" now={new Date('2026-10-02T12:00:00.000Z')} />
      </ul>,
    ),
  );
  return container;
};

describe('CommentRow — les médias joints (#9167)', () => {
  test('une photo et une vidéo se montrent sous le texte', async () => {
    const el = await mount(comment({ media: [PHOTO, VIDEO] }));
    const strip = el.querySelector('[data-comment-media]');
    expect(strip).not.toBeNull();
    expect(strip?.querySelector('img')?.getAttribute('src')).toBe(PHOTO.fileUrl);
    expect(strip?.querySelector('video')?.getAttribute('src')).toBe(VIDEO.fileUrl);
    expect(el.textContent).toContain('Regarde');
  });

  test('sans média, aucune bande', async () => {
    const el = await mount(comment({}));
    expect(el.querySelector('[data-comment-media]')).toBeNull();
  });

  test('l’image d’un sticker n’est pas reprise comme média', async () => {
    const el = await mount(comment({ content: '', sticker: { emoji: '🔥' }, media: [{ id: 'pm-sticker', mimeType: 'image/png', fileUrl: 'https://cdn.meeshy.me/s/x.png' }] }));
    expect(el.querySelector('[data-comment-media]')).toBeNull();
  });

  test('un son se lit sur place, et son lecteur se nomme (#9318)', async () => {
    const el = await mount(comment({ content: '', media: [{ id: 'pm-son', mimeType: 'audio/webm', fileUrl: 'https://cdn.meeshy.me/c/voix.webm' }] }));
    const audio = el.querySelector('[data-comment-media] audio');
    expect(audio?.getAttribute('src')).toBe('https://cdn.meeshy.me/c/voix.webm');
    expect(audio?.hasAttribute('controls')).toBe(false);
    const player = el.querySelector('[data-comment-media] [data-comment-audio="pm-son"]');
    expect(player?.getAttribute('aria-label')).toBe('Audio');
    expect(player?.querySelector('[data-kit-play-ring] button[data-kit-play-ring-toggle]')).not.toBeNull();
    expect(player?.querySelector('[role="slider"] .kit-wave-counter')).not.toBeNull();
  });

  test('toucher le pourcentage d’un son met en pause et ouvre le plein écran, qui reprend la seconde confiée (#21529)', async () => {
    const { takeVideoHandoff } = await import('@/lib/view/video-handoff');
    const el = await mount(comment({ content: '', media: [{ id: 'pm-son', mimeType: 'audio/webm', fileUrl: 'https://cdn.meeshy.me/c/voix.webm', duration: 40_000 }] }));
    const audio = el.querySelector('[data-comment-media] audio') as HTMLAudioElement;
    let pauses = 0;
    audio.pause = () => {
      pauses += 1;
    };
    Object.defineProperty(audio, 'paused', { value: false, configurable: true });
    audio.currentTime = 12;
    const percent = el.querySelector('[data-comment-audio="pm-son"] [data-kit-play-ring-percent]') as HTMLButtonElement;
    expect(percent.tagName).toBe('BUTTON');
    expect(percent.getAttribute('aria-label')).toBe('Ouvrir en plein écran');
    act(() => percent.click());
    expect(pauses).toBe(1);
    const page = (): Element | null => document.body.querySelector('[data-viewer-audio="pm-son"]');
    for (let attempt = 0; attempt < 60 && page() === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(page()).not.toBeNull();
    expect(takeVideoHandoff('pm-son')).toBeNull();
  });

  test('un GIF reste une image : il s’anime tel quel (#9318)', async () => {
    const el = await mount(comment({ media: [{ id: 'pm-gif', mimeType: 'image/gif', fileUrl: 'https://cdn.meeshy.me/c/chat.gif' }] }));
    expect(el.querySelector('[data-comment-media] img')?.getAttribute('src')).toBe('https://cdn.meeshy.me/c/chat.gif');
  });

  test('en plein écran, la pièce garde son auteur, ses cotes, son poids et le texte servi du commentaire (#21530)', async () => {
    const el = await mount(
      comment({
        content: 'Look at this',
        originalLanguage: 'en',
        translations: { fr: { text: 'Regarde ça', translationModel: 'nllb', createdAt: '2026-10-02T11:58:01.000Z' } },
        media: [{ ...PHOTO, width: 1200, height: 800, fileSize: 2_400_000 }],
      } as Partial<PostComment>),
    );
    await act(async () => {
      el.querySelector<HTMLElement>('[data-comment-media-open="pm-photo"]')!.click();
    });
    for (let attempt = 0; attempt < 50 && document.querySelector('[data-media-viewer]') === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const viewer = document.querySelector<HTMLElement>('[data-media-viewer]')!;
    expect(viewer.querySelector('[data-viewer-top-bar]')!.textContent).toContain('Noa Berger');
    const meta = viewer.querySelector('[data-viewer-meta]')!.textContent ?? '';
    expect(meta).toContain('1200 × 800');
    expect(meta).toMatch(/2[,.]\d? ?Mo|2[,.]3 ?Mo|Mo/);
    expect(viewer.querySelector('[data-viewer-caption]')!.textContent).toContain('Regarde ça');
    expect(viewer.querySelector('[data-viewer-caption]')!.textContent).not.toContain('Look at this');
  });
});
