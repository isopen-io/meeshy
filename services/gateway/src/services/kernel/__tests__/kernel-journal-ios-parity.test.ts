/**
 * #26548 — ce que la passerelle écrit dans le journal du Kernel, l'iPhone sait le nommer. L'app garde sa propre liste :
 * un type ajouté ici sans son nom là-bas se lirait « Autre événement ».
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { KERNEL_EVENT_TYPES } from '../kernel-journal';

const KERNEL_SERVICES = join(__dirname, '..');
const REPO_ROOT = join(__dirname, '../../../../../..');

const literals = (source: string, pattern: RegExp): string[] => [...source.matchAll(pattern)].map((match) => match[1]);

/** La liste déclarée, et les types posés directement dans la base. */
const written = [
  ...new Set([
    ...KERNEL_EVENT_TYPES,
    ...readdirSync(KERNEL_SERVICES)
      .filter((name) => name.endsWith('.ts'))
      .flatMap((name) => literals(readFileSync(join(KERNEL_SERVICES, name), 'utf8'), /eventType: '(KERNEL_[A-Z_]+)'/g)),
  ]),
];

const kindsIn = (path: string): string[] => literals(readFileSync(join(REPO_ROOT, path), 'utf8'), /"(KERNEL_[A-Z_]+)"/g);

describe('le journal du Kernel sur iPhone', () => {
  it('nomme chaque type que la passerelle écrit', () => {
    expect(written).toContain('KERNEL_UNLOCKED');
    expect(written.filter((type) => !kindsIn('apps/ios/Meeshy/Features/Kernel/KernelJournal.swift').includes(type))).toEqual([]);
  });

  it('garde dans son propre test la même liste', () => {
    const tested = kindsIn('apps/ios/MeeshyTests/Unit/Kernel/KernelJournalTests.swift');
    expect(written.filter((type) => !tested.includes(type))).toEqual([]);
  });
});
