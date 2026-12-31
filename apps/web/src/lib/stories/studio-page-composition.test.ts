import { describe, expect, test } from 'bun:test';

import { emptyStudioPage, type StudioPage, type StudioVisualAsset } from './studio-page';
import { buildStoryCanvasEffectsPages } from './story-document';
import { studioPageComposition } from './studio-page-composition';
import { studioPreviewDocument } from './studio-preview';

const asset = (previewUrl: string, extra: Partial<StudioVisualAsset> = {}): StudioVisualAsset => ({
  previewUrl,
  mediaType: 'video',
  upload: { phase: 'uploading', progress: 0 },
  caption: 'ne voyage pas dans la scène',
  pose: { x: 0.4, y: 0.6, scale: 1.2, rotation: 12 },
  aspectRatio: 0.75,
  ...extra,
});

const EDITED = { frame: { fitMode: 'fill', backdrop: 'blur' }, trim: { start: 1, end: 3 }, muted: true, crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } } as const;

const page: StudioPage = {
  ...emptyStudioPage('page-1', 'texte-1', 'fr'),
  background: asset('blob:fond', EDITED),
  overlay: asset('blob:calque', { ...EDITED, timing: { start: 0.5, end: 2 } }),
  sound: { previewUrl: 'blob:son', upload: { phase: 'uploading', progress: 0 }, plane: 'background' },
  duration: 6,
};

const ready = (id: string) => ({ postMediaId: id, fileUrl: `/${id}` });
const withoutAddresses = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value), (key, entry) => (['postMediaId', 'mediaURL', 'id'].includes(key) ? undefined : entry));

describe('une page du studio, lue pareil par l’aperçu et par la publication', () => {
  test('la scène publiée est celle de l’aperçu, aux adresses près', () => {
    const published = buildStoryCanvasEffectsPages([studioPageComposition(page, { background: ready('fond'), overlay: ready('calque'), sound: ready('son') })], null);
    expect(withoutAddresses(published?.scenes?.[0]?.objects)).toEqual(withoutAddresses(studioPreviewDocument(page)?.scenes[0]?.objects));
    expect(published?.scenes?.[0]?.objects).toHaveLength(3);
  });

  test('le cadre, la coupe et le son coupé d’un fond passé devant ne suivent pas le calque', () => {
    const { overlay, background } = studioPageComposition(page, { background: 'f', overlay: 'c', sound: 's' });
    expect(Object.keys(overlay ?? {}).sort()).toEqual(['aspectRatio', 'filter', 'mediaType', 'pose', 'source', 'timing']);
    expect(background).toMatchObject({ source: 'f', ...EDITED });
  });

  test('un média sans adresse et une transition absente ne laissent aucune clé', () => {
    expect(Object.keys(studioPageComposition({ ...emptyStudioPage('p', 't', 'fr'), background: asset('x') }, { background: undefined, overlay: undefined, sound: undefined }))).toEqual(['id', 'texts']);
  });
});
