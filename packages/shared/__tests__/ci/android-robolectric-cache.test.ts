// packages/shared/__tests__/ci/android-robolectric-cache.test.ts
//
// #23866 — des runs `android.yml` rougissaient à la première tentative (≈ 619
// échecs sur 1 486 tests), tous sur « Failed to fetch maven artifact
// org.robolectric:android-all-instrumented:… » : Robolectric télécharge À
// L'EXÉCUTION une image du framework par niveau d'API, et une coupure réseau
// pendant ce téléchargement fait tomber chaque classe de test de ce niveau.
// Relancer passait.
//
// Robolectric 4.13 (`MavenDependencyResolver.getLocalRepositoryDir`) écrit ces
// jars dans `maven.repo.local`, sinon le dépôt de `~/.m2/settings.xml`, sinon
// `~/.m2/repository` — que `gradle/actions/setup-gradle` ne garde pas (il ne
// garde que `~/.gradle`). Le dépôt de Robolectric doit donc être mis en cache
// par le workflow lui-même, dans chaque job qui lance des tests Robolectric.
//
// Le cache se SAUVE aussi quand les tests rougissent : c'est précisément le run
// qui a téléchargé (et parfois échoué ailleurs) qui doit léguer ses images. Cela
// n'est sûr que parce que l'écriture est atomique côté Robolectric
// (`MavenArtifactFetcher.fetchArtifact`) : téléchargement dans un répertoire
// temporaire, contrôle SHA-512, PUIS déplacement dans le dépôt local, le jar en
// dernier ; sur échec, les fichiers de l'artefact sont retirés des deux
// répertoires. Un jar présent dans le dépôt est donc un jar vérifié. D'où
// `actions/cache/restore` + `actions/cache/save` séparés : le `post` de
// `actions/cache` ne sauve que sur succès du job.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WORKFLOW = readFileSync(
  fileURLToPath(new URL('../../../../.github/workflows/android.yml', import.meta.url)),
  'utf8',
);

const withoutComments = (yaml: string): string =>
  yaml
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

const jobNames = (yaml: string): string[] => {
  const lines = withoutComments(yaml).split('\n');
  const start = lines.findIndex((line) => line === 'jobs:');
  return lines
    .slice(start + 1)
    .map((line) => line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/)?.[1])
    .filter((name): name is string => name !== undefined);
};

const jobBlock = (yaml: string, job: string): string => {
  const lines = withoutComments(yaml).split('\n');
  const start = lines.findIndex((line) => line === `  ${job}:`);
  if (start < 0) return '';
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  return lines.slice(start, end < 0 ? lines.length : end).join('\n');
};

const stepsOf = (job: string): string[] => job.split(/\n(?= {6}- )/).slice(1);

const ROBOLECTRIC_REPO = /\.m2\/repository\/org\/robolectric\b/;
const RUNS_ROBOLECTRIC_TESTS = /\.\/gradlew\b[^\n]*testDebugUnitTest/;

const field = (step: string, name: string): string =>
  step.match(new RegExp(`\\n {8}${name}: (.+)`))?.[1]?.trim() ?? '';

const withField = (step: string, name: string): string =>
  step.match(new RegExp(`\\n {10}${name}: (.+)`))?.[1]?.trim() ?? '';

const restoreKeys = (step: string): string =>
  step.match(/\n {10}restore-keys: \|\n((?: {12}.+\n?)+)/)?.[1]?.trim() ?? '';

const versionStepId = (job: string): string => {
  const step = stepsOf(job).find(
    (candidate) => /libs\.versions\.toml/.test(candidate) && /robolectric/.test(candidate) && field(candidate, 'id'),
  );
  return step ? field(step, 'id') : '';
};

const TEST_JOBS = jobNames(WORKFLOW).filter((name) =>
  RUNS_ROBOLECTRIC_TESTS.test(jobBlock(WORKFLOW, name)),
);

