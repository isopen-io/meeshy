import { describe, expect, test } from 'bun:test';
import type { AppearanceDesign } from '@meeshy/shared/types/appearance-design';
import { APPEARANCE_GAMUT } from '@meeshy/shared/utils/appearance-gamut';
import type { ConversationAppearance } from '@meeshy/shared/types/conversation-appearance';

import { backdropViewOf, designStyle, designStyleCacheSize } from './backdrop-view';
import { findWallpaperDesign } from './wallpaper-catalog';

const appearance = (background: ConversationAppearance['background']): ConversationAppearance => ({ v: 1, background, accent: null, animate: true });
/** Un modèle du catalogue tel qu'un client d'avant la profondeur le lit (#25916) : sa forme seule, sous une clé à lui. */
const withoutDepth = (design: AppearanceDesign | undefined): AppearanceDesign | undefined => {
  if (design === undefined) return undefined;
  const { depth: _depth, ...shape } = design;
  return { ...shape, key: `${design.key}-plat` };
};
const pattern = withoutDepth(findWallpaperDesign('essentiels', 'chevrons'));
const scene = withoutDepth(findWallpaperDesign('illustrations', 'baobab'));
const gradient = withoutDepth(findWallpaperDesign('essentiels', 'aurore'));
const args = { scheme: 'dark', accent: '#6366F1', photoSrc: undefined } as const;
const prisme = withoutDepth(findWallpaperDesign('essentiels', 'signature-prisme'));

