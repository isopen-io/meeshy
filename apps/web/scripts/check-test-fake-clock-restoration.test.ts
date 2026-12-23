import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fakeClockViolations, main, preloadRegistered } from './check-test-fake-clock-restoration.mjs';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const ts: typeof import('typescript') = createRequire(join(webRoot, 'package.json'))('typescript');
const script = join(webRoot, 'scripts/check-test-fake-clock-restoration.mjs');

const formsOf = (source: string) => fakeClockViolations(ts, source).map(({ form, where }) => `${form}:${where}`);

const restoredByFileHook = `
import { afterEach, jest, test } from 'bun:test';
afterEach(() => { jest.useRealTimers(); });
test('a', () => { jest.useFakeTimers(); jest.advanceTimersByTime(10); });
`;

const restoredByDescribeHook = `
describe('d', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  test('a', () => {});
});
`;

const restoredByFinally = `
test('a', () => {
  jest.useFakeTimers();
  try { jest.advanceTimersByTime(10); } finally { jest.useRealTimers(); }
});
`;

const restoredInHelperByFileHook = `
afterEach(() => { root?.unmount(); jest.useRealTimers(); });
const mount = () => { jest.useFakeTimers(); };
test('a', () => mount());
`;

const restoredOnlyOnTheHappyPath = `
test('a', () => {
  jest.useFakeTimers();
  expect(1).toBe(1);
  jest.useRealTimers();
});
`;

const hookInASiblingDescribe = `
describe('rendue', () => { afterEach(() => jest.useRealTimers()); });
describe('posée', () => { test('a', () => { jest.useFakeTimers(); }); });
`;

const postedOutsideAWitness = `
jest.useFakeTimers();
beforeAll(() => { jest.useFakeTimers(); });
afterEach(() => jest.useRealTimers());
`;

const writtenInAString = "const fixture = 'jest.useFakeTimers();';";

describe('une horloge simulée se rend là où elle se pose (#25833)', () => {
  test('rendue par un crochet de sortie du fichier, du describe, d’un helper, ou par un finally', () => {
    expect(formsOf(restoredByFileHook)).toEqual([]);
    expect(formsOf(restoredByDescribeHook)).toEqual([]);
    expect(formsOf(restoredByFinally)).toEqual([]);
    expect(formsOf(restoredInHelperByFileHook)).toEqual([]);
  });

  test('un useRealTimers en dernière ligne du témoin ne la rend pas si une assertion lève', () => {
    expect(formsOf(restoredOnlyOnTheHappyPath)).toEqual(['non-rendu:test']);
  });

  test('un crochet posé dans un describe voisin ne couvre pas', () => {
    expect(formsOf(hookInASiblingDescribe)).toEqual(['non-rendu:test']);
  });

  test('posée au niveau du module ou dans un beforeAll, elle est refusée même rendue', () => {
    expect(formsOf(postedOutsideAWitness)).toEqual(['hors-témoin:module', 'hors-témoin:beforeAll']);
  });

  test('écrite dans une chaîne, ce n’est pas un appel', () => {
    expect(formsOf(writtenInAString)).toEqual([]);
  });

  test('le filet compte seulement s’il est dans la liste de préchargement', () => {
    expect(preloadRegistered('[test]\npreload = ["./a.ts", "./src/test-support/fake-clock-isolation.ts"]')).toBe(true);
    expect(preloadRegistered('# "./src/test-support/fake-clock-isolation.ts"\n[test]\npreload = ["./a.ts"]')).toBe(false);
  });
});

describe('le script rend son verdict sur un arbre', () => {
  const runOn = (files: Readonly<Record<string, string>>) => {
    const root = mkdtempSync(join(tmpdir(), 'fake-clock-guard-'));
    try {
      Object.entries(files).forEach(([rel, body]) => {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), body);
      });
      return main(ts, root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const preload = '[test]\npreload = ["./src/test-support/fake-clock-isolation.ts"]\n';

  test('vert quand chaque horloge est rendue et le filet préchargé', () => {
    expect(runOn({ 'bunfig.toml': preload, 'src/a.test.ts': restoredByFinally })).toBe(0);
  });

  test('rouge sur une horloge non rendue', () => {
    expect(runOn({ 'bunfig.toml': preload, 'src/a.test.ts': restoredOnlyOnTheHappyPath })).toBe(1);
  });

  test('rouge quand le filet n’est plus préchargé', () => {
    expect(runOn({ 'bunfig.toml': '[test]\npreload = []\n', 'src/a.test.ts': restoredByFinally })).toBe(1);
  });

  test('le dépôt est vert', () => {
    expect(spawnSync('node', [script], { cwd: webRoot, encoding: 'utf8' }).status).toBe(0);
  });
});
