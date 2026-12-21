// packages/shared/__tests__/ghost-position-wording-follows-the-blood-bundle.test.ts
//
// #25222 — en mode fantôme, la passerelle n'épargne qu'un Sang qui tient
// l'accord au palier (`bloodBundleAcceptedAt`, à la version courante). Aucun
// client ne recueille cet accord (#20362) : aujourd'hui la position masquée
// n'atteint personne, Sang compris.
//
// L'audit adversarial du lot a rendu BLOQUANTS les textes qui disaient déjà
// « sauf mon Sang ». Ils sont partis du lot. Ce garde lie les deux moitiés :
//
// - tant qu'aucun client ne pose l'accord, aucun texte client ne promet que le
//   Sang voit encore la position sous le fantôme ;
// - dès qu'UN client le pose, aucun texte d'AUCUN client ne dit plus « Sang
//   compris » : l'accord vaut pour le compte, quel que soit l'appareil qui l'a
//   recueilli, et le texte faux irait alors dans le sens dangereux (« caché »
//   quand un Sang voit).
//
// Limite écrite : le garde juge les phrases FRANÇAISES d'iOS et d'Android. Le
// web n'a aucun libellé de fantôme de position (son bloc est #25126), et les
// conditions d'utilisation ont leur propre témoin (`blood-circle-legal.test.ts`).

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

type Sentence = { readonly client: string; readonly key: string; readonly text: string };

const SPARES_BLOOD = /sauf (?:mon|ton|votre) Sang|seul (?:ton|votre) cercle de Sang|ne te cache pas de ton Sang|pour ton Sang seulement/i;
const HIDES_FROM_BLOOD = /Sang compris|personne ne (?:la )?voit|te cache, sans qu.on le sache|Rien n.est enregistré en mode fantôme/i;

const wordingViolations = (anyClientPosesTheAccord: boolean, sentences: readonly Sentence[]): readonly Sentence[] =>
  sentences.filter((sentence) => (anyClientPosesTheAccord ? HIDES_FROM_BLOOD : SPARES_BLOOD).test(sentence.text));

const SKIPPED_DIRS = new Set(['build', 'Build', '.gradle', 'node_modules', 'DerivedData', 'test', 'androidTest', '__tests__']);

const filesUnder = (dir: string, extension: RegExp): readonly string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : filesUnder(path, extension);
    return extension.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

type AccordSite = { readonly client: string; readonly roots: readonly string[]; readonly extension: RegExp; readonly declaration: string; readonly declares: RegExp; readonly poses: RegExp; readonly declarationPaths: RegExp };

const ACCORD_SITES: readonly AccordSite[] = [
  {
    client: 'ios',
    roots: ['apps/ios/Meeshy', 'packages/MeeshySDK/Sources'],
    extension: /\.swift$/,
    declaration: 'packages/MeeshySDK/Sources/MeeshySDK/Networking/Endpoints/RelationsEndpoint.swift',
    declares: /case byUserIdBloodBundle\(/,
    poses: /\.byUserIdBloodBundle\(|acceptsBloodBundle/,
    declarationPaths: /\/Networking\/Endpoints\//,
  },
  {
    client: 'android',
    roots: ['apps/android'],
    extension: /\.kt$/,
    declaration: 'apps/android/core/network/src/main/kotlin/me/meeshy/sdk/net/api/RelationsApi.kt',
    declares: /fun acceptBloodBundle\(/,
    poses: /\bacceptBloodBundle\(|acceptsBloodBundle|BY_USER_ID_BLOOD_BUNDLE/,
    declarationPaths: /\/net\/api\/RelationsApi\.kt$|\/net\/routes\/ApiRoutesRelations\.kt$/,
  },
  {
    client: 'web',
    roots: ['apps/web/src'],
    extension: /\.tsx?$/,
    declaration: 'packages/shared/api/endpoints/relations.ts',
    declares: /export const byUserIdBloodBundle\b/,
    poses: /\bbyUserIdBloodBundle\(|acceptsBloodBundle/,
    declarationPaths: /^$/,
  },
];

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const filesPosingTheAccord = (site: AccordSite): readonly string[] =>
  site.roots
    .flatMap((root) => filesUnder(root, site.extension))
    .filter((path) => !site.declarationPaths.test(path) && site.poses.test(read(path)));

const iosSentences = (): readonly Sentence[] => {
  const strings = JSON.parse(read('apps/ios/Meeshy/Localizable.xcstrings')).strings as Record<string, { localizations?: Record<string, { stringUnit?: { value?: string } }> }>;
  return Object.entries(strings)
    .map(([key, entry]) => ({ client: 'ios', key, text: entry.localizations?.fr?.stringUnit?.value ?? '' }))
    .filter(({ key, text }) => /ghost/i.test(key) || /fantôme/i.test(text));
};

const androidSentences = (): readonly Sentence[] =>
  filesUnder('apps/android', /\.xml$/)
    .filter((path) => /\/res\/values-fr\//.test(path))
    .flatMap((path) => [...read(path).matchAll(/<string name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)].map((match) => ({ client: 'android', key: match[1], text: match[2].replace(/\\'/g, "'") })))
    .filter(({ key, text }) => /ghost/i.test(key) || /fantôme/i.test(text));

describe('les textes du fantôme de position suivent l’accord au palier du Sang (#25222, #20362)', () => {
  it('le discriminant tombe dans les deux sens', () => {
    const spares: Sentence = { client: 'ios', key: 'a', text: 'Masque ma position pour tous, sauf mon Sang' };
    const hides: Sentence = { client: 'android', key: 'b', text: 'Masque ma position pour tous, Sang compris' };
    const neutral: Sentence = { client: 'ios', key: 'c', text: 'Aucune trace ne part, position masquée.' };
    expect(wordingViolations(false, [spares, hides, neutral])).toEqual([spares]);
    expect(wordingViolations(true, [spares, hides, neutral])).toEqual([hides]);
  });

  it('le relevé voit chaque déclaration de la route qu’il écarte, et un corpus de phrases substantiel', () => {
    for (const site of ACCORD_SITES) {
      expect(site.declares.test(read(site.declaration)), `${site.client} : la déclaration de la route a changé de nom`).toBe(true);
      expect(site.roots.flatMap((root) => filesUnder(root, site.extension)).length, site.client).toBeGreaterThan(100);
    }
    expect(iosSentences().filter(({ text }) => HIDES_FROM_BLOOD.test(text) || SPARES_BLOOD.test(text)).length).toBeGreaterThanOrEqual(4);
    expect(androidSentences().filter(({ text }) => HIDES_FROM_BLOOD.test(text) || SPARES_BLOOD.test(text)).length).toBeGreaterThanOrEqual(2);
  });

  it('aucun texte ne promet que le Sang voit la position tant qu’aucun client ne recueille l’accord, ni « Sang compris » dès qu’un client le recueille', () => {
    const posing = ACCORD_SITES.flatMap(filesPosingTheAccord);
    expect(wordingViolations(posing.length > 0, [...iosSentences(), ...androidSentences()])).toEqual([]);
  });
});
