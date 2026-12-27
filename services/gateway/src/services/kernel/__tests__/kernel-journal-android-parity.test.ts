/**
 * #26548 — ce que la passerelle écrit dans le journal du Kernel, Android sait le nommer. L'app garde sa propre liste :
 * un type ajouté ici sans son nom là-bas se lirait « Autre événement ».
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';
import { writtenKernelEvents } from './kernel-written-events';

const REPO_ROOT = join(__dirname, '../../../../../..');
const LIST = 'apps/android/core/kernel/src/main/kotlin/me/meeshy/core/kernel/screen/KernelJournalLaws.kt';
const LIST_TEST = 'apps/android/core/kernel/src/test/kotlin/me/meeshy/core/kernel/screen/KernelJournalLawsTest.kt';

const kindsIn = (path: string): string[] => [...readFileSync(join(REPO_ROOT, path), 'utf8').matchAll(/"(KERNEL_[A-Z_]+)"/g)].map((match) => match[1]);

describe('le journal du Kernel sur Android', () => {
  const written = writtenKernelEvents();

  it('nomme chaque type que la passerelle écrit', () => {
    expect(written).toContain('KERNEL_UNLOCKED');
    expect(written.filter((type) => !kindsIn(LIST).includes(type))).toEqual([]);
  });

  it('garde dans son propre test la même liste', () => {
    const tested = kindsIn(LIST_TEST);
    expect(written.filter((type) => !tested.includes(type))).toEqual([]);
  });
});
