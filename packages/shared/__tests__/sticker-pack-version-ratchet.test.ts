/**
 * Cliquet : une version de pack de stickers officiel est IMMUABLE (#23144, décision #23141 § 2).
 *
 * Une référence de sticker cite `{ pack, rev, key }` et un client garde le manifeste d'une version pour
 * toujours. `generate:sticker-packs` dérive la version de la valeur COMMITÉE (+1 quand le manifeste
 * change) : son témoin de fraîcheur ne voit ni une version abaissée à la main, ni deux branches qui
 * montent chacune 1 en 2 avec deux manifestes. Ce cliquet confronte le registre à deux références :
 *
 * - `sticker-packs/retained.json` (`<slug>@<rev>` = une version QUITTÉE et son manifeste) : une version
 *   courante plus basse, ou égale pour un autre manifeste, la réutilise ;
 * - le registre de la BASE (la branche cible) : une version plus basse redescend ; égale pour un autre
 *   manifeste, elle sert deux contenus sous un numéro ;
 * - ce que la base SERT (sa version courante de chaque pack et ses versions quittées) : la branche le
 *   sert encore, à l'octet — une version publiée ne disparaît ni d'un `retained.json` qu'on élague, ni
 *   avec un pack qui quitte le catalogue.
 *
 * Même version ⇒ mêmes fichiers : un manifeste NOMME tous les actifs de sa version par leur empreinte,
 * donc deux versions égales qui ont le même manifeste servent les mêmes octets. C'est la loi même de la
 * passerelle (`stickerPackShelf.reusesRetainedRevision`) : ce que la CI laisse passer, la passerelle le
 * sert.
 *
 * Le ROUGE est prouvé sous mutation (chaque version abaissée de 1), par la MÊME fonction que la CLI
 * (`lowerVersionProofHolds`). La confrontation à la vraie base est l'affaire de la CLI, au job `quality`
 * de la CI (`sticker-packs:check-versions --baseline origin/<branche cible>`).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { REGISTRY_FILE, RETAINED_FILE, STICKER_PACK_REGISTRY_PATH, STICKER_PACK_RETAINED_PATH, registryTextAt, retainedTextAt } from '../scripts/generate-sticker-packs';
import {
  describeViolation,
  lowerVersionProofHolds,
  lowerVersions,
  readStickerPackVersions,
  stickerPackVersionViolations,
  type StickerPackVersion,
} from '../scripts/sticker-pack-version-ratchet';

const manifest = (seed: string) => ({ src: `${seed.repeat(16).slice(0, 16)}.json`, bytes: 100, sha256: seed.repeat(64).slice(0, 64) });
const pack = (slug: string, version: number, seed: string): StickerPackVersion => ({ slug, version, contract: manifest(seed) });

describe('contre retained.json — une version quittée ne se réutilise pas', () => {
  const retained = { 'mee@2': manifest('b') };

  it('même version qu’une version retenue, autre manifeste ⇒ réutilisation', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 2, 'a')], retained, baseline: null })).toEqual([{ kind: 'reuses-retained', slug: 'mee', version: 2, retained: 2 }]);
  });

  it('version plus basse qu’une version retenue ⇒ réutilisation, quel que soit le manifeste', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 1, 'b')], retained, baseline: null })).toEqual([{ kind: 'reuses-retained', slug: 'mee', version: 1, retained: 2 }]);
  });

  it('même version pour le MÊME manifeste (restauration à l’identique), ou version plus haute ⇒ rien', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 2, 'b')], retained, baseline: null })).toEqual([]);
    expect(stickerPackVersionViolations({ registry: [pack('mee', 3, 'a')], retained, baseline: null })).toEqual([]);
  });

  it('une version retenue d’un autre pack ne concerne pas celui-ci', () => {
    expect(stickerPackVersionViolations({ registry: [pack('meo', 1, 'a')], retained, baseline: null })).toEqual([]);
  });
});

describe('contre la base (la branche cible) — même version, mêmes fichiers ; jamais plus bas', () => {
  const baseline = [pack('meeshy-duos', 2, 'c')];

  it('version plus basse que la base ⇒ redescente, et la version de la base n’est plus servie', () => {
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-duos', 1, 'c')], retained: {}, baseline })).toEqual([
      { kind: 'below-baseline', slug: 'meeshy-duos', version: 1, baseline: 2 },
      { kind: 'drops-published', slug: 'meeshy-duos', version: 2 },
    ]);
  });

  it('même version, autre manifeste ⇒ deux contenus sous un numéro (deux branches qui ont monté la même version)', () => {
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-duos', 2, 'd')], retained: {}, baseline })).toEqual([
      { kind: 'reuses-baseline', slug: 'meeshy-duos', version: 2 },
      { kind: 'drops-published', slug: 'meeshy-duos', version: 2 },
    ]);
  });

  it('même version et même manifeste, version montée qui retient celle de la base, ou pack né sur la branche ⇒ rien', () => {
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-duos', 2, 'c')], retained: {}, baseline })).toEqual([]);
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-duos', 3, 'd')], retained: { 'meeshy-duos@2': manifest('c') }, baseline })).toEqual([]);
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-duos', 2, 'c'), pack('meeshy-geek', 1, 'e')], retained: {}, baseline })).toEqual([]);
  });

  it('une version sous 1 n’en est pas une, base ou pas', () => {
    expect(stickerPackVersionViolations({ registry: [pack('meeshy-geek', 0, 'e')], retained: {}, baseline: [] })).toEqual([{ kind: 'not-a-version', slug: 'meeshy-geek', version: 0 }]);
  });

  it('chaque violation se dit en clair, avec la commande qui répare la réutilisation de la base', () => {
    expect(describeViolation({ kind: 'reuses-baseline', slug: 'meeshy-duos', version: 2 })).toContain('generate:sticker-packs -- --baseline');
    expect(describeViolation({ kind: 'below-baseline', slug: 'meeshy-duos', version: 1, baseline: 2 })).toContain('meeshy-duos@2');
    expect(describeViolation({ kind: 'reuses-retained', slug: 'mee', version: 1, retained: 2 })).toContain('mee@2');
    expect(describeViolation({ kind: 'not-a-version', slug: 'mee', version: 0 })).toContain('mee@0');
  });
});

describe('ce que la base SERT — sa version courante, ses versions quittées — la branche le sert encore, à l’octet', () => {
  const baseline = [pack('mee', 2, 'b')];
  const baselineRetained = { 'mee@1': manifest('a') };
  const bothServed = { 'mee@1': manifest('a'), 'mee@2': manifest('b') };

  it('une version quittée de la base, effacée de retained.json sur la branche ⇒ elle n’est plus servie', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 2, 'b')], retained: {}, baseline, baselineRetained })).toEqual([{ kind: 'drops-published', slug: 'mee', version: 1 }]);
  });

  it('une version quittée de la base, retenue sous un autre manifeste ⇒ elle n’est plus servie à l’octet', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 2, 'b')], retained: { 'mee@1': manifest('z') }, baseline, baselineRetained })).toEqual([{ kind: 'drops-published', slug: 'mee', version: 1 }]);
  });

  it('un pack de la base qui quitte le registre sans que sa version courante soit retenue ⇒ elle n’est plus servie', () => {
    expect(stickerPackVersionViolations({ registry: [], retained: baselineRetained, baseline, baselineRetained })).toEqual([{ kind: 'drops-published', slug: 'mee', version: 2 }]);
  });

  it('une version montée qui retient celle de la base, ou un pack retiré dont les versions sont retenues ⇒ rien', () => {
    expect(stickerPackVersionViolations({ registry: [pack('mee', 3, 'c')], retained: bothServed, baseline, baselineRetained })).toEqual([]);
    expect(stickerPackVersionViolations({ registry: [], retained: bothServed, baseline, baselineRetained })).toEqual([]);
  });

  it('la violation se dit en clair, avec la version que la branche ne sert plus', () => {
    expect(describeViolation({ kind: 'drops-published', slug: 'mee', version: 1 })).toContain('mee@1');
  });
});

describe('la preuve de rouge : chaque version abaissée de 1 tombe, nommée', () => {
  const registry = [pack('mee', 1, 'a'), pack('meo', 3, 'b')];
  const proofFor = (candidate: readonly StickerPackVersion[], retained: Record<string, ReturnType<typeof manifest>>, baseline: readonly StickerPackVersion[] | null) =>
    lowerVersionProofHolds({ registry: candidate, baseline, violations: stickerPackVersionViolations({ registry: lowerVersions(candidate), retained, baseline }) });

  it('contre une base qui les connaît : chaque pack redescend sous elle', () => {
    expect(proofFor(registry, {}, registry)).toBe(true);
  });

  it('contre une base qui ne connaît encore aucun pack (le premier lot qui les publie) : la version 1 abaissée n’en est plus une', () => {
    expect(proofFor([pack('mee', 1, 'a'), pack('meo', 1, 'b')], {}, [])).toBe(true);
  });

  it('un pack né sur la branche et déjà monté : sa version abaissée est une version qu’elle a quittée', () => {
    expect(proofFor([pack('mee', 2, 'a')], { 'mee@1': manifest('z') }, [])).toBe(true);
  });

  it('un pack monté sur la branche d’un cran au-dessus de la base : la version abaissée est celle de la base, pour un autre manifeste', () => {
    expect(proofFor([pack('mee', 2, 'a')], { 'mee@1': manifest('z') }, [pack('mee', 1, 'z')])).toBe(true);
  });

  it('sans base, ou sans aucun pack, rien n’est prouvé ; un pack qui ne tombe pas défait la preuve', () => {
    expect(proofFor(registry, {}, null)).toBe(false);
    expect(proofFor([], {}, [])).toBe(false);
    expect(lowerVersionProofHolds({ registry, baseline: registry, violations: [] })).toBe(false);
    expect(proofFor([pack('mee', 2, 'a')], {}, [])).toBe(false);
  });

  it('le registre du dépôt tient le cliquet, et la preuve tient contre lui-même', () => {
    const { registry: versioned, retained } = readStickerPackVersions({ registry: readFileSync(REGISTRY_FILE, 'utf8'), retained: readFileSync(RETAINED_FILE, 'utf8') });
    expect(versioned.length).toBe(71);
    expect(stickerPackVersionViolations({ registry: versioned, retained, baseline: versioned, baselineRetained: retained })).toEqual([]);
    expect(lowerVersionProofHolds({ registry: versioned, baseline: versioned, violations: stickerPackVersionViolations({ registry: lowerVersions(versioned), retained, baseline: versioned }) })).toBe(true);
  });

  it('un registre ou un retained.json illisible est une erreur, jamais un registre vide', () => {
    expect(() => readStickerPackVersions({ registry: '{', retained: '{}' })).toThrow();
    expect(() => readStickerPackVersions({ registry: '[{"slug":"mee"}]', retained: '{}' })).toThrow();
    expect(() => readStickerPackVersions({ registry: '[]', retained: '{"mee":{}}' })).toThrow();
  });
});

describe('la base se lit telle que git la porte', () => {
  const git = (tree: Readonly<Record<string, string>>, known = true) => (args: readonly string[]): string => {
    if (args[0] === 'rev-parse') {
      if (!known) throw new Error('fatal: Needed a single revision');
      return 'abc\n';
    }
    if (args[0] === 'ls-tree') return Object.keys(tree).includes(args.at(-1) ?? '') ? `${args.at(-1)}\n` : '';
    const path = (args[1] ?? '').slice((args[1] ?? '').indexOf(':') + 1);
    return tree[path] ?? '';
  };

  it('le registre de la base, quand elle en porte un', () => {
    expect(registryTextAt('origin/dev', git({ [STICKER_PACK_REGISTRY_PATH]: '[{"slug":"mee"}]\n' }))).toBe('[{"slug":"mee"}]\n');
  });

  it('une base qui ne porte pas encore de registre (main avant sa promotion) ne publie aucun pack', () => {
    expect(registryTextAt('origin/main', git({}))).toBe('[]');
  });

  it('une référence qui ne se résout pas est une erreur, jamais une base vide', () => {
    expect(() => registryTextAt('origin/nulle-part', git({}, false))).toThrow();
    expect(() => retainedTextAt('origin/nulle-part', git({}, false))).toThrow();
  });

  it('les versions quittées de la base, quand elle en porte ; aucune sinon', () => {
    expect(retainedTextAt('origin/dev', git({ [STICKER_PACK_RETAINED_PATH]: '{"mee@1":{}}\n' }))).toBe('{"mee@1":{}}\n');
    expect(retainedTextAt('origin/main', git({}))).toBe('{}');
  });
});

const WORKFLOW_PATH = fileURLToPath(new URL('../../../.github/workflows/ci.yml', import.meta.url));
const STEP_NAME = 'Versions des packs de stickers officiels';

const withoutComments = (yaml: string): string =>
  yaml
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

const stepBody = (yaml: string, name: string): string => {
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) => /^\s*- name:/.test(line) && line.includes(name));
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && /^\s*- name:/.test(line));
  return lines.slice(start, end === -1 ? lines.length : end).join('\n');
};

describe('ci.yml — le cliquet des packs de stickers se confronte à la branche cible, et sa preuve de rouge tient', () => {
  const step = stepBody(withoutComments(readFileSync(WORKFLOW_PATH, 'utf8')), STEP_NAME);

  it('l’étape existe, et lance le cliquet du paquet partagé', () => {
    expect(step).not.toBe('');
    expect(step).toMatch(/sticker-packs:check-versions/);
  });

  it('la base est github.base_ref (PR) ou github.ref_name (push), jamais dev en dur', () => {
    expect(step).toMatch(/github\.base_ref\s*\|\|\s*github\.ref_name/);
    expect(step).not.toMatch(/origin dev\b/);
    expect(step).not.toMatch(/origin\/dev\b/);
  });

  it('sur une POUSSÉE, la base est le SHA d’AVANT la poussée, jamais la branche relue (#23753)', () => {
    expect(step).toMatch(/BASE_SHA:\s*\$\{\{\s*github\.event\.before\s*\}\}/);
  });

  it('le choix de la base vient du site UNIQUE, et c’est lui que les deux commandes confrontent', () => {
    expect(step).toMatch(/BASELINE="\$\(scripts\/ci\/ratchet-baseline\.sh\)"/);
    expect(step.match(/--baseline "\$\{?BASELINE\}?"/g) ?? []).toHaveLength(2);
    expect(step).not.toMatch(/--baseline "origin\//);
  });

  it('sous mutation, seule la sortie 1 (la preuve tient) passe', () => {
    const mutated = step.split('\n').find((line) => line.includes('--mutate lower-version')) ?? '';
    expect(mutated).toMatch(/\|\|\s*status=\$\?\s*$/);
    expect(step).toMatch(/\[\s*"\$status"\s+-ne\s+1\s*\]/);
  });
});
