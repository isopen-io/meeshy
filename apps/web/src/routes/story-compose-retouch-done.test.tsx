import { describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';
import { StudioRetouchDoneRow } from '@/routes/story-compose-footer';
import { emptyStudioPage, type StudioPage } from '@/lib/stories/studio-page';
import { IDENTITY_POSE } from '@/lib/stories/studio-pose';
import type { StudioRetouchVideoDeps } from '@/lib/stories/studio-retouch-video';
import { createRetouchRenderProgress, useStudioRetouchFinish, type StudioRetouch } from '@/routes/use-studio-retouch';

const { mount, act } = kitMount();

const done = (container: HTMLElement): HTMLButtonElement => {
  const found = container.querySelector<HTMLButtonElement>('[data-story-retouch-done]');
  if (found === null) throw new Error('« Terminé » absent');
  return found;
};

/**
 * **« TERMINÉ » D'UNE RETOUCHE EST LE BOUTON DU KIT** (#25792) — miroir de
 * `ComposerSceneCameraBar.doneButton` : capsule pleine de la marque, ✓ et
 * libellé, 44 de cible, appui qui s'enfonce. Pendant le rendu, il attend.
 */
describe('« Terminé » de la retouche', () => {
  test('est une capsule pleine du kit, 44 de haut, avec le ✓ d’iOS', () => {
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing={false} onDone={() => undefined} />);
    const button = done(container);
    expect(button.hasAttribute('data-kit-button')).toBe(true);
    expect(button.getAttribute('data-kind')).toBe('primary');
    expect(button.getAttribute('data-size')).toBe('44');
    expect(button.querySelector('.kit-button__glyph svg')).not.toBeNull();
    expect(button.textContent).toBe('Terminé');
  });

  test('un toucher rend la retouche', () => {
    const calls: string[] = [];
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing={false} onDone={() => calls.push('done')} />);
    act(() => done(container).click());
    expect(calls).toEqual(['done']);
  });

  test('pendant le rendu, il attend : occupé, et un second toucher ne remet rien', () => {
    const calls: string[] = [];
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing onDone={() => calls.push('done')} />);
    const button = done(container);
    expect(button.getAttribute('aria-busy')).toBe('true');
    act(() => button.click());
    expect(calls).toEqual([]);
  });

  test('#26812 — une vidéo qu’on rend montre sa part, un cercle à côté du bouton ; sans part connue, aucun', () => {
    const progress = createRetouchRenderProgress();
    const container = mount(<StudioRetouchDoneRow lang="fr" shown failed={false} finishing={progress} onDone={() => undefined} />);
    const ring = () => container.querySelector('[role="progressbar"]');
    expect(done(container).getAttribute('aria-busy')).toBe('true');
    expect(ring()).toBeNull();
    act(() => progress.setState({ fraction: 0.42 }));
    expect(ring()?.getAttribute('aria-valuenow')).toBe('42');
  });

  test('#26812 — deux vidéos à rendre : le cercle avance sur l’ensemble, puis tout est rendu', async () => {
    const plays: { readonly report: (played: number | null) => void; readonly end: () => void }[] = [];
    const renderVideo: StudioRetouchVideoDeps = {
      createSurface: () => ({ context: new Proxy({}, { get: () => () => undefined, set: () => true }) as never, videoTracks: () => [] }),
      loadImage: async () => null,
      loadVideo: async () => ({
        frame: {} as CanvasImageSource,
        aspectRatio: 9 / 16,
        audioTracks: [],
        seek: async () => undefined,
        play: (report) => new Promise((end) => plays.push({ report, end })),
        release: () => undefined,
      }),
      record: () => ({ mimeType: 'video/mp4', stop: async () => new Blob(['mp4'], { type: 'video/mp4' }) }),
    };
    const files = ['a.mp4', 'b.mp4'].map((name) => new File(['x'], name, { type: 'video/mp4' }));
    const pages = files.map((file, index): StudioPage => ({
      ...emptyStudioPage(`p${index}`, `t${index}`, 'fr'),
      background: { file, previewUrl: 'blob:clip', mediaType: 'video', upload: { phase: 'uploading', progress: 0 }, caption: '', pose: IDENTITY_POSE, muted: true },
    }));
    const returned: string[] = [];
    const retouch: StudioRetouch = { file: null, renderVideo, onDone: () => undefined, onCancel: () => undefined, series: { files, focus: 0, onDone: (all) => returned.push(...all.map(({ file }) => file.name)) } };
    const Host = () => {
      const { finishing, retouchFailed, finishRetouch } = useStudioRetouchFinish(retouch, () => pages[0]!, () => null, () => ({ pages, seeded: files.map((original, index) => ({ index, pageId: `p${index}`, original })) }));
      return <StudioRetouchDoneRow lang="fr" shown failed={retouchFailed} finishing={finishing} onDone={() => void finishRetouch()} />;
    };
    const container = mount(<Host />);
    const part = () => container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow');
    const played = async (count: number) => {
      for (let turn = 0; turn < 200 && plays.length < count; turn += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1)));
    };
    act(() => done(container).click());
    await played(1);
    act(() => plays[0]?.report(0.5));
    expect(part()).toBe('25');
    act(() => plays[0]?.end());
    await played(2);
    act(() => plays[1]?.report(0.5));
    expect(part()).toBe('75');
    act(() => plays[1]?.end());
    for (let turn = 0; turn < 200 && returned.length === 0; turn += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1)));
    expect(returned).toHaveLength(2);
    expect(done(container).getAttribute('aria-busy')).toBeNull();
  });
});
