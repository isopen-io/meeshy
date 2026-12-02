import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  meeshyGlassPillBottomMargin,
  meeshyGlassPillCarriesGlass,
  meeshyGlassPillEasing,
  meeshyGlassPillFit,
  meeshyGlassPillMorph,
  meeshyGlassPillPlace,
  meeshyGlassPillPresenceRule,
  meeshyGlassPillRecipe,
  meeshyGlassPillRowOffsets,
  meeshyGlassPillRowWidth,
  meeshyGlassPillStep,
  meeshyGlassPillWidth,
  type MeeshyGlassPillLayout,
  type MeeshyGlassPillPresence,
} from './meeshy-glass-pill-recipe';

type Extent = number | 'nan' | 'infinity';

const VECTORS = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K10-MeeshyGlassPill.vectors.json', import.meta.url)), 'utf8')) as {
  readonly recipe: Readonly<Record<string, number | readonly number[] | Readonly<Record<string, number>>>>;
  readonly fit: readonly { readonly hostWidth: number; readonly buttonCount: number; readonly primaryWidth: number | null; readonly size: number; readonly scrolls: boolean; readonly width: number }[];
  readonly width: readonly { readonly layout: 'hug' | 'spread'; readonly hasAbove: boolean; readonly place: number; readonly natural: number; readonly width: number }[];
  readonly presence: {
    readonly duration: readonly { readonly reduceMotion: boolean; readonly seconds: number }[];
    readonly leavesByItsEdge: readonly { readonly presence: MeeshyGlassPillPresence; readonly reduceMotion: boolean; readonly leaves: boolean }[];
    readonly travel: readonly { readonly extent: Extent; readonly margin: number; readonly travel: number }[];
    readonly acceptsTouches: readonly { readonly presence: MeeshyGlassPillPresence; readonly stowedFor: number | null; readonly reduceMotion: boolean; readonly accepts: boolean }[];
  };
  readonly dock: readonly { readonly safeBottom: number; readonly bottom: number }[];
  readonly offsets: readonly { readonly widths: readonly number[]; readonly gap: number; readonly available: number; readonly spreads: boolean; readonly offsets: readonly number[] }[];
  readonly rowWidth: readonly { readonly widths: readonly number[]; readonly gap: number; readonly width: number }[];
};

const extentOf = (extent: Extent): number => (extent === 'nan' ? Number.NaN : extent === 'infinity' ? Number.POSITIVE_INFINITY : extent);

const layoutOf = (layout: 'hug' | 'spread'): MeeshyGlassPillLayout => (layout === 'hug' ? 'hug' : { spread: meeshyGlassPillRecipe.spreadMaxWidth });

