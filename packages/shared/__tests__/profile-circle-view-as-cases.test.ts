import { describe, expect, it } from 'vitest';
import casesFile from '../fixtures/profile-circle-view-as-cases.json';
import { PROFILE_CAPABILITIES, resolveProfileCircleViewAs } from '../utils/profile-circle-view';
import { RELATION_LEVELS } from '../types/relation';
import type { RelationAgeClass } from '../utils/relation-access';

type ViewAsCase = {
  readonly id: string;
  readonly owner: { readonly targetMinor: RelationAgeClass; readonly targetRole: string };
  readonly open: Readonly<Record<string, readonly string[]>>;
};

const cases = casesFile.cases as readonly ViewAsCase[];

describe('« Voir comme » — cas communs rejoués par les miroirs (#19252)', () => {
  it('chaque cas couvre tous les cercles et ne nomme que des capacités du contrat', () => {
    cases.forEach((c) => {
      expect(Object.keys(c.open).sort()).toEqual([...RELATION_LEVELS].sort());
      Object.values(c.open).flat().forEach((key) => expect(PROFILE_CAPABILITIES).toContain(key));
    });
  });

  it.each(cases.map((c) => [c.id, c] as const))('%s : les capacités ouvertes sont celles de resolveProfileCircleViewAs', (_id, c) => {
    RELATION_LEVELS.forEach((level) => {
      const view = resolveProfileCircleViewAs({ level, targetId: 'owner', ...c.owner });
      const open = PROFILE_CAPABILITIES.filter((key) => view.capabilities[key]?.state === 'open');
      expect({ level, open }).toEqual({ level, open: c.open[level] });
      expect(Object.keys(view.capabilities).sort()).toEqual([...PROFILE_CAPABILITIES].sort());
    });
  });
});
