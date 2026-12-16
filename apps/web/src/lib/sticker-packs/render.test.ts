import { describe, expect, test } from 'bun:test';

import type { StickerGauge } from '@meeshy/shared/types/sticker-gauge';
import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';

import { gaugeSvg, renderInstantSvg, zoneText } from './render';

const zone = (overrides: Partial<StickerTextZone> = {}): StickerTextZone => ({
  slot: 'ligne1',
  label: 'Lieu',
  box: { x: 100, y: 200, width: 200, height: 60 },
  defaultText: 'Lyon',
  maxLength: 12,
  maxLines: 1,
  minFontSize: 14,
  maxFontSize: 40,
  color: '#1C1941',
  weight: 'bold',
  align: 'center',
  ...overrides,
});

describe('le texte d’une zone de pack (#23796)', () => {
  test('une zone droite s’écrit sans transformation', () => {
    expect(zoneText(zone(), 'Lyon', 'pk-a-0')).not.toContain('transform=');
  });

  test('une zone penchée s’écrit tournée de son inclinaison, autour du centre de sa boîte, découpe comprise', () => {
    const svg = zoneText(zone({ rotation: -4.5 }), 'Lyon', 'pk-a-0');
    expect(svg.startsWith('<g transform="rotate(-4.5 200 230)">')).toBe(true);
    expect(svg.endsWith('</g></g>')).toBe(true);
  });
});

describe('une zone écrit dans la police que son pack déclare (#23530)', () => {
  test('une police connue s’écrit par son nom de zone, à sa graisse, la police système en repli', () => {
    const svg = zoneText(zone({ font: 'baloo2-800' }), 'Lyon', 'pk-a-0');
    expect(svg).toContain(`font-family="'meeshy-zone-baloo2-800',system-ui,`);
    expect(svg).toContain('font-weight="800"');
  });

  test('une police statique s’écrit à sa graisse normale', () => {
    expect(zoneText(zone({ font: 'bungee', weight: 'black' }), 'Lyon', 'pk-a-0')).toContain('font-weight="400"');
  });

  test('une police inconnue s’écrit dans la police système, à la graisse de la zone', () => {
    const svg = zoneText(zone({ font: 'comic-sans' }), 'Lyon', 'pk-a-0');
    expect(svg).toContain(`font-family="system-ui,`);
    expect(svg).toContain('font-weight="700"');
  });

  test('l’Instant déclare une fois chaque police de ses zones, servie avec les dessins du catalogue', () => {
    const svg = renderInstantSvg(
      { title: 'Météo', zones: [zone({ font: 'bungee' }), zone({ slot: 'ligne2', font: 'bungee' }), zone({ slot: 'ligne3', font: 'quicksand-700' })] },
      { imageHref: '/a.webp', slots: {}, uid: 'u' },
    );
    expect(svg.match(/@font-face/g)).toHaveLength(2);
    expect(svg).toContain(`@font-face{font-family:'meeshy-zone-bungee';src:url('/stickers/catalogue/fonts/bungee.ttf') format('truetype');font-weight:400;font-display:swap}`);
    expect(svg).toContain(`url('/stickers/catalogue/fonts/quicksand.ttf') format('truetype');font-weight:700;`);
  });

  test('un Instant sans police connue ne déclare aucune police', () => {
    expect(renderInstantSvg({ title: 'Lieu', zones: [zone(), zone({ slot: 'ligne2', font: 'comic-sans' })] }, { imageHref: '/a.webp', slots: {}, uid: 'u' })).not.toContain('<style');
  });
});

