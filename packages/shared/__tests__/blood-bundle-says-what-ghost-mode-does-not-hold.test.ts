/**
 * LA LISTE DU SANG DIT CE QUE LE MODE FANTÔME NE RETIENT PAS (#25220, directive porteur #25217).
 *
 * « La configuration fantôme ne s'applique pas au Sang. » La règle est appliquée par
 * `resolveTraceVisibility` (`bloodBond`) ; ce témoin tient ce que deux personnes ACCEPTENT en
 * entrant en Sang : la liste versionnée nomme les six traces, à une version que l'ancien accord
 * ne couvre pas.
 *
 * Les clients natifs recopient la liste (le web la consomme). Un miroir est un fichier qui ne
 * porte QUE la liste : ses littéraux, dans l'ordre, sont la version, puis chaque groupe (sa clé,
 * ses fonctions), puis les six traces. Tant qu'une plateforme n'a pas son miroir, elle figure à
 * l'inventaire ; l'inventaire se vide dans le lot qui crée le fichier.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import {
  BLOOD_BUNDLE_FEATURES,
  BLOOD_BUNDLE_GROUPS,
  BLOOD_BUNDLE_UNHELD_TRACES,
  BLOOD_BUNDLE_VERSION,
  isCurrentBloodBundle,
} from '../utils/blood-bundle';
import { RELATION_BLOOD_LOCKED_FEATURES } from '../utils/relation-levels';
import { TRACE_KINDS } from '../utils/trace-visibility';

const REPO = join(__dirname, '..', '..', '..');

const MIRRORS = {
  ios: 'packages/MeeshySDK/Sources/MeeshySDK/Relations/BloodBundle.swift',
  android: 'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/relation/BloodBundle.kt',
} as const;

type MirroredPlatform = keyof typeof MIRRORS;

const PLATFORMS_WITHOUT_MIRROR: readonly MirroredPlatform[] = ['ios', 'android'];

const expectedLiterals = (): readonly string[] => [
  BLOOD_BUNDLE_VERSION,
  ...BLOOD_BUNDLE_GROUPS.flatMap((group) => [group.key, ...group.features]),
  ...BLOOD_BUNDLE_UNHELD_TRACES,
];

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const literalsOf = (source: string): readonly string[] =>
  [...withoutComments(source).matchAll(/"([^"\n]*)"/g)].map((match) => match[1] ?? '');

const sourceFilesUnder = (directory: string): readonly string[] =>
  readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) return sourceFilesUnder(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });

describe('ce que le Sang ouvre, version du 2026-12-21', () => {
  it('nomme les six traces que le mode fantôme ne retient pas entre Sangs', () => {
    expect([...BLOOD_BUNDLE_UNHELD_TRACES]).toEqual([...TRACE_KINDS]);
  });

  it('ne couvre pas un accord donné à la liste qui taisait les traces', () => {
    expect(isCurrentBloodBundle('2026-11-22')).toBe(false);
    expect(isCurrentBloodBundle(BLOOD_BUNDLE_VERSION)).toBe(true);
  });

  it('ne change de version qu\'ici : une fonction hors de la liste ne périme aucun accord', () => {
    expect(BLOOD_BUNDLE_VERSION).toBe('2026-12-21');
  });

  it('range chaque fonction verrouillée dans un groupe, une seule fois', () => {
    const grouped = BLOOD_BUNDLE_GROUPS.flatMap((group) => group.features);
    expect(grouped).toHaveLength(new Set(grouped).size);
    expect(new Set(grouped)).toEqual(new Set(RELATION_BLOOD_LOCKED_FEATURES));
    expect([...BLOOD_BUNDLE_FEATURES]).toEqual(grouped);
  });

  it('présente les groupes dans le même ordre partout', () => {
    expect(BLOOD_BUNDLE_GROUPS.map((group) => group.key)).toEqual(['location', 'device', 'listening', 'gestures', 'health']);
    expect(BLOOD_BUNDLE_GROUPS.every((group) => group.features.length > 0)).toBe(true);
  });
});

describe('les miroirs natifs de la liste du Sang', () => {
  it.each(Object.keys(MIRRORS) as MirroredPlatform[])('%s : le miroir porte la liste entière, ou la plateforme est à l\'inventaire', (platform) => {
    const path = join(REPO, MIRRORS[platform]);
    const inventoried = PLATFORMS_WITHOUT_MIRROR.includes(platform);
    if (inventoried) {
      expect(existsSync(path), `${MIRRORS[platform]} existe : retirer « ${platform} » de PLATFORMS_WITHOUT_MIRROR`).toBe(false);
      return;
    }
    expect(existsSync(path), `${MIRRORS[platform]} manque`).toBe(true);
    expect(literalsOf(readFileSync(path, 'utf8'))).toEqual(expectedLiterals());
  });

  it('lit un miroir conforme, et rougit sur une trace manquante', () => {
    const conforming = [
      '// « commentaire » avec "guillemets"',
      `let version = "${BLOOD_BUNDLE_VERSION}"`,
      ...BLOOD_BUNDLE_GROUPS.map((group) => `group("${group.key}", [${group.features.map((feature) => `"${feature}"`).join(', ')}])`),
      `let traces = [${BLOOD_BUNDLE_UNHELD_TRACES.map((trace) => `"${trace}"`).join(', ')}]`,
    ].join('\n');
    expect(literalsOf(conforming)).toEqual(expectedLiterals());
    expect(literalsOf(conforming.replace('"mediaConsumption"', ''))).not.toEqual(expectedLiterals());
  });

  it('le web consomme la liste partagée et ne la recopie pas', () => {
    const redeclared = sourceFilesUnder(join(REPO, 'apps', 'web', 'src'))
      .filter((path) => /BLOOD_BUNDLE_(VERSION|FEATURES|GROUPS|UNHELD_TRACES)\s*=/.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(REPO.length + 1));
    expect(redeclared).toEqual([]);
  });
});
