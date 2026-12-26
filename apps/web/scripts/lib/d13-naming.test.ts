import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * D-13 (#7103) — les bibliothèques des gates sont nommées en ANGLAIS.
 *
 * `lib/instant.mjs` exportait `pageÀInstantFigé` (identifiant accentué,
 * six hôtes) et `lib/check-realtime-events.mjs` portait `bulleVue`,
 * `urlServie`, `vuOrdinaire`, `vuProtege` et la clé `substitut` — dette
 * antérieure à #7054, relevée par sa revue et laissée en place. Ce témoin
 * rend la passe dédiée rejouable : zéro ancien identifiant en position
 * d'identifiant sous `scripts/`, les nouveaux noms anglais chez la
 * définition ET tous leurs hôtes, et `pageAtFrozenInstant` qui épinglait
 * exactement comme l'ancien nom.
 *
 * `substitut` est le seul des six qui vit aussi en PROSE (« le substitut
 * flouté », messages de gate, commentaires) — que D-13 conserve en
 * français. Une garde en sous-chaîne brute le capturerait partout : elle
 * ne compte donc que les positions de CODE (`substitut:` en clé d'objet,
 * `.substitut` en accès de propriété). Les cinq autres n'apparaissent
 * jamais en prose et sont cherchés aux frontières d'identifiant
 * (lettres, chiffres et `_` unicode). Les identifiants français voisins
 * restants (`bulle`, `urlEnClair`, `pieceMasquee`, `voileDuMessage`)
 * sont hors du périmètre de #7103 et ne sont pas gardés ici.
 */

const SCRIPTS_ROOT = fileURLToPath(new URL('..', import.meta.url));

const FORBIDDEN_WORDS = ['bulleVue', 'urlServie', 'vuOrdinaire', 'vuProtege', 'pageÀInstantFigé'] as const;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const wordPattern = (name: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(name)}(?![\\p{L}\\p{N}_])`, 'u');

const SUBSTITUTE_KEY = /(?<![\p{L}\p{N}_])substitut\s*:/u;
const SUBSTITUTE_ACCESS = /\.substitut(?![\p{L}\p{N}_])/u;

const offencesInLine = (line: string): readonly string[] => {
  const found = new Set<string>();
  for (const name of FORBIDDEN_WORDS) {
    if (wordPattern(name).test(line)) found.add(name);
  }
  if (SUBSTITUTE_KEY.test(line) || SUBSTITUTE_ACCESS.test(line)) found.add('substitut');
  return [...found];
};

const offencesInSource = (source: string): readonly string[] => {
  const found = new Set<string>();
  for (const line of source.split('\n')) {
    for (const offence of offencesInLine(line)) found.add(offence);
  }
  return [...found];
};

const mjsFiles = async (dir: string): Promise<readonly string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await mjsFiles(path)));
    else if (entry.name.endsWith('.mjs')) out.push(path);
  }
  return out;
};

const readRelative = async (relative: string): Promise<string> =>
  readFile(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const HOSTS = [
  { relative: '../check-reading-mode.mjs', importLine: "import { pageAtFrozenInstant } from './lib/instant.mjs';" },
  { relative: '../check-long-message.mjs', importLine: "import { pageAtFrozenInstant } from './lib/instant.mjs';" },
  { relative: './check-summary.mjs', importLine: "import { pageAtFrozenInstant } from './instant.mjs';" },
  { relative: './check-river-menu.mjs', importLine: "import { pageAtFrozenInstant } from './instant.mjs';" },
  { relative: './check-identity.mjs', importLine: "import { pageAtFrozenInstant } from './instant.mjs';" },
  { relative: './check-focal-elected.mjs', importLine: "import { pageAtFrozenInstant } from './instant.mjs';" },
] as const;

describe('D-13 — les bibliothèques des gates sont nommées en anglais (#7103)', () => {
  test('le parcours atteint bien les .mjs — il n’est pas vide', async () => {
    const files = await mjsFiles(SCRIPTS_ROOT);
    expect(files.length).toBeGreaterThan(30);
    expect(files.some((file) => file.endsWith('/lib/instant.mjs'))).toBe(true);
    expect(files.some((file) => file.endsWith('/lib/check-realtime-events.mjs'))).toBe(true);
  });

  test('aucun ancien identifiant français en position d’identifiant sous scripts/', async () => {
    const offences: string[] = [];
    for (const file of [...(await mjsFiles(SCRIPTS_ROOT))].sort()) {
      const lines = (await readFile(file, 'utf8')).split('\n');
      lines.forEach((line, index) => {
        for (const offence of offencesInLine(line)) {
          offences.push(`${file.slice(SCRIPTS_ROOT.length)}:${index + 1}:${offence}`);
        }
      });
    }
    expect(offences).toEqual([]);
  });

  test('les nouveaux noms anglais sont présents chez la définition et tous leurs hôtes', async () => {
    const missing: string[] = [];
    const instant = await readRelative('./instant.mjs');
    if (!instant.includes('export async function pageAtFrozenInstant(context)')) {
      missing.push('lib/instant.mjs: pageAtFrozenInstant');
    }
    for (const host of HOSTS) {
      const source = await readRelative(host.relative);
      if (!source.includes(host.importLine)) missing.push(`${host.relative}: import pageAtFrozenInstant`);
      if (!source.includes('await pageAtFrozenInstant(context)')) missing.push(`${host.relative}: appel pageAtFrozenInstant`);
    }
    const realtime = await readRelative('./check-realtime-events.mjs');
    for (const name of ['bubbleView', 'servedUrl', 'ordinaryView', 'protectedView', 'surrogate:', '.surrogate']) {
      if (!realtime.includes(name)) missing.push(`lib/check-realtime-events.mjs: ${name}`);
    }
    const media = await readRelative('./check-media.mjs');
    for (const name of ['surrogate:', '.surrogate']) {
      if (!media.includes(name)) missing.push(`lib/check-media.mjs: ${name}`);
    }
    expect(missing).toEqual([]);
  });

  test('la prose française « le substitut » ne fait pas rougir la garde', async () => {
    expect(offencesInSource('le substitut flouté existe dans le DOM')).toEqual([]);
    expect(offencesInSource('// le substitut est dérivé de la seule longueur du contenu')).toEqual([]);
    expect(offencesInSource('`[${skin}] la pièce protégée porte son substitut`')).toEqual([]);

    for (const relative of ['./check-protection-states.mjs', './check-media-grid.mjs']) {
      const source = await readRelative(relative);
      expect(source).toContain('le substitut');
      expect(offencesInSource(source)).toEqual([]);
    }
  });

  test('la garde détecte la réintroduction d’un ancien nom en code', () => {
    const codeSamples: readonly (readonly [string, string])[] = [
      ['const bulleVue = (id) => id;', 'bulleVue'],
      ['const urlServie = view.src ?? null;', 'urlServie'],
      ['const vuOrdinaire = await bulleVue(id, null);', 'vuOrdinaire'],
      ['const vuProtege = await bulleVue(id, url);', 'vuProtege'],
      ["import { pageÀInstantFigé } from './instant.mjs';", 'pageÀInstantFigé'],
      ['return { substitut: true };', 'substitut'],
      ['expect(view?.substitut === false)', 'substitut'],
      ['`substitut=${view.substitut}`', 'substitut'],
    ];
    for (const [sample, expected] of codeSamples) {
      expect(offencesInSource(sample)).toContain(expected);
    }
    expect(
      offencesInSource(
        'const bubbleView = (id) => id; const servedUrl = view.src; const ordinaryView = view; const protectedView = view; view?.surrogate;',
      ),
    ).toEqual([]);
  });

  test('pageAtFrozenInstant est exportée, l’ancien nom absent, et épinglait INSTANT inchangé', async () => {
    const instantModule = (await import('./instant.mjs')) as unknown as Record<string, unknown>;
    expect(typeof instantModule['pageAtFrozenInstant']).toBe('function');
    expect('pageÀInstantFigé' in instantModule).toBe(false);
    expect(instantModule['pageÀInstantFigé']).toBeUndefined();
    expect(instantModule['INSTANT']).toBeInstanceOf(Date);
    expect((instantModule['INSTANT'] as Date).getTime()).toBe(Date.parse('2026-09-12T12:00:00.000Z'));

    type FakePage = { readonly clock: { setFixedTime: (time: Date) => Promise<void> } };
    const fixedTimes: Date[] = [];
    const page: FakePage = {
      clock: {
        setFixedTime: async (time: Date) => {
          fixedTimes.push(time);
        },
      },
    };
    const context = { newPage: async (): Promise<FakePage> => page };
    const pageAtFrozenInstant = instantModule['pageAtFrozenInstant'] as unknown as (
      context: typeof context,
    ) => Promise<FakePage>;

    const returned = await pageAtFrozenInstant(context);
    expect(returned).toBe(page);
    expect(fixedTimes).toHaveLength(1);
    expect(fixedTimes[0]?.getTime()).toBe((instantModule['INSTANT'] as Date).getTime());
  });
});
