import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

const WEB = readFileSync(join(import.meta.dir, 'kernel.css'), 'utf8');
const IOS = readFileSync(join(import.meta.dir, '../../../ios/Meeshy/Features/Kernel/KernelPinPad.swift'), 'utf8');
const ios = (name: string): number => Number(new RegExp(`static let ${name}[^=]*= ([\\d.]+)`).exec(IOS)?.[1]);
const [atRest = '', moving = ''] = WEB.split('@media (prefers-reduced-motion: no-preference)');

test('le pavé web a les mesures du pavé iOS (#23089)', () => {
  expect(atRest).toContain(`--press-scale: ${ios('pressedKeyScale')};`);
  expect(atRest).toContain(`clamp(${ios('smallestKey')}px`);
  expect(atRest).toContain(`${ios('largestKey')}px)`);
  expect(atRest).toContain(`${ios('chromeHeight')}px`);
  expect(moving).toContain(`scale: ${ios('filledDotScale')};`);
  expect(moving).toContain(`scale: ${ios('haloScale')};`);
});

test('sous « Réduire les animations », ni les points ni l’anneau ne bougent, et la teinte de l’hôte reste', () => {
  expect(atRest).not.toMatch(/animation:|scale: 1\./);
  expect(atRest).toContain('var(--kernel-tint, var(--color-ios-brand))');
});
