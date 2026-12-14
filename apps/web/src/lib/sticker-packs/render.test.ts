import { describe, expect, test } from 'bun:test';

import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';

import { zoneText } from './render';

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
