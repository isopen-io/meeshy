import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { kitMount } from '@/test-support/kit-mount';

import { contrastRatio, mixHex } from './kit-color';
import {
  MEESHY_PROGRESS_RING,
  MeeshyProgressRing,
  meeshyProgressRingCountdown,
  meeshyProgressRingCountdownValue,
  meeshyProgressRingDigitScale,
  meeshyProgressRingDigitsText,
  meeshyProgressRingPercentText,
  meeshyProgressRingPropsEqual,
  meeshyProgressRingRecipe,
} from './meeshy-progress-ring';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

isolateInterfaceLanguage();

const { mount, render } = kitMount();

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const plain = (text: string | null | undefined): string => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');

type PercentVector = {
  readonly progres: number | null;
  readonly diametre: number;
  readonly pourcentage: number | null;
  readonly chiffre: number | null;
  readonly signe: boolean;
  readonly chiffreTaille?: 'micro' | 'small';
};

type CountdownVector = {
  readonly reste: number | null;
  readonly total: number | null;
  readonly fraction: number;
  readonly minutes: number | null;
  readonly continu?: boolean;
  readonly echu?: boolean;
};

const VECTORS = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../docs/product/kit/K09-MeeshyProgressRing.vectors.json', import.meta.url)), 'utf8'),
) as {
  readonly trait: readonly { readonly diametre: number; readonly trait: number; readonly rayon: number }[];
  readonly pourcentage: readonly PercentVector[];
  readonly centre: readonly { readonly progres: number; readonly valeurDite: string }[];
  readonly arc: readonly { readonly progres: number; readonly arcPlancher: number }[];
  readonly chiffreAffiche: readonly { readonly langue: string; readonly chiffre: number; readonly signe: boolean; readonly texte: string }[];
  readonly balayage: { readonly fraction: number; readonly dureeSecondes: number; readonly transitionSecondes: number };
  readonly opacites: { readonly piste: number; readonly pisteContrasteAccru: number };
  readonly encre: readonly { readonly ton: 'plain' | 'deep' | 'onLight' | 'theme'; readonly encre: 'onMedia' | 'themeInk' }[];
  readonly contraste: { readonly arcMin: number; readonly disqueOmbreMin: number };
  readonly valeursDites: readonly { readonly langue: string; readonly pourcentage?: number; readonly texte?: string; readonly indetermine?: boolean }[];
  readonly decompteDiametre: number;
  readonly decompte: readonly CountdownVector[];
  readonly decompteValeursDites: readonly { readonly langue: string; readonly reste: number | null; readonly texte: string }[];
};

const ring = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[role="progressbar"]');
  if (found === null) throw new Error('anneau absent');
  return found;
};

describe('MeeshyProgressRing — la recette en valeurs', () => {
  test('trait et rayon suivent les vecteurs de parité de la fiche', () => {
    for (const vector of VECTORS.trait) {
      const recipe = meeshyProgressRingRecipe({ progress: 0.5, diameter: vector.diametre });
      expect(recipe.stroke).toBe(vector.trait);
      expect(recipe.radius).toBe(vector.rayon);
    }
  });

  test('la fraction est bornée, un non-nombre vaut 0, une absence est indéterminée', () => {
    expect(meeshyProgressRingRecipe({ progress: 1.7, diameter: 44 }).fraction).toBe(1);
    expect(meeshyProgressRingRecipe({ progress: -0.5, diameter: 44 }).fraction).toBe(0);
    expect(meeshyProgressRingRecipe({ progress: Number.NaN, diameter: 44 }).fraction).toBe(0);
    expect(meeshyProgressRingRecipe({ progress: null, diameter: 44 }).isIndeterminate).toBe(true);
  });

  test('le chiffre n’existe pas sous 22, ni avec un centre, ni en indéterminé ; le signe dès 40', () => {
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 14 }).digits).toBeNull();
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 22 }).digits).toBe(60);
    expect(meeshyProgressRingRecipe({ progress: 0.6, diameter: 22 }).showsSign).toBe(false);
    expect(meeshyProgressRingRecipe({ progress: 0.62, diameter: 44 }).showsSign).toBe(true);
    expect(meeshyProgressRingRecipe({ progress: 0.5, diameter: 44, hasCenter: true }).digits).toBeNull();
    expect(meeshyProgressRingRecipe({ progress: null, diameter: 44 }).digits).toBeNull();
  });

  test('sous réduire les animations, le balayage ne tourne pas et la piste s’élargit sous contraste accru', () => {
    const recipe = meeshyProgressRingRecipe({ progress: null, diameter: 44, reduceMotion: true, increasedContrast: true });
    expect(recipe.sweeps).toBe(true);
    expect(recipe.spins).toBe(false);
    expect(recipe.trackOpacity).toBe(0.6);
  });
});

