import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

/**
 * **UN LIEN PARTAGÉ NE PART JAMAIS SUR L'ORIGINE DE LA COQUE** (#8385).
 *
 * Dans la coque Capacitor, `location.origin` vaut `https://localhost` : un
 * lien composé dessus ne s'ouvre chez personne. `webOriginOf(apiConfig.base,
 * location.origin)` (#6361) rend l'origine PUBLIQUE, déduite de la passerelle,
 * et ne garde celle de la page qu'en développement.
 *
 * Le lien de parrainage (« Inviter des amis », #6707) lisait l'origine brute :
 * la coque partageait `https://localhost/signup/affiliate/<token>` pendant que
 * le navigateur partageait `https://meeshy.me/…`.
 *
 * Ce témoin lit le CODE : toute lecture de `location.origin` hors de
 * `web-origin.ts` passe par `webOriginOf(` — ou `publicWebOrigin(`, qui la
 * précède de l'origine déclarée au déploiement (#10208) — sur la même ligne. Une liste
 * `origins: [webOriginOf(…), location.origin]` (reconnaître un lien interne)
 * reste permise : elle ne compose rien.
 *
 * Et une lecture qui ne compose AUCUN lien, mais reconnaît les fichiers que la
 * page a chargés depuis sa propre origine, lit l'origine de la PAGE par nature :
 * dans la coque, ses chunks viennent bien de `https://localhost`. Elle
 * s'inscrit ci-dessous avec sa raison, jamais par un détour d'écriture — et
 * c'est sa LIGNE qui s'inscrit, pas son fichier (#25703) : une autre lecture
 * du même fichier reste visée, et une inscription qui ne désigne plus
 * exactement une ligne fait tomber le témoin.
 */

type PageOriginRead = { readonly file: string; readonly line: string; readonly reason: string };

const PAGE_ORIGIN_READS: readonly PageOriginRead[] = [
  {
    file: 'lib/net/code-cache-warmup.ts',
    line: 'origin: window.location.origin,',
    reason:
      "le réchauffage du seau de code (#25664) ne garde que les chunks /assets/ de l'origine qui les a servis ; il ne compose aucun lien",
  },
];

type SourceFile = { readonly file: string; readonly text: string };

const SRC = fileURLToPath(new URL('.', import.meta.url));

const sources = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/** Lu une fois, au chargement : relu par un témoin, il dépassait son délai sur une machine chargée. */
const TREE: readonly SourceFile[] = sources(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));

const isPageOriginRead = (file: string, line: string, reads: readonly PageOriginRead[]): boolean =>
  reads.some((read) => read.file === file && read.line === line.trim());

const rawOriginReads = (files: readonly SourceFile[], reads: readonly PageOriginRead[]): readonly string[] =>
  files
    .filter(({ file }) => file !== 'lib/links/web-origin.ts')
    .flatMap(({ file, text }) =>
      text
        .split('\n')
        .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
        .filter(
          ({ line }) =>
            /location\.origin/.test(line) &&
            !line.includes('webOriginOf(') &&
            !line.includes('publicWebOrigin(') &&
            !isPageOriginRead(file, line, reads),
        )
        .map(({ at }) => at),
    );

const staleReads = (files: readonly SourceFile[], reads: readonly PageOriginRead[]): readonly string[] =>
  reads
    .filter(({ file, line }) => {
      const text = files.find((source) => source.file === file)?.text ?? '';
      const matches = text.split('\n').filter((candidate) => candidate.trim() === line).length;
      return (
        matches !== 1 ||
        !/location\.origin/.test(line) ||
        /webOriginOf\(|publicWebOrigin\(|navigator\.share|clipboard/.test(text)
      );
    })
    .map(({ file, line }) => `${file} « ${line} »`);

describe("l'origine d'un lien partagé", () => {
  test("aucune lecture de location.origin n'échappe à webOriginOf", () => {
    expect(rawOriginReads(TREE, PAGE_ORIGIN_READS)).toEqual([]);
  });

  test("une lecture de l'origine de la page inscrite désigne exactement une ligne d'un fichier qui ne compose aucun lien : sinon elle sort de la liste", () => {
    expect(staleReads(TREE, PAGE_ORIGIN_READS)).toEqual([]);
  });

  test("une inscription morte ou ambiguë fait tomber le témoin", () => {
    const file = 'lib/net/code-cache-warmup.ts';
    const read = { file, line: 'origin: window.location.origin,', reason: 'x'.repeat(40) };
    expect(staleReads([{ file, text: '    origin: env.origin,' }], [read])).toEqual([`${file} « ${read.line} »`]);
    expect(
      staleReads([{ file, text: ['    origin: window.location.origin,', '    origin: window.location.origin,'].join('\n') }], [read]),
    ).toEqual([`${file} « ${read.line} »`]);
  });

  test("l'inscription couvre sa ligne, pas son fichier : une seconde lecture brute du même fichier reste visée", () => {
    const file = 'lib/net/code-cache-warmup.ts';
    const text = ['    origin: window.location.origin,', '    log: `${window.location.origin}/l/${token}`,'].join('\n');
    expect(rawOriginReads([{ file, text }], PAGE_ORIGIN_READS)).toEqual([`${file}:2`]);
  });

  test("chaque lecture inscrite dit pourquoi elle veut l'origine de la page", () => {
    expect(PAGE_ORIGIN_READS.filter(({ reason }) => reason.trim().length < 40).map(({ file }) => file)).toEqual([]);
  });
});
