/**
 * AUCUN FILTRE DE PRODUCTION NE DEMANDE `isEmpty` SUR UNE LISTE SCALAIRE
 * (#22268, #23626).
 *
 * Prisma traduit `isEmpty` en `$size` sous un `$expr`, et `$size` exige un
 * tableau : sur un document où la clé MANQUE, MongoDB refuse la lecture
 * ENTIÈRE —
 *
 *   P2010 … PlanExecutor error during aggregation ::
 *   The argument to $size must be an array, but was of type: null
 *
 * — et l'appelant reçoit une erreur à la place de sa réponse. Ce n'est pas un
 * bord : **`@default([])` ne pose rien sur les lignes qui le PRÉCÈDENT**, et
 * une liste ajoutée au schéma manque donc de tout l'existant. Mesuré le
 * 2026-12-06 : 796 des 1 214 `CallSession` sans `invitedUserIds`, et le journal
 * d'appels levait (#22268) ; la purge des jours d'activité levait chaque nuit
 * sur la population qu'elle vise (#23626).
 *
 * La forme qui pose la même question sans jamais demander de taille est
 * `NOT: { champ: { equals: [] } }` : Prisma double toute négation d'une
 * exigence de présence de la clé (#8309, mesuré contre `mongo:8`), donc une
 * liste ABSENTE n'apparie pas — « aucun élément », ce qu'une liste absente
 * signifie dans les deux cas ci-dessus.
 *
 * ## Pourquoi un BALAYAGE DE SOURCE et pas seulement le double
 *
 * `helpers/mongo-where.ts` REFUSE désormais `isEmpty` sur une liste absente
 * (#22268), donc un témoin qui exerce le chemin avec une ligne sans la clé
 * tombe. Mais seuls les chemins EXERCÉS avec une telle ligne tombent : la purge
 * de #23626 avait un témoin vert parce qu'il comparait la clause à sa propre
 * copie. Ce balayage attrape la clause à l'ÉCRITURE, sans dépendre de ce qu'une
 * suite pense à mettre dans son magasin.
 *
 * ## Portée, qui est une affirmation comme les autres
 *
 * Les deux racines qui INSTANCIENT un client Prisma et SERVENT (`services/
 * gateway/src`, `services/agent/src`). Dehors, avec leur raison : `services/
 * translator` (Python, aucun client Prisma), `packages/shared` (déclare les
 * types, n'interroge rien), `apps/*` (aucun client Prisma instancié), et
 * `scripts/` — hors CI, aucune surface servie : un script qui lève s'arrête
 * devant la personne qui l'a lancé, ce qui n'est pas la panne que ce cliquet
 * garde. Une racine déclarée absente du disque JETTE.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { existsSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { walk } from './helpers/file-size-sweep';

const REPO = join(__dirname, '../../../..');
const SCHEMA = join(REPO, 'packages/shared/prisma/schema.prisma');

const RACINES: ReadonlyArray<{ readonly dir: string; readonly prefixe: string }> = [
  { dir: 'services/gateway/src', prefixe: '' },
  { dir: 'services/agent/src', prefixe: '@meeshy/agent/' },
];

/**
 * Les sites TOLÉRÉS, avec leur raison écrite. **Il n'y en a aucun, et c'est
 * l'état à défendre** : quand ce cliquet tombe, la réparation est la forme
 * `NOT: { champ: { equals: [] } }`, jamais une ligne d'inventaire — il n'existe
 * pas de `isEmpty` légitime sur une liste dont une ligne peut manquer la clé,
 * et aucune lecture de schéma ne peut prouver qu'aucune ne la manque.
 */
const SITES_TOLERES: Readonly<Record<string, string>> = {};

const listFields = (() => {
  const fields = new Set<string>();
  for (const match of readFileSync(SCHEMA, 'utf8').matchAll(/^\s+(\w+)\s+\w+\[\]/gm)) fields.add(match[1]);
  return fields;
})();

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/**
 * Le champ PORTEUR d'un `isEmpty` est celui qui ouvre l'accolade où il vit :
 * `{ invitedUserIds: { isEmpty: false } }`. Un `isEmpty` dont le porteur n'est
 * pas une liste DÉCLARÉE est publié `porteur-indécidable` plutôt que passé en
 * silence — un balayage qui ne sait pas juger le dit, il ne certifie pas.
 */
export const isEmptySites = (file: string, source: string): readonly string[] => {
  const net = withoutComments(source);
  return [...net.matchAll(/\bisEmpty\s*:\s*(?:true|false)\b/g)].map((occurrence) => {
    const avant = net.slice(0, occurrence.index ?? 0);
    const porteur = /(\w+)\s*:\s*\{[^{}]*$/.exec(avant);
    if (porteur !== null && listFields.has(porteur[1])) return `${file}#${porteur[1]}`;
    return `${file}#porteur-indécidable`;
  });
};

const sourcesDeProduction = () =>
  RACINES.flatMap(({ dir, prefixe }) => {
    const racine = join(REPO, dir);
    if (!existsSync(racine)) throw new Error(`racine du balayage absente du disque : ${dir}`);
    return walk(racine)
      .filter((file) => file.endsWith('.ts') && !file.includes('__tests__') && !file.endsWith('.test.ts'))
      .map((file) => ({ file: `${prefixe}${relative(racine, file)}`, source: readFileSync(file, 'utf8') }));
  });

describe('aucun `isEmpty` de production sur une liste scalaire (#22268, #23626)', () => {
  it('le balayage lit bien les deux racines — une mesure vide passerait au vert', () => {
    const sources = sourcesDeProduction();
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.some(({ file }) => file.startsWith('@meeshy/agent/'))).toBe(true);
  });

  it('il RECONNAÎT la forme fautive, et nomme le champ porteur', () => {
    expect(isEmptySites('faux.ts', 'where: { invitedUserIds: { isEmpty: false } }')).toEqual(['faux.ts#invitedUserIds']);
    expect(isEmptySites('faux.ts', 'where: { signupActiveDays: { isEmpty: true } }')).toEqual(['faux.ts#signupActiveDays']);
  });

  it('il publie ce qu’il ne sait pas juger plutôt que de le certifier', () => {
    expect(isEmptySites('faux.ts', 'const o = { isEmpty: true };')).toEqual(['faux.ts#porteur-indécidable']);
  });

  it('il ne lit pas les commentaires — sinon il retrouverait ses propres raisons', () => {
    expect(isEmptySites('faux.ts', '// { invitedUserIds: { isEmpty: false } }')).toEqual([]);
    expect(isEmptySites('faux.ts', '/* { invitedUserIds: { isEmpty: false } } */')).toEqual([]);
  });

  it('et la forme de remplacement n’est pas détectée — c’est elle qu’on attend à la place', () => {
    expect(isEmptySites('faux.ts', 'where: { NOT: { invitedUserIds: { equals: [] } } }')).toEqual([]);
  });

  it('aucun site vivant, et aucune tolérance à défendre', () => {
    const sites = sourcesDeProduction().flatMap(({ file, source }) => isEmptySites(file, source));
    expect(sites.filter((site) => !(site in SITES_TOLERES))).toEqual([]);
    expect(Object.keys(SITES_TOLERES)).toEqual([]);
  });
});
