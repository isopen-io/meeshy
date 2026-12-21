import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AVATAR_ADORNMENTS_KOTLIN_PATH, AVATAR_ADORNMENTS_SWIFT_PATH } from '../scripts/generate-avatar-adornments-mirrors';
import { ENTITY_BANNER_KOTLIN_PATH, ENTITY_BANNER_SWIFT_PATH } from '../scripts/generate-entity-banner-mirrors';
import { LAW_MIRROR_REPO_ROOT } from '../scripts/law-mirror-kit';

type Platform = {
  readonly name: string;
  readonly extensions: readonly string[];
  readonly roots: readonly string[];
  readonly isTest: (path: string) => boolean;
};

type Law = {
  readonly name: string;
  /** L'appel de la loi, par plateforme : le web appelle la fonction, iOS et Android son miroir généré. */
  readonly calls: Readonly<Record<string, string>>;
  /** Le miroir généré lui-même, qui ne compte pas comme appelant. */
  readonly mirrors: Readonly<Record<string, string>>;
};

const PLATFORMS: readonly Platform[] = [
  {
    name: 'web',
    extensions: ['.ts', '.tsx'],
    roots: ['apps/web/src'],
    isTest: (path) => /\.test\.tsx?$/.test(path),
  },
  {
    name: 'iOS',
    extensions: ['.swift'],
    roots: ['apps/ios/Meeshy', 'packages/MeeshySDK/Sources'],
    isTest: (path) => /Tests\//.test(path),
  },
  {
    name: 'Android',
    extensions: ['.kt'],
    roots: ['apps/android'],
    isTest: (path) => /\/src\/(?:test|androidTest)\//.test(path),
  },
];

const LAWS: readonly Law[] = [
  {
    name: 'ornements d’avatar',
    calls: { web: 'resolveAvatarAdornments(', iOS: 'AvatarAdornments.resolve(', Android: 'AvatarAdornments.resolve(' },
    mirrors: { iOS: AVATAR_ADORNMENTS_SWIFT_PATH, Android: AVATAR_ADORNMENTS_KOTLIN_PATH },
  },
  {
    name: 'bannière d’entité',
    calls: { web: 'resolveEntityBanner(', iOS: 'EntityBanner.resolve(', Android: 'EntityBanner.resolve(' },
    mirrors: { iOS: ENTITY_BANNER_SWIFT_PATH, Android: ENTITY_BANNER_KOTLIN_PATH },
  },
];

const SKIPPED_DIRECTORIES = new Set(['build', '.gradle', 'node_modules', 'DerivedData', '.build', 'SourcePackages']);

const sourcesUnder = (root: string, extensions: readonly string[]): readonly string[] =>
  readdirSync(join(LAW_MIRROR_REPO_ROOT, root), { withFileTypes: true }).flatMap((entry) => {
    const path = `${root}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourcesUnder(path, extensions);
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [path] : [];
  });

const sourcesByPlatform = new Map(
  PLATFORMS.map((platform) => [
    platform.name,
    platform.roots
      .flatMap((root) => sourcesUnder(root, platform.extensions))
      .filter((path) => !platform.isTest(path))
      .map((path) => ({ path, source: readFileSync(join(LAW_MIRROR_REPO_ROOT, path), 'utf8') })),
  ]),
);

const callersOf = (law: Law, platform: Platform): readonly string[] => {
  const call = law.calls[platform.name];
  if (call === undefined) return [];
  return (sourcesByPlatform.get(platform.name) ?? [])
    .filter(({ path, source }) => path !== law.mirrors[platform.name] && source.includes(call))
    .map(({ path }) => path);
};

describe('une loi d’apparence est APPELÉE par chaque client (#22621, #22622, #22623, #22624)', () => {
  LAWS.forEach((law) => {
    PLATFORMS.forEach((platform) => {
      it(`${platform.name} — ${law.name} : un source de production appelle \`${law.calls[platform.name]}…)\``, () => {
        expect(callersOf(law, platform), `${law.calls[platform.name]} n’a aucun appelant hors de son miroir et des tests`).not.toEqual([]);
      });
    });
  });

  it('le relevé PEUT tomber : une loi que personne n’appelle est vue comme telle', () => {
    const call = 'AppearanceLawNobodyCalls.resolve(';
    const orphan: Law = { name: 'loi sans appelant', calls: { web: call, iOS: call, Android: call }, mirrors: {} };
    PLATFORMS.forEach((platform) => {
      expect(callersOf(orphan, platform), platform.name).toEqual([]);
    });
  });

  it('le relevé lit bien des sources de production, pas un arbre vide', () => {
    PLATFORMS.forEach((platform) => {
      expect(sourcesByPlatform.get(platform.name)?.length ?? 0, platform.name).toBeGreaterThan(500);
    });
  });
});
