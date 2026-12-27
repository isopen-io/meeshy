/**
 * Le journal d'audit se filtre par tous les genres de cible qu'il enregistre (#26481).
 *
 * Le filtre `entity` est une liste fermée : un genre écrit et absent de la liste rend 400, et l'administrateur doit faire
 * défiler tout le journal pour retrouver le geste. Le relevé lit les écrivains eux-mêmes, littéraux et unions de type.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIT_ENTITIES } from '../../../../routes/admin/audit-logs';

const SRC = join(__dirname, '../../../..');
const WRITES_THE_JOURNAL = /adminAuditLog\.create|withAudit\(|_AUDIT = \{|audit: \{/;

const productionFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '__tests__' || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return productionFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const writtenEntities = (): readonly string[] => {
  const found = productionFiles(SRC)
    .map((path) => readFileSync(path, 'utf8'))
    .filter((source) => WRITES_THE_JOURNAL.test(source))
    .flatMap((source) => [...source.matchAll(/\bentity: ((?:'[A-Z][A-Za-z]+'(?: \| )?)+)/g)])
    .flatMap((match) => [...match[1].matchAll(/'([A-Za-z]+)'/g)].map((name) => name[1]));
  return [...new Set(found)].sort();
};

describe('les genres de cible du journal d\'audit', () => {
  it('sont tous offerts au filtre', () => {
    const offered: readonly string[] = AUDIT_ENTITIES;

    expect(writtenEntities().filter((entity) => !offered.includes(entity))).toEqual([]);
  });

  it('sont relevés chez leurs écrivains, unions de type comprises', () => {
    expect(writtenEntities()).toEqual(expect.arrayContaining(['User', 'Conversation', 'Comment', 'Sound', 'Server', 'Participant']));
  });
});