describe('MeeshyGlassPillRecipe — les valeurs de la planche', () => {
  test('chaque valeur de la recette est celle des vecteurs communs', () => {
    const wanted = VECTORS.recipe;
    expect(meeshyGlassPillRecipe.restingHeight).toBe(wanted.restingHeight as number);
    expect(meeshyGlassPillRecipe.inset).toBe(wanted.inset as number);
    expect(meeshyGlassPillRecipe.gap).toBe(wanted.gap as number);
    expect(meeshyGlassPillRecipe.radius).toBe(wanted.radius as number);
    expect(meeshyGlassPillRecipe.spreadMaxWidth).toBe(wanted.spreadMaxWidth as number);
    expect(meeshyGlassPillRecipe.expandedMaxWidth).toBe(wanted.expandedMaxWidth as number);
    expect(meeshyGlassPillRecipe.spreadVerticalInset).toBe(wanted.spreadVerticalInset as number);
    expect(meeshyGlassPillRecipe.sideMargin).toBe(wanted.sideMargin as number);
    expect(meeshyGlassPillRecipe.bottomGap).toBe(wanted.bottomGap as number);
    expect(meeshyGlassPillRecipe.minimumBottom).toBe(wanted.minimumBottom as number);
    expect(meeshyGlassPillRecipe.dividerInset).toBe(wanted.dividerInset as number);
    expect(meeshyGlassPillRecipe.dividerHeight).toBe(wanted.dividerHeight as number);
    expect(meeshyGlassPillRecipe.dividerOpacity).toBe(wanted.dividerOpacity as number);
    expect(meeshyGlassPillRecipe.overflow).toBe(wanted.overflow as number);
    expect(meeshyGlassPillRecipe.edgeFade).toBe(wanted.edgeFade as number);
    expect(meeshyGlassPillRecipe.stowMs).toBe(wanted.stowMs as number);
    expect(meeshyGlassPillRecipe.reducedStowMs).toBe(wanted.reducedStowMs as number);
    expect(meeshyGlassPillRecipe.reducedSizeMs).toBe(wanted.reducedSizeMs as number);
    expect(meeshyGlassPillRecipe.sizeMs).toBe(wanted.webSizeMs as number);
    expect([...meeshyGlassPillRecipe.easing]).toEqual([...(wanted.webEasing as readonly number[])]);
    expect([...meeshyGlassPillRecipe.sizes]).toEqual([...(wanted.sizes as readonly number[])]);
    expect(meeshyGlassPillRecipe.hostMargin).toBe(wanted.hostMargin as number);
    expect(meeshyGlassPillRecipe.tapTarget).toBe((wanted.tapTarget as Readonly<Record<string, number>>).web as number);
  });

  test('la hauteur au repos est celle de boutons de 48 dans une marge de 8', () => {
    expect(meeshyGlassPillRecipe.restingHeight).toBe(meeshyGlassPillRecipe.sizes[0] + 2 * meeshyGlassPillRecipe.inset);
    expect(meeshyGlassPillRecipe.radius).toBe(meeshyGlassPillRecipe.restingHeight / 2);
  });
});

describe('MeeshyGlassPillFit — la loi d’ajustement', () => {
  test('chaque vecteur rend la taille, le défilement et la largeur attendus', () => {
    for (const vector of VECTORS.fit) {
      const fit = meeshyGlassPillFit({ availableWidth: meeshyGlassPillPlace(vector.hostWidth), buttonCount: vector.buttonCount, primaryWidth: vector.primaryWidth });
      expect({ size: fit.size, scrolls: fit.scrolls, width: fit.width }).toEqual({ size: vector.size, scrolls: vector.scrolls, width: vector.width });
    }
  });

  test('la place est la largeur de l’hôte moins ses deux bords, jamais négative', () => {
    expect(meeshyGlassPillPlace(390)).toBe(366);
    expect(meeshyGlassPillPlace(10)).toBe(0);
    expect(meeshyGlassPillPlace(Number.NaN)).toBe(0);
  });

  test('l’action principale seule pèse sa largeur plus 16, sans écart', () => {
    expect(meeshyGlassPillFit({ availableWidth: 366, buttonCount: 0, primaryWidth: 100 }).width).toBe(116);
  });

  test('rien du tout pèse 0 et ne défile pas', () => {
    expect(meeshyGlassPillFit({ availableWidth: 366, buttonCount: 0, primaryWidth: null })).toEqual({ size: 48, scrolls: false, width: 0 });
  });

  test('une place absurde ne fait jamais défiler une rangée vide', () => {
    expect(meeshyGlassPillFit({ availableWidth: Number.NaN, buttonCount: 0, primaryWidth: null }).scrolls).toBe(false);
    expect(meeshyGlassPillFit({ availableWidth: -20, buttonCount: 3, primaryWidth: null }).width).toBe(0);
  });

  test('l’échelle de la police agrandit l’écart et la marge, pas les disques', () => {
    const plain = meeshyGlassPillFit({ availableWidth: 366, buttonCount: 7, primaryWidth: null });
    const large = meeshyGlassPillFit({ availableWidth: 366, buttonCount: 7, primaryWidth: null, scale: 2 });
    expect(plain.size).toBe(44);
    expect(large.size).toBe(40);
  });
});

