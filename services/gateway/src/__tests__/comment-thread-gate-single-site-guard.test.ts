/**
 * #21498 — LA PORTE D'UN COMMENTAIRE NOMMÉ N'A QU'UN SITE.
 *
 * Sept gestes nomment un commentaire. Chacun chargeait sa tranche ACL,
 * interrogeait son verdict d'audience, puis appelait — ou pas — la loi des
 * auteurs du fil. Le troisième appel manquait à
 * `GET …/comments/:commentId/replies`, et le défaut n'était visible qu'en
 * comparant un site à ses voisins.
 *
 * > **Une loi qu'on applique en l'APPELANT par son nom à chaque site est une
 * > loi qu'un site finira par ne pas appeler.** Le troisième appel répare
 * > l'instant ; n'avoir plus qu'UN endroit où il puisse manquer répare la
 * > forme. C'est l'arbitrage à deux moitiés de #21126, sur une garde d'accès
 * > au lieu d'un saut de suite.
 *
 * Ce cliquet interdit le retour du motif privé : hors de
 * `services/posts/commentThreadGate.ts`, aucun fichier de PRODUCTION de la
 * passerelle ne charge la tranche ACL d'un commentaire ni n'interroge la loi
 * des auteurs du fil. **Inventaire VIDE, et il doit le rester** — un geste qui
 * aurait besoin d'autre chose ajoute un RÉGIME au module, il ne reprend pas la
 * suite d'appels chez lui.
 *
 * Même famille que `presence-visibility-viewer-aware-guard.test.ts` : une garde
 * NÉGATIVE prouve d'abord qu'elle balaie quelque chose, sans quoi un balayage
 * qui rend `[]` reste vert pour la mauvaise raison. Et le dépouillement des
 * commentaires est obligatoire : ce fichier CITE les deux identifiants
 * interdits pour dire ce qu'il interdit, donc il se dénoncerait lui-même.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const GATEWAY_SRC = join(__dirname, '..');
const GATE = join('services', 'posts', 'commentThreadGate.ts');
/** Le module qui DÉCLARE la tranche et les verdicts n'est pas un appelant. */
const DECLARES = join('services', 'posts', 'postVisibility.ts');
const LAW = join('services', 'posts', 'separatedCommentAuthors.ts');

const productionFiles = (root: string): readonly string[] =>
  readdirSync(root).flatMap((entry) => {
    const full = join(root, entry);
    if (statSync(full).isDirectory()) return entry === 'node_modules' || entry === '__tests__' ? [] : productionFiles(full);
    return /\.ts$/.test(entry) && !/\.test\.ts$/.test(entry) ? [full] : [];
  });

const FILES = productionFiles(GATEWAY_SRC);

const LOADS_COMMENT_ACL = /loadCommentPostAcl\s*\(/;
const READS_THREAD_AUTHORS_LAW = /threadContentAuthorsSeparatedFrom\s*\(/;

/** Seules les lignes qui S'EXÉCUTENT comptent — un identifiant cité en prose n'appelle rien. */
export const executableLines = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');

const callsEither = (source: string): boolean => {
  const code = executableLines(source);
  return LOADS_COMMENT_ACL.test(code) || READS_THREAD_AUTHORS_LAW.test(code);
};

const privateGates = FILES.filter((file) => {
  if (file.endsWith(GATE) || file.endsWith(DECLARES) || file.endsWith(LAW)) return false;
  return callsEither(readFileSync(file, 'utf8'));
}).map((file) => relative(GATEWAY_SRC, file));

describe('#21498 — la porte d’un commentaire nommé n’a qu’un site', () => {
  it('balaie bien la production de la passerelle (une garde négative prouve sa portée)', () => {
    expect(FILES.length).toBeGreaterThan(400);
    expect(FILES.some((file) => file.endsWith(GATE))).toBe(true);
  });

  it('le site UNIQUE charge la tranche ET interroge la loi', () => {
    const gate = readFileSync(join(GATEWAY_SRC, GATE), 'utf8');
    const code = executableLines(gate);
    expect(LOADS_COMMENT_ACL.test(code)).toBe(true);
    expect(READS_THREAD_AUTHORS_LAW.test(code)).toBe(true);
  });

  /**
   * Le témoin COMPOSE les identifiants au lieu de les écrire : un littéral
   * entier ici serait une occurrence EXÉCUTABLE, donc une vraie entrée
   * d'inventaire — et s'exclure du balayage pour l'accommoder ouvrirait le seul
   * trou que ce cliquet existe pour fermer.
   */
  it('le dépouillement voit un appel de CODE et ignore un appel CITÉ', () => {
    const call = ['loadCommentPostAcl', '(prisma, id)'].join('');
    const cited = [` * const t = await ${call};`, `// ${call}`].join('\n');
    const code = `const t = await ${call};`;

    expect(callsEither(cited)).toBe(false);
    expect(callsEither(code)).toBe(true);
    expect(callsEither([cited, code].join('\n'))).toBe(true);
  });

  it('aucun site de production ne refait la suite d’appels — inventaire VIDE', () => {
    expect(privateGates).toEqual([]);
  });

  it('les sept gestes qui nomment un commentaire passent par la porte', () => {
    const sites = [
      join(GATEWAY_SRC, 'routes/posts/comments.ts'),
      join(GATEWAY_SRC, 'socketio/handlers/CommentReactionHandler.ts'),
    ];
    const modes = sites.flatMap((site) => [...readFileSync(site, 'utf8').matchAll(/admitCommentThread\([^)]*'([a-z-]+)'\)/g)].map((m) => m[1]));
    expect(modes.filter((mode) => mode === 'read')).toHaveLength(3);
    expect(modes.filter((mode) => mode === 'interact')).toHaveLength(2);
    expect(modes.filter((mode) => mode === 'interact-undo')).toHaveLength(2);
  });
});
