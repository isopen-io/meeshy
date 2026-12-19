/**
 * « JE NE ME SENS PAS BIEN » (#18749) — ce que le module ne fait JAMAIS, gardé à la source : aucun
 * journal, aucune ligne `Notification`, aucun message de conversation. Une donnée de santé par nature
 * ne laisse aucune trace au-delà de l'état scellé de 12 h.
 *
 * @jest-environment node
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from '@jest/globals';

const MODULE = join(__dirname, '../../../../services/unwell');
const files = readdirSync(MODULE).filter((name) => name.endsWith('.ts'));
const read = (name: string): string => readFileSync(join(MODULE, name), 'utf8');

describe('le module du malaise déclaré, à la source', () => {
  it('le balayage voit bien les six fichiers du module', () => {
    expect([...files].sort()).toEqual(['unwellAccess.ts', 'unwellDeps.ts', 'unwellPush.ts', 'unwellRelay.ts', 'unwellSettings.ts', 'unwellStore.ts']);
  });

  it('aucun journal : ni logger importé, ni console', () => {
    expect(files.filter((name) => /logger|console\./.test(read(name)))).toEqual([]);
  });

  it('aucune ligne Notification, aucun message de conversation', () => {
    expect(files.filter((name) => /\bnotification\.(create|upsert)|\bNotificationService\b|\bmessage\.create|MessagingService/.test(read(name)))).toEqual([]);
  });
});
