/**
 * LES PACKS D'EXEMPLE NE SONT SERVIS NULLE PART (#26352, décision porteur du
 * 2026-12-24 : « on n'a pas besoin de boutique d'exemple, on a la boutique
 * Meeshy et c'est suffisant »).
 *
 * Jusqu'à ce lot, le staging armait le registre `packages/shared/design/packs/samples/`
 * par `PACK_SAMPLES=1` (#10157). L'interrupteur a quitté le dépôt des deux
 * côtés, et ce témoin garde les deux :
 *   - aucune composition ne pose `PACK_SAMPLES`, le staging compris ;
 *   - aucune source servie de la passerelle ne lit la variable ni le dossier
 *     `packs/samples/` — ses fichiers ne sont plus que des jeux d'essai de
 *     suites (`__tests__/helpers/pack-sample-index.ts`) ;
 *   - le registre du dépôt, lu comme au démarrage, ne nomme aucun pack
 *     d'exemple, quoi que porte l'environnement.
 *
 * Lit les FICHIERS du dépôt, sans parseur YAML — même patron que
 * `world-seed-off-in-production.test.ts`. Son nom de fichier date du temps où
 * le staging seul les armait : la voie de parité (`scripts/ci/voie-parite.mjs`)
 * l'inscrit sous ce nom.
 *
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from '@jest/globals';
import { PACK_DOMAINS } from '@meeshy/shared/types/content-pack';
import { loadPackIndex } from '../../../services/packs/PackIndex';

const GATEWAY = path.resolve(__dirname, '..', '..', '..', '..');
const REPO = path.resolve(GATEWAY, '..', '..');
const COMPOSE_DIR = path.resolve(REPO, 'infrastructure', 'docker', 'compose');
const DESIGN = path.resolve(REPO, 'packages', 'shared', 'design');
const SAMPLES = path.resolve(DESIGN, 'packs', 'samples');
const SOURCES = path.resolve(GATEWAY, 'src');

const SAMPLE_READERS = /PACK_SAMPLES|packs\/samples/;

const withoutLines = (text: string, isComment: (line: string) => boolean): string =>
  text
    .split('\n')
    .filter((line) => !isComment(line.trimStart()))
    .join('\n');

const uncommented = (compose: string): string => withoutLines(fs.readFileSync(path.resolve(COMPOSE_DIR, compose), 'utf8'), (line) => line.startsWith('#'));

/** Le code d'une source, sans ses lignes de commentaire : un commentaire peut nommer le dossier, une instruction non. */
const codeOf = (file: string): string => withoutLines(fs.readFileSync(path.join(SOURCES, file), 'utf8'), (line) => /^(\*|\/\/|\/\*)/.test(line));

const isTestFile = (file: string): boolean => /(^|\/)(__tests__|__mocks__)\//.test(file) || /\.(test|spec)\.ts$/.test(file);

const servedSources = (dir: string): readonly string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return servedSources(full);
    const relative = path.relative(SOURCES, full).split(path.sep).join('/');
    return entry.name.endsWith('.ts') && !isTestFile(relative) ? [relative] : [];
  });

const sampleSlugs = (): readonly string[] =>
  fs
    .readdirSync(SAMPLES)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => JSON.parse(fs.readFileSync(path.join(SAMPLES, file), 'utf8')) as readonly { readonly slug: string }[])
    .map((entry) => entry.slug);

describe('PACK_SAMPLES dans les compositions', () => {
  it('aucune composition ne le pose — ni la production, ni le staging', () => {
    const composes = fs.readdirSync(COMPOSE_DIR).filter((file) => /^docker-compose.*\.ya?ml$/.test(file));
    expect(composes).toEqual(expect.arrayContaining(['docker-compose.prod.yml', 'docker-compose.staging.yml']));
    expect(composes.filter((file) => uncommented(file).includes('PACK_SAMPLES'))).toEqual([]);
  });
});

describe('les jeux d’essai de packs/samples ne sont lus par rien de servi', () => {
  it('aucune source servie de la passerelle ne nomme la variable ni le dossier', () => {
    const sources = servedSources(SOURCES);
    expect(sources).toContain('services/packs/PackIndex.ts');
    expect(sources.length).toBeGreaterThan(500);
    expect(SAMPLE_READERS.test(withoutLines("// packs/samples\nconst lu = 'packs/samples/x.json';", (line) => line.startsWith('//')))).toBe(true);
    expect(sources.filter((file) => SAMPLE_READERS.test(codeOf(file)))).toEqual([]);
  });

  it('le registre du dépôt ne nomme aucun pack d’exemple, même sous l’ancien interrupteur', () => {
    const slugs = sampleSlugs();
    expect([...slugs].sort()).toEqual(['exemple-prestige', 'exemple-savane']);
    const previous = process.env.PACK_SAMPLES;
    process.env.PACK_SAMPLES = '1';
    try {
      const index = loadPackIndex([DESIGN]);
      const served = PACK_DOMAINS.flatMap((domain) => index.entries(domain).map((entry) => entry.slug));
      expect(served.length).toBeGreaterThan(10);
      expect(served.filter((slug) => slugs.includes(slug) || slug.startsWith('exemple-'))).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.PACK_SAMPLES;
      else process.env.PACK_SAMPLES = previous;
    }
  });
});
