import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { journalLineOf, KERNEL_JOURNAL_KINDS } from './kernel-journal';

const GATEWAY = fileURLToPath(new URL('../../../../../services/gateway/src/services/kernel', import.meta.url));

const literals = (source: string, pattern: RegExp): string[] => [...source.matchAll(pattern)].map((match) => match[1] ?? '');

/** La liste que la passerelle déclare, et les types qu'elle pose directement dans la base. */
const written = [
  ...new Set([
    ...literals(readFileSync(join(GATEWAY, 'kernel-journal.ts'), 'utf8'), /^ {2}'(KERNEL_[A-Z_]+)',$/gm),
    ...readdirSync(GATEWAY)
      .filter((name) => name.endsWith('.ts'))
      .flatMap((name) => literals(readFileSync(join(GATEWAY, name), 'utf8'), /eventType: '(KERNEL_[A-Z_]+)'/g)),
  ]),
];

const lineOf = (kind: string, succeeded = true) => journalLineOf({ kind, succeeded });

describe('le journal du Kernel nomme ce que la passerelle écrit (#26548)', () => {
  test('la même liste, dans les deux sens', () => {
    expect(written).toContain('KERNEL_UNLOCKED');
    expect(written).toContain('KERNEL_INTERRUPTED_NOTICE');
    expect(written).toContain('KERNEL_DEPOSIT_SETTING_CHANGED');
    expect([...KERNEL_JOURNAL_KINDS].sort()).toEqual([...written].sort());
  });

  test('aucun ne se lit « Autre événement », et deux types ne partagent jamais un nom', () => {
    const names = written.map((kind) => lineOf(kind).name);
    expect(names).not.toContain('kernel.journal.other');
    expect(new Set(names).size).toBe(names.length);
  });

  test('un avis envoyé, une pause, un effacement n’ont ni réussi ni échoué', () => {
    expect(lineOf('KERNEL_INTERRUPTED_NOTICE')).toEqual({ name: 'kernel.journal.interruptedNotice', mark: 'notice' });
    expect(lineOf('KERNEL_LOCKED', false)).toEqual({ name: 'kernel.journal.paused', mark: 'paused' });
    expect(lineOf('KERNEL_DESTROYED').mark).toBe('erased');
    expect(lineOf('KERNEL_DESTROYED_BY_OWNER').mark).toBe('erased');
  });

  test('le réglage d’ajout, une ouverture et un code disent leur issue', () => {
    expect(lineOf('KERNEL_DEPOSIT_SETTING_CHANGED')).toEqual({ name: 'kernel.journal.depositSettingChanged', mark: 'succeeded' });
    expect(lineOf('KERNEL_UNLOCK_FAILED', false).mark).toBe('failed');
    expect(lineOf('KERNEL_UNLOCK_INTERRUPTED', false)).toEqual({ name: 'kernel.journal.openInterrupted', mark: 'failed' });
  });

  test('un type que cette version ne connaît pas se dit d’un mot neutre, sans issue devinée', () => {
    for (const kind of ['KERNEL_PLUS_TARD', 'constructor']) expect(lineOf(kind)).toEqual({ name: 'kernel.journal.other', mark: 'other' });
  });

  test('un type que la passerelle a tu n’est pas un type inconnu : la ligne garde son issue', () => {
    expect([lineOf(''), lineOf('', false)]).toEqual([{ name: 'kernel.attempt.succeeded', mark: 'succeeded' }, { name: 'kernel.attempt.failed', mark: 'failed' }]);
  });
});
