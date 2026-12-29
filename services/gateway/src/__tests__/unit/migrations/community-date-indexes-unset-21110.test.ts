/**
 * #21110 — suppression de `isActive` en deux temps : d'abord les index sur les
 * dates (doublage de #14227), puis `$unset` des documents et retrait des
 * colonnes / index `isActive` du schéma. Jamais `prisma db push`.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const PRISMA_DIR = resolve(__dirname, '../../../../../../packages/shared/prisma');
const SCHEMA = resolve(PRISMA_DIR, 'schema.prisma');
const MIGRATIONS = resolve(PRISMA_DIR, 'migrations');

const modelBlock = (model: string): string => {
  const schema = readFileSync(SCHEMA, 'utf8');
  const start = schema.indexOf(`model ${model} {`);
  const next = schema.indexOf('\nmodel ', start + 1);
  return schema.slice(start, next < 0 ? undefined : next);
};

const unsetMigration = (): { readonly name: string; readonly text: string } | null => {
  for (const name of readdirSync(MIGRATIONS)) {
    if (!name.endsWith('.mongodb.js')) continue;
    const text = readFileSync(resolve(MIGRATIONS, name), 'utf8');
    if (text.includes('$unset') && text.includes('isActive') && text.includes('CommunityMember')) {
      return { name, text };
    }
  }
  return null;
};

describe('le schéma après suppression de isActive (#21110)', () => {
  it('CommunityMember déclare les index sur leftAt et plus de isActive', () => {
    const block = modelBlock('CommunityMember');
    expect(block).toContain('@@index([communityId, leftAt, joinedAt])');
    expect(block).toContain('@@index([userId, leftAt])');
    expect(block).not.toMatch(/^\s*isActive\s/m);
    expect(block).not.toContain('@@index([communityId, isActive, joinedAt])');
    expect(block).not.toContain('@@index([userId, isActive])');
    expect(block).toContain('leftAt      DateTime?');
  });

  it('Community ne déclare plus isActive, garde deletedAt', () => {
    const block = modelBlock('Community');
    expect(block).not.toMatch(/^\s*isActive\s/m);
    expect(block).toContain('deletedAt   DateTime?');
  });
});

describe('la migration $unset + index doublés (#21110)', () => {
  it('existe, à blanc par défaut, et pose les index dates avant de retirer ceux sur isActive', () => {
    const migration = unsetMigration();
    expect(migration).not.toBeNull();
    const text = migration?.text ?? '';
    expect(text).toContain("process.env.APPLY");
    expect(text).toContain('Community');
    expect(text).toContain('leftAt');
    expect(text).toContain('deletedAt');
    expect(text.indexOf('leftAt')).toBeLessThan(text.indexOf('dropIndex'));
    expect(text).toContain('$unset');
  });

  it('désactive les deux colonnes dans les deux collections', () => {
    const migration = unsetMigration();
    expect(migration).not.toBeNull();
    const text = migration?.text ?? '';
    expect(text).toContain('CommunityMember');
    expect(text).toContain('Community');
    expect(text).toContain('isActive');
  });
});