describe('MeeshyGlassPillRecipe — la largeur, la rangée, le verre', () => {
  test('chaque vecteur de largeur : le contenu serre, la répartition plafonne, le dessus étire', () => {
    for (const vector of VECTORS.width) {
      expect(meeshyGlassPillWidth({ layout: layoutOf(vector.layout), hasAbove: vector.hasAbove, place: vector.place, naturalWidth: vector.natural, expandedMaxWidth: meeshyGlassPillRecipe.expandedMaxWidth })).toBe(vector.width);
    }
  });

  test('chaque vecteur de rangée serrée', () => {
    for (const vector of VECTORS.rowWidth) expect(meeshyGlassPillRowWidth(vector.widths, vector.gap)).toBe(vector.width);
  });

  test('chaque vecteur de décalage : serrés à l’écart, répartis par cases égales', () => {
    for (const vector of VECTORS.offsets) {
      expect([...meeshyGlassPillRowOffsets({ widths: vector.widths, gap: vector.gap, available: vector.available, spreads: vector.spreads })]).toEqual([...vector.offsets]);
    }
  });

  test('loi 13 : le verre n’existe que s’il porte quelque chose', () => {
    const base = { hasButtons: false, hasPrimary: false, hasAbove: false, showsRow: true, rowMeasuresEmpty: false } as const;
    expect(meeshyGlassPillCarriesGlass(base)).toBe(false);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasAbove: true })).toBe(true);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasPrimary: true })).toBe(true);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasButtons: true })).toBe(true);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasButtons: true, rowMeasuresEmpty: true })).toBe(false);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasButtons: true, hasPrimary: true, showsRow: false })).toBe(false);
    expect(meeshyGlassPillCarriesGlass({ ...base, hasButtons: true, showsRow: false, hasAbove: true })).toBe(true);
  });

  test('le dock : la zone sûre plus l’écart, jamais sous le plancher', () => {
    for (const vector of VECTORS.dock) {
      expect(meeshyGlassPillBottomMargin({ safeBottom: vector.safeBottom, bottomGap: meeshyGlassPillRecipe.bottomGap, minimumBottom: meeshyGlassPillRecipe.minimumBottom })).toBe(vector.bottom);
    }
  });
});

describe('MeeshyGlassPillPresenceRule — le retrait', () => {
  test('les durées', () => {
    for (const vector of VECTORS.presence.duration) expect(meeshyGlassPillPresenceRule.duration(vector.reduceMotion)).toBeCloseTo(vector.seconds, 9);
  });

  test('elle sort par son bord sauf sous « réduire les animations »', () => {
    for (const vector of VECTORS.presence.leavesByItsEdge) {
      expect(meeshyGlassPillPresenceRule.leavesByItsEdge({ presence: vector.presence, reduceMotion: vector.reduceMotion })).toBe(vector.leaves);
    }
  });

  test('la distance est la hauteur mesurée plus la marge, une hauteur absurde compte pour zéro', () => {
    for (const vector of VECTORS.presence.travel) expect(meeshyGlassPillPresenceRule.travel({ extent: extentOf(vector.extent), margin: vector.margin })).toBe(vector.travel);
  });

  test('elle répond jusqu’au terme du fondu, jamais après, jamais sur une horloge douteuse', () => {
    for (const vector of VECTORS.presence.acceptsTouches) {
      expect(
        meeshyGlassPillPresenceRule.acceptsTouches({ presence: vector.presence, stowedFor: vector.stowedFor ?? Number.POSITIVE_INFINITY, reduceMotion: vector.reduceMotion }),
      ).toBe(vector.accepts);
    }
    expect(meeshyGlassPillPresenceRule.acceptsTouches({ presence: 'stowed', stowedFor: Number.NaN, reduceMotion: false })).toBe(false);
  });
});