describe('MeeshyProgressRing — le composant', () => {
  test('un seul élément progressbar : nom, valeur déterminée et valeur dite', () => {
    const container = mount(<MeeshyProgressRing progress={0.62} label="Publication" diameter={44} />);
    const found = ring(container);
    expect(found.getAttribute('aria-label')).toBe('Publication');
    expect(found.getAttribute('aria-valuenow')).toBe('62');
    expect(found.getAttribute('aria-valuetext')).toContain('62');
  });

  test('valueText prime sur le pourcentage', () => {
    const container = mount(<MeeshyProgressRing progress={0.4} label="Envoi" valueText="2 sur 5" />);
    expect(ring(container).getAttribute('aria-valuetext')).toBe('2 sur 5');
  });

  test('indéterminé : pas de valeur numérique, valeur dite « En cours »', () => {
    const container = mount(<MeeshyProgressRing progress={null} label="Envoi" busyText="En cours" />);
    const found = ring(container);
    expect(found.hasAttribute('aria-valuenow')).toBe(false);
    expect(found.getAttribute('aria-valuetext')).toBe('En cours');
  });

  test('label absent : l’anneau sort de l’arbre d’accessibilité', () => {
    const container = mount(<MeeshyProgressRing progress={0.3} label={null} />);
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  test('un centre remplace le chiffre et reste masqué aux lecteurs', () => {
    const container = mount(
      <MeeshyProgressRing progress={0.5} label="Lecture" diameter={102}>
        <span data-centre="">▶</span>
      </MeeshyProgressRing>,
    );
    expect(container.querySelector('[data-centre]')).not.toBeNull();
    expect(container.querySelector('[data-kit-progress-ring-digits]')).toBeNull();
  });

  test('l’arc se pose sans transition sous « réduire les animations », et rejoint sa valeur sinon', () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const stub = (matches: (query: string) => boolean) =>
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: (query: string) => ({ matches: matches(query) }) });
    stub((query) => query.includes('reduce'));
    const reduced = mount(<MeeshyProgressRing progress={0.5} label="Envoi" />);
    expect(reduced.querySelector('[data-kit-progress-ring-arc]')?.hasAttribute('data-animates')).toBe(false);
    stub(() => false);
    const moving = mount(<MeeshyProgressRing progress={0.5} label="Envoi" />);
    expect(moving.querySelector('[data-kit-progress-ring-arc]')?.hasAttribute('data-animates')).toBe(true);
    if (previous === undefined) Reflect.deleteProperty(window, 'matchMedia');
    else Object.defineProperty(window, 'matchMedia', previous);
  });
});