describe('android.yml garde les images Robolectric entre deux runs (#23866)', () => {
  it('les jobs qui lancent des tests Robolectric sont ceux que ce témoin connaît', () => {
    expect(TEST_JOBS).toEqual(['android', 'kit-snapshots-record']);
  });

  describe.each(TEST_JOBS)('job %s', (name) => {
    const job = jobBlock(WORKFLOW, name);
    const steps = stepsOf(job);
    const firstTest = steps.findIndex((step) => RUNS_ROBOLECTRIC_TESTS.test(step));
    const lastTest = steps.map((step) => RUNS_ROBOLECTRIC_TESTS.test(step)).lastIndexOf(true);
    const restoreIndex = steps.findIndex(
      (step) => /uses: actions\/cache\/restore@v6\b/.test(step) && ROBOLECTRIC_REPO.test(step),
    );
    const saveIndex = steps.findIndex(
      (step) => /uses: actions\/cache\/save@v6\b/.test(step) && ROBOLECTRIC_REPO.test(step),
    );
    const restore = steps[restoreIndex] ?? '';
    const save = steps[saveIndex] ?? '';
    const versionId = versionStepId(job);
    const versionRef = `\${{ steps.${versionId}.outputs.version }}`;

    it('lit la version de Robolectric dans le catalogue de versions, avant la restauration', () => {
      expect(versionId).not.toBe('');
      const versionIndex = steps.findIndex((step) => field(step, 'id') === versionId);
      expect(versionIndex).toBeGreaterThanOrEqual(0);
      expect(versionIndex).toBeLessThan(restoreIndex);
    });

    it('restaure le dépôt Robolectric AVANT le premier test', () => {
      expect(restoreIndex).toBeGreaterThanOrEqual(0);
      expect(firstTest).toBeGreaterThan(restoreIndex);
      expect(field(restore, 'id')).not.toBe('');
    });

    it('la clé de restauration et ses restore-keys portent la version de Robolectric', () => {
      expect(withField(restore, 'key')).toContain(versionRef);
      const keys = restoreKeys(restore);
      expect(keys).not.toBe('');
      expect(keys).toContain(versionRef);
    });

    it('sauve le dépôt Robolectric APRÈS le dernier test, même si les tests ont rougi', () => {
      expect(saveIndex).toBeGreaterThan(lastTest);
      const condition = field(save, 'if');
      expect(condition).toMatch(/!cancelled\(\)|always\(\)/);
      expect(condition).not.toMatch(/\bsuccess\(\)/);
    });

    it('la clé de sauvegarde porte la version de Robolectric et diffère de celle restaurée', () => {
      expect(withField(save, 'key')).toMatch(/\$\{\{ steps\.[A-Za-z0-9_-]+\.outputs\.key \}\}/);
      const keyStepId = withField(save, 'key').match(/steps\.([A-Za-z0-9_-]+)\.outputs\.key/)?.[1] ?? '';
      const keyStep = steps.find((step) => field(step, 'id') === keyStepId) ?? '';
      expect(keyStep).toContain(versionRef);
      expect(field(save, 'if')).toContain(`steps.${field(restore, 'id')}.outputs.cache-matched-key`);
    });

    it('n’emploie pas actions/cache combiné, dont le post ne sauve que sur succès', () => {
      const combined = steps.filter(
        (step) => /uses: actions\/cache@/.test(step) && ROBOLECTRIC_REPO.test(step),
      );
      expect(combined).toEqual([]);
    });
  });
});

describe('l’empreinte des images Robolectric lit le répertoire que le cache sauve (#23866)', () => {
  const cachePaths = [
    ...WORKFLOW.matchAll(/uses: actions\/cache\/(?:restore|save)@v6\n {8}with:\n {10}path: (\S*robolectric\S*)/g),
  ].map((m) => m[1]);
  const fingerprintDirs = [...WORKFLOW.matchAll(/dir="([^"]*robolectric[^"]*)"/g)].map((m) =>
    m[1].replace(/^\$HOME/, '~'),
  );

  it('chaque job empreinte le chemin qu’il restaure et sauve', () => {
    expect(cachePaths.length).toBe(4);
    expect(fingerprintDirs.length).toBe(2);
    expect(new Set([...cachePaths, ...fingerprintDirs])).toEqual(new Set(['~/.m2/repository/org/robolectric']));
  });
});
