import { describe, expect, test } from 'bun:test';

import { emptyStudioPage, type StudioPage, type StudioUploadState, type StudioVisualAsset } from '@/lib/stories/studio-page';
import { IDENTITY_POSE } from '@/lib/stories/studio-pose';
import { StudioPageAssets } from '@/routes/story-compose-footer';
import { StudioPageRail } from '@/routes/story-compose-pages';
import { kitMount } from '@/test-support/kit-mount';

/**
 * #26812 — LA MONTÉE D'UN MÉDIA DU STUDIO SE VOIT, sur la page qu'on édite
 * comme sur les autres : le cercle du kit, sans part tant que rien n'est parti,
 * puis à sa part. Une retouche ne monte rien : aucun cercle.
 */
const { mount } = kitMount();

const asset = (upload: StudioUploadState, over: Partial<StudioVisualAsset> = {}): StudioVisualAsset => ({
  previewUrl: 'blob:photo',
  mediaType: 'image',
  upload,
  caption: '',
  pose: IDENTITY_POSE,
  ...over,
});
const uploading = (progress: number): StudioUploadState => ({ phase: 'uploading', progress });
const ready: StudioUploadState = { phase: 'ready', postMediaId: 'pm-1', fileUrl: '/u/a.jpg' };
const page = (id: string, background: StudioVisualAsset | null): StudioPage => ({ ...emptyStudioPage(id, `t-${id}`, 'fr'), background });
const ringOf = (host: ParentNode | null | undefined) => host?.querySelector('[data-kit-progress-ring]');

describe('la ligne d’un média qui monte', () => {
  const row = (upload: StudioUploadState) =>
    mount(<StudioPageAssets lang="fr" page={page('a', asset(upload))} onRetry={() => undefined} onRemove={() => undefined} onSoundPlane={() => undefined} />).querySelector('[data-asset-phase]');

  test('à zéro, un cercle sans part ; puis le cercle à sa part, et la phrase qui la dit', () => {
    expect(ringOf(row(uploading(0)))?.getAttribute('data-form')).toBe('indeterminate');
    const climbing = row(uploading(0.4));
    expect(ringOf(climbing)?.getAttribute('data-form')).toBe('determinate');
    expect(climbing?.querySelector('[role="status"]')?.textContent).toBe('Envoi… 40 %');
  });

  test('prêt : plus de cercle', () => {
    expect(ringOf(row(ready)) ?? null).toBeNull();
  });
});

describe('la vignette des autres pages', () => {
  const rail = (pages: readonly StudioPage[], options: { readonly retouch?: boolean } = {}) => {
    const host = mount(<StudioPageRail lang="fr" pages={pages} currentPageId="a" onSelect={() => undefined} {...(options.retouch === true ? {} : { onDelete: () => undefined })} />);
    return (id: string) => host.querySelector(`[data-story-studio-page="${id}"]`);
  };

  test('une page dont le média monte porte son cercle ; une page prête, aucun', () => {
    const tile = rail([page('a', null), page('b', asset(uploading(0))), page('c', asset(uploading(0.5))), page('d', asset(ready))]);
    expect(ringOf(tile('b'))?.getAttribute('data-form')).toBe('indeterminate');
    expect(ringOf(tile('c'))?.getAttribute('data-form')).toBe('determinate');
    expect(tile('c')?.getAttribute('aria-busy')).toBe('true');
    expect(ringOf(tile('d')) ?? null).toBeNull();
  });

  test('en retouche, rien ne monte : aucun cercle', () => {
    const tile = rail([page('a', null), page('b', asset(uploading(0)))], { retouch: true });
    expect(ringOf(tile('b')) ?? null).toBeNull();
  });

  test('une vidéo peint sa première image', () => {
    const tile = rail([page('a', null), page('b', asset(ready, { mediaType: 'video', previewUrl: 'blob:clip' }))]);
    expect(tile('b')?.querySelector('video')?.getAttribute('src')).toBe('blob:clip#t=0.001');
  });
});