describe('MeeshyGlassPillStep — les flèches de la rangée', () => {
  test('→ va au voisin en boucle, ← au précédent', () => {
    expect(meeshyGlassPillStep({ key: 'ArrowRight', index: 0, count: 3, rtl: false })).toBe(1);
    expect(meeshyGlassPillStep({ key: 'ArrowRight', index: 2, count: 3, rtl: false })).toBe(0);
    expect(meeshyGlassPillStep({ key: 'ArrowLeft', index: 0, count: 3, rtl: false })).toBe(2);
  });

  test('le sens s’inverse en RTL', () => {
    expect(meeshyGlassPillStep({ key: 'ArrowRight', index: 1, count: 3, rtl: true })).toBe(0);
    expect(meeshyGlassPillStep({ key: 'ArrowLeft', index: 1, count: 3, rtl: true })).toBe(2);
  });

  test('Début et Fin vont aux bouts, une autre touche ne bouge rien, une rangée vide non plus', () => {
    expect(meeshyGlassPillStep({ key: 'Home', index: 2, count: 3, rtl: false })).toBe(0);
    expect(meeshyGlassPillStep({ key: 'End', index: 0, count: 3, rtl: false })).toBe(2);
    expect(meeshyGlassPillStep({ key: 'Tab', index: 0, count: 3, rtl: false })).toBeNull();
    expect(meeshyGlassPillStep({ key: 'ArrowRight', index: 0, count: 0, rtl: false })).toBeNull();
  });

  test('sans bouton ciblé, → va au premier et ← au dernier', () => {
    expect(meeshyGlassPillStep({ key: 'ArrowRight', index: -1, count: 3, rtl: false })).toBe(0);
    expect(meeshyGlassPillStep({ key: 'ArrowLeft', index: -1, count: 3, rtl: false })).toBe(2);
  });
});

describe('MeeshyGlassPillMorph — le verre suit la taille de son contenu', () => {
  const rest = { width: 172, height: 64 };
  const grown = { width: 366, height: 200 };

  test('le verre repart de son ancienne taille vue comme une échelle de la nouvelle', () => {
    const plan = meeshyGlassPillMorph({ from: rest, to: grown, reduceMotion: false });
    expect(plan).toEqual({ kind: 'scale', ms: 260, from: `scale(${172 / 366}, ${64 / 200})` });
  });

  test('le morphisme est interruptible : il repart d’une taille intermédiaire quelconque', () => {
    const plan = meeshyGlassPillMorph({ from: { width: 250.5, height: 120 }, to: grown, reduceMotion: false });
    expect(plan?.kind).toBe('scale');
  });

  test('la première mesure, un arrondi ou une taille absurde ne jouent rien', () => {
    expect(meeshyGlassPillMorph({ from: rest, to: { width: 172.2, height: 64.3 }, reduceMotion: false })).toBeNull();
    expect(meeshyGlassPillMorph({ from: { width: 0, height: 0 }, to: grown, reduceMotion: false })).toBeNull();
    expect(meeshyGlassPillMorph({ from: rest, to: { width: Number.NaN, height: 10 }, reduceMotion: false })).toBeNull();
  });

  test('« réduire les animations » : un fondu de 200 ms, jamais d’échelle', () => {
    expect(meeshyGlassPillMorph({ from: rest, to: grown, reduceMotion: true })).toEqual({ kind: 'fade', ms: 200 });
  });

  test('« réduire les animations » : un changement de largeur seul (fenêtre, sens d’écriture) ne joue rien', () => {
    expect(meeshyGlassPillMorph({ from: rest, to: { width: 300, height: 64 }, reduceMotion: true })).toBeNull();
  });

  test('la courbe est celle de la planche', () => {
    expect(meeshyGlassPillEasing()).toBe('cubic-bezier(0.2, 0.9, 0.3, 1)');
  });
});