describe('MeeshyProgressRing — la parité avec la fiche (vecteurs)', () => {
  test('pourcentage, chiffre, signe et taille du chiffre suivent les vecteurs', () => {
    for (const vector of VECTORS.pourcentage) {
      const recipe = meeshyProgressRingRecipe({ progress: vector.progres, diameter: vector.diametre });
      expect(recipe.percent).toBe(vector.pourcentage);
      expect(recipe.digits).toBe(vector.chiffre);
      expect(recipe.showsSign).toBe(vector.signe);
      expect(recipe.digitSize).toBe(vector.chiffreTaille ?? null);
    }
  });

  test('un point à midi dès 0 %, balayage, durées et opacités de la fiche', () => {
    for (const vector of VECTORS.arc) {
      expect(meeshyProgressRingRecipe({ progress: vector.progres }).arcFraction).toBe(vector.arcPlancher);
    }
    expect(MEESHY_PROGRESS_RING.sweepFraction).toBe(VECTORS.balayage.fraction);
    expect(MEESHY_PROGRESS_RING.sweepSeconds).toBe(VECTORS.balayage.dureeSecondes);
    expect(MEESHY_PROGRESS_RING.transitionSeconds).toBe(VECTORS.balayage.transitionSecondes);
    expect(MEESHY_PROGRESS_RING.trackOpacity).toBe(VECTORS.opacites.piste);
    expect(MEESHY_PROGRESS_RING.trackOpacityHighContrast).toBe(VECTORS.opacites.pisteContrasteAccru);
  });

  test('l’encre suit le ton', () => {
    for (const vector of VECTORS.encre) {
      expect(meeshyProgressRingRecipe({ progress: 0.5, tone: vector.ton }).ink).toBe(vector.encre);
    }
  });

  test('le chiffre affiché et la valeur dite suivent la langue', () => {
    for (const vector of VECTORS.chiffreAffiche) {
      expect(plain(meeshyProgressRingDigitsText(vector.chiffre, vector.signe, vector.langue))).toBe(vector.texte);
    }
    for (const vector of VECTORS.valeursDites) {
      if (vector.pourcentage === undefined || vector.texte === undefined) continue;
      expect(plain(meeshyProgressRingPercentText(vector.pourcentage, vector.langue))).toBe(vector.texte);
    }
  });

  test('le chiffre se réduit jusqu’à 60 % plutôt que déborder du cercle intérieur', () => {
    expect(meeshyProgressRingDigitScale({ text: '60', size: 9, innerDiameter: 16 })).toBe(1);
    const tight = meeshyProgressRingDigitScale({ text: '100', size: 9, innerDiameter: 16 });
    expect(tight).toBeLessThan(1);
    expect(tight).toBeGreaterThanOrEqual(MEESHY_PROGRESS_RING.digitsMinimumScale);
    expect(meeshyProgressRingDigitScale({ text: '100 000 %', size: 12, innerDiameter: 4 })).toBe(MEESHY_PROGRESS_RING.digitsMinimumScale);
    const tokens = read('../../../../../packages/design-tokens/ios.css');
    expect(tokens).toContain(`--ios-font-micro: ${MEESHY_PROGRESS_RING.digitPixels.micro}px;`);
    expect(tokens).toContain(`--ios-font-small: ${MEESHY_PROGRESS_RING.digitPixels.small}px;`);
  });

  test('l’encre du média tient 3:1 sur le fond de marque et sur le disque d’ombre posé sur du blanc', () => {
    const tokens = read('../../../../../packages/design-tokens/ios.css');
    const token = (name: string): string => {
      const found = new RegExp(`--ios-${name}:\\s*(#[0-9a-fA-F]{3,6})`).exec(tokens)?.[1];
      if (found === undefined) throw new Error(`jeton ${name} absent`);
      return found;
    };
    const scrimShare = Number(/--ios-scrim:\s*color-mix\(in srgb, (#[0-9a-fA-F]{6}) (\d+)%/.exec(tokens)?.[2] ?? 'NaN') / 100;
    const scrimInk = /--ios-scrim:\s*color-mix\(in srgb, (#[0-9a-fA-F]{6})/.exec(tokens)?.[1] ?? '';
    const ink = token('on-media');
    for (const ground of [token('indigo-500'), token('indigo-700')]) {
      expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(VECTORS.contraste.arcMin);
    }
    const scrimOverWhite = mixHex(scrimInk, '#ffffff', scrimShare);
    expect(contrastRatio(ink, scrimOverWhite)).toBeGreaterThanOrEqual(VECTORS.contraste.disqueOmbreMin);
  });
});

describe('MeeshyProgressRing — le décompte', () => {
  test('la part qui reste et les minutes suivent les vecteurs', () => {
    for (const vector of VECTORS.decompte) {
      const countdown = meeshyProgressRingCountdown({ remaining: vector.reste, total: vector.total });
      expect(countdown.fraction).toBeCloseTo(vector.fraction, 6);
      expect(countdown.remainingMinutes).toBe(vector.minutes);
      expect(countdown.isContinuous).toBe(vector.continu === true);
      expect(countdown.isOver).toBe(vector.echu === true);
    }
  });

  test('la valeur dite du décompte, en français par défaut', () => {
    for (const vector of VECTORS.decompteValeursDites) {
      const countdown = meeshyProgressRingCountdown({ remaining: vector.reste, total: 28800 });
      expect(plain(meeshyProgressRingCountdownValue(countdown, { locale: vector.langue }))).toBe(vector.texte);
    }
  });

  test('l’anneau de décompte : diamètre 34, aucun chiffre, la valeur dite est le temps qui reste', () => {
    const countdown = meeshyProgressRingCountdown({ remaining: 2520, total: 3600 });
    const container = mount(<MeeshyProgressRing countdown={countdown} label="Partage de position" />);
    const found = ring(container);
    expect(found.style.width).toBe(`${VECTORS.decompteDiametre}px`);
    expect(container.querySelector('[data-kit-progress-ring-digits]')).toBeNull();
    expect(found.getAttribute('aria-valuenow')).toBe('70');
    expect(plain(found.getAttribute('aria-valuetext'))).toBe('reste 42 min');
  });

  test('un décompte passé par l’hôte prend ses mots et sa valeur dite', () => {
    const countdown = meeshyProgressRingCountdown({ remaining: null, total: null });
    const container = mount(
      <MeeshyProgressRing countdown={countdown} countdownWords={{ continuous: 'continuous', over: 'over', minutes: '{m} min left', hours: '{h} h {mm} left' }} label="Location" />,
    );
    expect(ring(container).getAttribute('aria-valuetext')).toBe('continuous');
  });
});

describe('MeeshyProgressRing — langue, centre, RTL et rendu', () => {
  test('sans locale passée, la valeur dite suit la langue du document', () => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = 'en';
    const container = mount(<MeeshyProgressRing progress={0.62} label="Publishing" />);
    expect(plain(ring(container).getAttribute('aria-valuetext'))).toBe('62%');
    document.documentElement.lang = previous;
  });

  test('un centre posé garde la valeur dite en pourcentage', () => {
    for (const vector of VECTORS.centre) {
      const container = mount(
        <MeeshyProgressRing progress={vector.progres} label="Lecture" locale="fr">
          <span>▶</span>
        </MeeshyProgressRing>,
      );
      expect(plain(ring(container).getAttribute('aria-valuetext'))).toBe(vector.valeurDite);
    }
  });

  test('en RTL l’arc part toujours de midi dans le sens horaire, sans reflet', () => {
    const previous = document.documentElement.dir;
    document.documentElement.dir = 'rtl';
    const container = mount(<MeeshyProgressRing progress={0.4} label="Envoi" />);
    expect(ring(container).querySelector('[data-kit-progress-ring-arc]')).not.toBeNull();
    document.documentElement.dir = previous;
    const css = read('../../styles/kit-progress-ring.css');
    expect(css).not.toMatch(/\[dir|:dir\(|scaleX\(-1\)|scale\(-1/);
  });

  test('deux rendus aux mêmes valeurs sont égaux, même avec une teinte écrite en ligne', () => {
    const base = { progress: 0.5, label: 'Envoi', tint: { solid: 'var(--ios-error)' } } as const;
    expect(meeshyProgressRingPropsEqual(base, { ...base, tint: { solid: 'var(--ios-error)' } })).toBe(true);
    expect(meeshyProgressRingPropsEqual(base, { ...base, tint: { gradient: ['var(--ios-error)'] } })).toBe(false);
    expect(meeshyProgressRingPropsEqual(base, { ...base, progress: 0.51 })).toBe(false);
    const container = mount(<MeeshyProgressRing {...base} />);
    render(<MeeshyProgressRing {...base} progress={0.8} />);
    expect(ring(container).getAttribute('aria-valuenow')).toBe('80');
  });
});

describe('MeeshyProgressRing — la feuille de style et la source', () => {
  const css = read('../../styles/kit-progress-ring.css');
  const sources = [read('./meeshy-progress-ring.tsx'), read('./meeshy-progress-ring-recipe.ts'), css];

  test('le balayage tourne d’un tour régulier en partant de midi', () => {
    const keyframes = /@keyframes kit-progress-ring-spin\s*\{([\s\S]*?)\n\s{2}\}/.exec(css)?.[1] ?? '';
    expect(keyframes).toMatch(/from\s*\{\s*transform:\s*rotate\(-90deg\)/);
    expect(keyframes).toMatch(/to\s*\{\s*transform:\s*rotate\(270deg\)/);
    expect(css).toContain(`animation: kit-progress-ring-spin ${MEESHY_PROGRESS_RING.sweepSeconds}s linear infinite`);
    expect(css).toContain(`transition: stroke-dasharray ${MEESHY_PROGRESS_RING.transitionSeconds * 1000}ms linear`);
  });

  test('l’anneau ne se touche pas', () => {
    expect(/\.kit-progress-ring\s*\{[^}]*pointer-events:\s*none/.test(css)).toBe(true);
  });

  test('sous « augmenter le contraste » la piste passe à 60 %, et sous « réduire les animations » rien ne bouge', () => {
    const contrast = css.slice(css.indexOf('prefers-contrast: more'));
    expect(contrast).toMatch(new RegExp(`opacity:\\s*${MEESHY_PROGRESS_RING.trackOpacityHighContrast}`));
    expect(css).toMatch(new RegExp(`\\.kit-progress-ring__track\\s*\\{[^}]*opacity:\\s*${MEESHY_PROGRESS_RING.trackOpacity}`));
    const reduced = css.slice(css.indexOf('prefers-reduced-motion'));
    expect(reduced).toContain('animation: none');
    expect(reduced).toContain('transition: none');
  });

  test('le chiffre est gras, comme le chiffre iOS', () => {
    expect(/\.kit-progress-ring__digits\s*\{[^}]*font-weight:\s*700/.test(css)).toBe(true);
  });

  test('ni verre ni couleur écrite : seulement des jetons', () => {
    for (const source of sources) {
      expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|backdrop-filter|glass\.css|glass-surface|glassEffect/);
    }
  });
});