describe('ce que le fond peint', () => {
  test('Signature ne pose rien : le CSS d’origine peint, à l’identique', () => {
    expect(backdropViewOf({ ...args, appearance: appearance({ kind: 'signature' }), design: undefined })).toEqual({ kind: 'signature' });
  });

  test('Signature peint le fond signature du TYPE de la conversation quand son dessin est connu (#24350)', () => {
    expect(prisme).toBeDefined();
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'signature' }), design: undefined, signature: prisme });
    expect(view).toEqual({ kind: 'design', style: designStyle({ pack: 'essentiels', design: prisme!, scheme: 'dark', accent: '#6366F1' }), flipInRtl: false, driftPeriod: prisme!.tile!.height * prisme!.tile!.scale });
  });

  test('un motif en tuile droite dérive sous le fil d’une tuile entière par période (#24363) ; une scène, un dégradé ou une tuile tournée restent fixes', () => {
    const chevrons = backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'essentiels', design: 'chevrons' }), design: pattern });
    expect(chevrons).toMatchObject({ kind: 'design', driftPeriod: pattern!.tile!.height * pattern!.tile!.scale });
    const fixed = [scene, gradient].map((design) => backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'x', design: 'y' }), design }));
    fixed.forEach((view) => expect('driftPeriod' in view).toBe(false));
    const rotated = { ...pattern!, tile: { ...pattern!.tile!, rotation: 30 } };
    expect('driftPeriod' in backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'x', design: 'y' }), design: rotated })).toBe(false);
  });

  test('un modèle inconnu ou une photo illisible retombent sur le fond signature du type, pas sur la couche CSS (#24350)', () => {
    const signatureView = backdropViewOf({ ...args, appearance: appearance({ kind: 'signature' }), design: undefined, signature: prisme });
    expect(backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'inconnu', design: 'x' }), design: undefined, signature: prisme })).toEqual(signatureView);
    const photo = { kind: 'photo', attachmentId: 'a'.repeat(24), veil: 0.3, blur: 8 } as const;
    expect(backdropViewOf({ ...args, appearance: appearance(photo), design: undefined, signature: prisme })).toEqual(signatureView);
  });

  test('un fond choisi l’emporte sur le fond signature du type', () => {
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'solid', color: 'azur' }), design: undefined, signature: prisme });
    expect(view.kind).toBe('solid');
  });

  test('la couleur unie lit la surface de la gamme dans le schéma courant', () => {
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'solid', color: 'azur' }), design: undefined });
    expect(view).toEqual({ kind: 'solid', style: { backgroundColor: APPEARANCE_GAMUT.azur.dark.surface } });
    const light = backdropViewOf({ ...args, scheme: 'light', appearance: appearance({ kind: 'solid', color: 'azur' }), design: undefined });
    expect(light).toEqual({ kind: 'solid', style: { backgroundColor: APPEARANCE_GAMUT.azur.light.surface } });
  });

  test('un motif se répète à la taille de sa tuile fois l’échelle, sans réseau', () => {
    expect(pattern).toBeDefined();
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'essentiels', design: 'chevrons' }), design: pattern });
    if (view.kind !== 'design') throw new Error('attendu un dessin');
    const tile = pattern?.tile;
    expect(view.style.backgroundRepeat).toBe('repeat');
    expect(view.style.backgroundSize).toBe(`${(tile?.width ?? 0) * (tile?.scale ?? 1)}px ${(tile?.height ?? 0) * (tile?.scale ?? 1)}px`);
    expect(view.style.backgroundImage?.startsWith('url("data:image/svg+xml;utf8,')).toBe(true);
  });

  test('une illustration s’ancre et le baobab se retourne en RTL', () => {
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'illustrations', design: 'baobab' }), design: scene });
    if (view.kind !== 'design') throw new Error('attendu un dessin');
    expect(view.flipInRtl).toBe(true);
    expect(view.style.backgroundPosition).toBe('right bottom');
  });

  test('un dégradé couvre le fil', () => {
    const view = backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'essentiels', design: 'aurore' }), design: gradient });
    if (view.kind !== 'design') throw new Error('attendu un dessin');
    expect(view.style.backgroundSize).toBe('cover');
  });

  test('l’accent entre dans le dessin : un autre accent, un autre dessin', () => {
    const a = designStyle({ pack: 'essentiels', design: gradient!, scheme: 'dark', accent: '#6366F1' });
    const b = designStyle({ pack: 'essentiels', design: gradient!, scheme: 'dark', accent: '#E0604E' });
    expect(a.backgroundImage).not.toBe(b.backgroundImage);
  });

  test('un modèle inconnu retombe sur Signature, jamais une erreur', () => {
    expect(backdropViewOf({ ...args, appearance: appearance({ kind: 'design', pack: 'inconnu', design: 'x' }), design: undefined })).toEqual({ kind: 'signature' });
  });

  test('une photo illisible retombe sur Signature ; lisible, elle porte flou et voile', () => {
    const photo = { kind: 'photo', attachmentId: 'a'.repeat(24), veil: 0.3, blur: 8 } as const;
    expect(backdropViewOf({ ...args, appearance: appearance(photo), design: undefined })).toEqual({ kind: 'signature' });
    const view = backdropViewOf({ ...args, appearance: appearance(photo), design: undefined, photoSrc: 'https://x/p.jpg' });
    expect(view).toMatchObject({ kind: 'photo', src: 'https://x/p.jpg', blur: 8, veil: 0.3 });
  });

  test('le voile est le fond primaire d’iOS du schéma (MeeshyColors.backgroundPrimary : #09090B en sombre, blanc en clair)', () => {
    const photo = { kind: 'photo', attachmentId: 'a'.repeat(24), veil: 0.3, blur: 0 } as const;
    expect(backdropViewOf({ ...args, appearance: appearance(photo), design: undefined, photoSrc: 'x' })).toMatchObject({ veilColor: '9, 9, 11' });
    expect(backdropViewOf({ ...args, scheme: 'light', appearance: appearance(photo), design: undefined, photoSrc: 'x' })).toMatchObject({ veilColor: '255, 255, 255' });
  });

  test('« Réduire la transparence » force un voile d’au moins 0,6', () => {
    const photo = { kind: 'photo', attachmentId: 'a'.repeat(24), veil: 0.1, blur: 0 } as const;
    const view = backdropViewOf({ ...args, appearance: appearance(photo), design: undefined, photoSrc: 'x', reducedTransparency: true });
    expect(view).toMatchObject({ veil: 0.6 });
  });

  test('le cache des dessins reste borné à 32', () => {
    for (let i = 0; i < 50; i += 1) designStyle({ pack: 'essentiels', design: pattern!, scheme: 'dark', accent: `#${(100000 + i).toString()}` });
    expect(designStyleCacheSize()).toBeLessThanOrEqual(32);
  });
});