describe('la jauge d’un Instant se pose à la valeur écrite (#23532)', () => {
  const ring: StickerGauge = {
    slot: 'ligne1',
    reading: 'pourcentage',
    min: 0,
    max: 100,
    floor: 0,
    ceil: 1,
    m: [2, 0, 0, 2, 0, 0],
    pieces: [{ kind: 'arc', cx: 120, cy: 120, r: 60, start: -90, sweep: 360, width: 16, cap: 'round', paint: { gradient: { from: '#db2777', to: '#f59e0b', x1: 0, y1: 0, x2: 1, y2: 1 } }, opacity: 1 }],
  };
  const bar: StickerGauge = {
    slot: 'ligne1',
    reading: 'pourcentage',
    min: 0,
    max: 100,
    floor: 0,
    ceil: 1,
    pieces: [{ kind: 'barre', x: 40, y: 100, width: 160, height: 20, radius: 10, floor: 16, paint: { color: '#0d9488' }, opacity: 0.8 }],
  };
  const widthAt = (text: string): number => Number(gaugeSvg(bar, text, 'pk-a-g0').match(/width="([\d.]+)"/)?.[1]);

  test('une barre s’allonge avec la valeur : au bord bas sa longueur minimale, au milieu la moitié, au bord haut toute sa longueur', () => {
    expect(widthAt('0 %')).toBe(16);
    expect(widthAt('50 %')).toBe(80);
    expect(widthAt('100 %')).toBe(160);
    expect(gaugeSvg(bar, '50 %', 'pk-a-g0')).toContain('opacity="0.8"');
  });

  test('un anneau se pose dans la matrice du dessin, son dégradé déclaré une fois, à sa clé', () => {
    const svg = gaugeSvg(ring, '25 %', 'pk-a-g0');
    expect(svg.startsWith('<g transform="matrix(2 0 0 2 0 0)">')).toBe(true);
    expect(svg).toContain('<linearGradient id="pk-a-g0-0" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#db2777"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>');
    expect(svg).toContain('stroke="url(#pk-a-g0-0)"');
    expect(svg).toContain('stroke-linecap="round"');
  });

  test('un texte sans valeur ne pose aucune jauge', () => {
    expect(gaugeSvg(bar, 'bientôt', 'pk-a-g0')).toBe('');
  });

  test('l’Instant pose ses jauges sous ses textes, à la valeur de leur zone', () => {
    const svg = renderInstantSvg({ title: 'Batterie', zones: [zone({ defaultText: '80 %' })], gauges: [bar] }, { imageHref: '/a.webp', slots: { ligne1: '50 %' }, uid: 'a' });
    expect(svg.indexOf('<rect x="40"')).toBeGreaterThan(svg.indexOf('<image'));
    expect(svg.indexOf('<rect x="40"')).toBeLessThan(svg.indexOf('data-zone='));
    expect(svg).toContain('width="80"');
  });
});

describe('une zone à morceaux écrit sa valeur répartie, chaque morceau dans sa boîte (#23531)', () => {
  const clock = zone({
    label: 'Heure',
    box: { x: 40, y: 150, width: 420, height: 220 },
    defaultText: '12:00',
    maxLines: 2,
    maxFontSize: 96,
    rotation: -3.9,
    split: {
      by: 'parts',
      separator: ':',
      pieces: [
        { box: { x: 40, y: 160, width: 180, height: 200 }, maxFontSize: 160 },
        { box: { x: 280, y: 150, width: 180, height: 200 }, maxFontSize: 150 },
      ],
    },
  });
  const render = (slots: Readonly<Record<string, string>>): string => renderInstantSvg({ title: 'Horloge', zones: [clock] }, { imageHref: '/a.webp', slots, uid: 'u' });
  const texts = (svg: string): readonly string[] => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((match) => match[1] as string);

  test('les volets d’une horloge écrivent chacun sa part de l’heure saisie, penchés autour de leur propre centre', () => {
    const svg = render({ ligne1: '09:41' });
    expect(texts(svg)).toEqual(['09', '41']);
    expect(svg).toContain('rotate(-3.9 130 260)');
    expect(svg).toContain('rotate(-3.9 370 250)');
    expect(svg).toContain('id="pk-u-0"');
    expect(svg).toContain('id="pk-u-0-1"');
  });

  test('une valeur que les morceaux ne savent pas couper s’écrit entière dans la zone', () => {
    expect(texts(render({ ligne1: 'midi' }))).toEqual(['midi']);
  });

  test('sans valeur saisie, le texte par défaut se répartit comme le dessin', () => {
    expect(texts(render({}))).toEqual(['12', '00']);
  });
});

describe('le calque des zones posé SUR un film (#23218)', () => {
  test('sans image, le SVG ne porte que les textes : il se pose au-dessus de la couche Lottie', () => {
    const svg = renderInstantSvg({ title: 'Carte', zones: [zone()] }, { slots: { ligne1: 'Dakar' }, uid: 'f' });
    expect(svg).not.toContain('<image');
    expect(svg).toContain('Dakar');
  });

  test('avec une image, elle reste dessinée sous les textes, comme avant', () => {
    expect(renderInstantSvg({ title: 'Carte', zones: [zone()] }, { imageHref: '/a.webp', slots: {}, uid: 'f' })).toContain('<image href="/a.webp"');
  });
});
