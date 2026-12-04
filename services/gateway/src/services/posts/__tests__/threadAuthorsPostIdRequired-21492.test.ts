/**
 * **#21492 — LA POLARITÉ D'UN PARAMÈTRE DE GARDE SE GARDE, PARCE QU'ELLE SE
 * PERD EN UNE LIGNE.**
 *
 * `threadContentAuthorsSeparatedFrom` interroge la loi des auteurs PORTÉS
 * (`isBlockedWithContentAuthors`) quand le fil porte le contenu d'un autre. Sa
 * première rédaction déclarait `postId?: string` et court-circuitait la loi
 * quand il manquait :
 *
 *     if (!carriesAnotherAuthorsContent(thread.post) || thread.postId === undefined) return named;
 *
 * Aucune fuite vivante — les quatre sites passent un `CommentThreadAcl`, dont
 * `postId` est requis — mais **l'absence DÉSARMAIT la garde**, et c'est la
 * polarité que ce dépôt interdit explicitement : `postVisibility.ts`
 * § `PostConsumptionOptions` écrit « **L'ABSENCE fait LIRE, elle ne désarme
 * pas** », et le lot voisin de la MÊME pull request venait d'argumenter la
 * même chose en rendant `ReferenceAccessPost.authorId` requis « exprès ».
 *
 * > Deux commits d'une même PR ont tranché la même question dans les deux sens.
 * > Celui qui a raison est celui qui rend le champ REQUIS : requis, c'est le
 * > COMPILATEUR qui tient la liste des sites ; optionnel, c'est un commentaire,
 * > et un cinquième appelant qui l'oublierait n'aurait rien fait rougir.
 *
 * ─── POURQUOI UN CLIQUET DE SOURCE, ET PAS UN TÉMOIN DE VALEUR ────────────
 *
 * La propriété gardée est une propriété du TYPE, donc `tsc` la tient déjà — et
 * c'est précisément ce qui la rend invisible à toute suite : un témoin de valeur
 * ne peut pas appeler la fonction sans `postId`, puisque cela ne compile plus.
 * Le seul témoin capable de tomber est donc celui qui lit la SOURCE, et il
 * tombe sur les deux formes du défaut : le point d'interrogation, et la
 * comparaison qui l'exploitait.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOI = join(__dirname, '..', 'separatedCommentAuthors.ts');

describe('#21492 — `postId` est REQUIS dans la loi des auteurs d’un fil', () => {
  const source = readFileSync(LOI, 'utf8');

  it('ne déclare PAS `postId` optionnel', () => {
    expect(source).not.toMatch(/readonly\s+postId\?\s*:/);
  });

  it('déclare `postId` requis', () => {
    expect(source).toMatch(/readonly\s+postId\s*:\s*string\s*;/);
  });

  /**
   * La seconde moitié du défaut : même un champ requis peut être désarmé par un
   * site qui teste son absence. Cette comparaison était le MÉCANISME du
   * court-circuit, et sa disparition est ce qui rend la garde inconditionnelle.
   */
  it('ne court-circuite PAS la loi des auteurs portés sur l’absence de `postId`', () => {
    expect(source).not.toMatch(/postId\s*===\s*undefined/);
    expect(source).not.toMatch(/!\s*thread\.postId/);
  });

  /** Le cliquet ne vaut que s'il lit le bon fichier — sinon il est vert sur du vide. */
  it('lit bien la loi, et non un fichier vide ou absent', () => {
    expect(source).toContain('export function threadContentAuthorsSeparatedFrom');
    expect(source).toContain('isBlockedWithContentAuthors');
  });
});
