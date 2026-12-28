import { readFileSync } from 'node:fs';

import { expect, test } from 'bun:test';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const WEB = read('./kernel-vault.css');
const PAD = read('./kernel.css');
const DOOR = read('../components/kernel/kernel-vault-door.tsx');
const IOS_DOOR = read('../../../ios/Meeshy/Features/Kernel/KernelVaultDoor.swift');
const IOS_ART = read('../../../ios/Meeshy/Features/Kernel/KernelIntroStage.swift');
const ios = (source: string, pattern: RegExp): number => Number(pattern.exec(source)?.[1]);
const [atRest = '', moving = '', still = ''] = WEB.split(/@media \(prefers-reduced-motion: (?:no-preference|reduce)\)/);

test('la porte web a les mesures de la porte iOS (#26437)', () => {
  expect(DOOR).toContain(`AJAR = ${ios(IOS_DOOR, /ajarOpenness = ([\d.]+)/)};`);
  expect(moving).toContain(`rotateY(calc(var(--openness) * ${ios(IOS_ART, /degrees\((-\d+) \* swing\)/)}deg))`);
  expect(moving).toContain(`transform ${ios(IOS_DOOR, /easeOut\(duration: ([\d.]+)\)/) * 1000}ms ease-out`);
  expect(atRest).toContain(`calc(var(--side) * ${ios(IOS_ART, /corner: CGFloat = ([\d.]+)/)})`);
  expect(atRest).toContain(`var(--kernel-vault, ${ios(IOS_DOOR, /largest: CGFloat = (\d+)/)}px)`);
  expect(PAD).toContain(`min(${ios(IOS_DOOR, /largest: CGFloat = (\d+)/)}px, var(--spare)`);
  expect(PAD).toContain(`(var(--spare) - ${ios(IOS_DOOR, /smallest: CGFloat = (\d+)/)}px)`);
});

test('une pastille par sorte gardée entière ou par son lien, aux mesures d’iOS (#26081)', () => {
  const [, whole, link] = /folder == \.conversations \? ([\d.]+) : ([\d.]+)/.exec(IOS_ART) ?? [];
  const aside = ios(IOS_ART, /\.communities: return CGSize\(width: side \* ([\d.]+)/);
  const share = (of: number): string => `${Math.round(of * 100)}%`;
  const disc = (shelf: string): string => new RegExp(`disc\\[data-shelf='${shelf}'\\] \\{([^}]*)`).exec(atRest)?.[1] ?? '';
  expect(/\.kernel-vault-disc \{([^}]*)/.exec(atRest)?.[1]).toContain(`width: ${share(Number(link))};\n  height: ${share(Number(link))};`);
  expect(disc('CONVERSATIONS')).toContain(`width: ${share(Number(whole))};\n  height: ${share(Number(whole))};`);
  expect(disc('PUBLICATIONS')).toContain(`right: ${share(2 * aside)};`);
  expect(disc('COMMUNITIES')).toContain(`left: ${share(2 * aside)};`);
  expect(atRest).toContain(`calc(var(--side) * ${ios(IOS_ART, /indigo950, lineWidth: side \* ([\d.]+)/)}) var(--ios-indigo-950)`);
});

test('sous « Réduire les animations », la porte s’efface en fondu et ne pivote jamais', () => {
  expect(atRest + still).not.toMatch(/rotate|translate|scale/);
  expect(still).toMatch(/--reduced-fade: 200ms;[^}]*opacity: 0;[^}]*kernel-vault-fade 200ms/);
});
