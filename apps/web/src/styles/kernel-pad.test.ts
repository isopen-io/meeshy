import { readFileSync } from 'node:fs';

import { expect, test } from 'bun:test';

const WEB = readFileSync(new URL('./kernel.css', import.meta.url), 'utf8');
const IOS = readFileSync(new URL('../../../ios/Meeshy/Features/Kernel/KernelPinPad.swift', import.meta.url), 'utf8');
const ios = (name: string): number => Number(new RegExp(`static let ${name}[^=]*= ([\\d.]+)`).exec(IOS)?.[1]);
const [atRest = '', moving = ''] = WEB.split('@media (prefers-reduced-motion: no-preference)');

test('le pavé web a les mesures du pavé iOS (#23089)', () => {
  expect(atRest).toContain(`clamp(${ios('smallestKey')}px`);
  expect(atRest).toContain(`${ios('largestKey')}px)`);
  expect(atRest).toContain(`${ios('chromeHeight')}px`);
  expect(moving).toContain(`scale: ${ios('filledDotScale')};`);
  expect(moving).toContain(`kernel-wave ${ios('wavePeriod') * 1000}ms linear calc(var(--dot) * ${ios('wavePeriod') * ios('waveLag') * 1000}ms)`);
  expect(moving).toContain(`scale(${1 + ios('waveAmplitude')})`);
  const pad = readFileSync(new URL('../components/kernel/kernel-code-entry.tsx', import.meta.url), 'utf8');
  expect(pad).toContain(`LAST_DOT_MS = ${/lastDotBeat[^=]*= \.milliseconds\((\d+)\)/.exec(IOS)?.[1]};`);
});

test('sous « Réduire les animations », les points ne bougent pas, et la teinte de l’hôte reste', () => {
  expect(atRest).not.toMatch(/animation:|scale: 1\./);
  expect(atRest).toContain('var(--kernel-tint, var(--color-ios-brand))');
});

test('une touche ne lance ni anneau ni onde, et un doigt posé ne fait rien défiler (#26929)', () => {
  expect(WEB).not.toContain('.kernel-key::after');
  expect(atRest).toContain('touch-action: none;');
});
