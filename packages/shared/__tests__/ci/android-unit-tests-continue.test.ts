// packages/shared/__tests__/ci/android-unit-tests-continue.test.ts
//
// #23710 — `android.yml` lançait `./gradlew testDebugUnitTest` sans `--continue` :
// Gradle s'arrêtait au premier module dont les tests rougissaient, et un lot qui
// touche `:app`, `:core:model` et `:feature:calls` ne voyait ses témoins rouges
// qu'un module par run (30 à 60 min chacun). Avec `--continue`, Gradle exécute
// toutes les tâches de test indépendantes et sort quand même en échec si l'une
// d'elles a échoué : le verdict du job reste rouge, et « Summarise failing
// tests » (qui balaie déjà tous les `build/test-results`) les nomme toutes.
//
// La compilation, elle, s'arrête au premier défaut : `assembleDebug` et
// `:app:bundleRelease` ne prennent pas `--continue`.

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

const jobBlock = (yaml: string, job: string): string => {
  const lines = withoutComments(yaml).split('\n');
  const start = lines.findIndex((line) => line === `  ${job}:`);
  if (start < 0) return '';
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  return lines.slice(start, end < 0 ? lines.length : end).join('\n');
};

const stepBlock = (job: string, name: string): string => {
  const steps = job.split(/\n(?= {6}- )/);
  return steps.find((step) => step.includes(`name: ${name}`)) ?? '';
};

const gradlewInvocations = (step: string, task: string): string[] =>
  step.split('\n').filter((line) => /\.\/gradlew\b/.test(line) && line.includes(task));

const ANDROID = jobBlock(WORKFLOW, 'android');
const RELEASE = jobBlock(WORKFLOW, 'release-r8');
const UNIT_TESTS = stepBlock(ANDROID, 'Unit tests');
const KIT = stepBlock(ANDROID, 'Kit du catalogue');
const ASSEMBLE = stepBlock(ANDROID, 'Assemble debug');
const SUMMARY = stepBlock(ANDROID, 'Summarise failing tests');
const BUNDLE = stepBlock(RELEASE, 'Construire la release minifiée');

describe('android.yml rapporte les témoins rouges de tous les modules en un seul run', () => {
  it('la passe générale des tests unitaires continue après un module rouge', () => {
    const invocations = gradlewInvocations(UNIT_TESTS, 'testDebugUnitTest');
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatch(/\s--continue\b/);
  });

  it('le kit du catalogue, qui couvre deux modules, continue aussi', () => {
    const invocations = gradlewInvocations(KIT, ':feature:kit:testDebugUnitTest');
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatch(/\s--continue\b/);
  });

  it('la compilation s’arrête au premier défaut : ni assembleDebug ni bundleRelease ne continuent', () => {
    const assemble = gradlewInvocations(ASSEMBLE, 'assembleDebug');
    const bundle = gradlewInvocations(BUNDLE, ':app:bundleRelease');
    expect(assemble).toHaveLength(1);
    expect(bundle).toHaveLength(1);
    expect([...assemble, ...bundle].join('\n')).not.toContain('--continue');
  });

  it('le résumé des tests rouges tourne toujours sur échec', () => {
    expect(SUMMARY).toMatch(/\n {8}if: failure\(\)\n/);
  });
});
