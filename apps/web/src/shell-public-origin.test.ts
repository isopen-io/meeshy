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
 * **Une lecture qui ne compose AUCUN lien et doit valoir l'origine de la PAGE
 * s'exempte une à une, ligne exacte et raison écrite** (#25698). L'exemption
 * nomme le fichier ET le texte de la ligne : toute autre lecture du même
 * fichier reste visée, et une exemption qui ne désigne plus rien fait tomber
 * le témoin.
 */

type Exemption = { readonly file: string; readonly line: string; readonly reason: string };

const PAGE_ORIGIN_READS: readonly Exemption[] = [
  {
    file: 'lib/net/code-cache-warmup.ts',
    line: 'origin: window.location.origin,',
    reason:
      "D-269 : reconnaît les chunks de /assets/ servis par la page, que la route de même origine du worker range dans meeshy-code. " +
      "Le worker n'est inscrit que hors coque (main.tsx, !__SHELL__) ; l'origine publique y désignerait un autre hôte en préproduction et rien ne serait rangé.",
  },
];

type SourceFile = { readonly file: string; readonly text: string };

const sources = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

const SRC = fileURLToPath(new URL('.', import.meta.url));

const tree = (): readonly SourceFile[] =>
  sources(SRC).map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }));

const exempted = (file: string, line: string, exemptions: readonly Exemption[]): boolean =>
  exemptions.some((exemption) => exemption.file === file && exemption.line === line.trim());

const rawOriginReads = (files: readonly SourceFile[], exemptions: readonly Exemption[]): readonly string[] =>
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
            !exempted(file, line, exemptions),
        )
        .map(({ at }) => at),
    );

describe("l'origine d'un lien partagé", () => {
  test("aucune lecture de location.origin n'échappe à webOriginOf", () => {
    expect(rawOriginReads(tree(), PAGE_ORIGIN_READS)).toEqual([]);
  });

  test('chaque exemption désigne une lecture qui existe encore, et une seule', () => {
    const matches = PAGE_ORIGIN_READS.map(
      (exemption) =>
        tree()
          .filter(({ file }) => file === exemption.file)
          .flatMap(({ text }) => text.split('\n'))
          .filter((line) => line.trim() === exemption.line).length,
    );
    expect(matches).toEqual(PAGE_ORIGIN_READS.map(() => 1));
  });

  test("une exemption ne couvre que sa ligne : une autre lecture du même fichier reste visée", () => {
    const file = 'lib/net/code-cache-warmup.ts';
    const text = ['    origin: window.location.origin,', '    const lien = `${window.location.origin}/l/${token}`;'].join('\n');
    expect(rawOriginReads([{ file, text }], PAGE_ORIGIN_READS)).toEqual([`${file}:2`]);
  });

  test('chaque exemption dit pourquoi elle veut l’origine de la page', () => {
    expect(PAGE_ORIGIN_READS.filter(({ reason }) => reason.trim().length < 40)).toEqual([]);
  });
});
