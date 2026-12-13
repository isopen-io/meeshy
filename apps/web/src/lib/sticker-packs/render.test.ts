import { describe, expect, test } from 'bun:test';

import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';

import { renderInstantSvg, zoneText } from './render';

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
