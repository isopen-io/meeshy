/**
 * LE BALAYAGE DES PORTS DE DÉPENDANCE DU LIMITEUR SOCKET (#22161).
 *
 * ## Ce que son aîné ne peut pas voir, et ce que l'issue avait mal lu
 *
 * `socket-limiter-double-sweep` juge les FABRIQUES `jest.mock` du module
 * (#22029). Sa limite est écrite : « il juge la FABRIQUE, pas le fichier ».
 * #22161 en a déduit qu'une douzaine de suites passant
 * `rateLimiter: { checkLimit: async () => true }` dans un objet de dépendances
 * étaient des doubles PARTIELS échappant au cliquet — « deux méthodes sur sept,
 * les cinq autres `undefined` ».
 *
 * **Mesuré faux.** Onze des douze sites doublent un PORT ÉTROIT que la
 * production DÉCLARE : `Pick<SocketRateLimiter, 'checkLimit'>` pour les dix
 * surfaces d'appel, `CaptureRateLimiter` (une méthode) pour la capture. Contre
 * ce contrat, `{ checkLimit }` est COMPLET, et `tsc` le prouve — aucun de ces
 * sites ne porte de cast.
 *
 * > **Un double se juge contre le TYPE que la production déclare, jamais contre
 * > la classe qui l'implémente.** Un port étroit n'est pas une occasion de
 * > perdre ce que le module gagne : c'est ce qui rend la perte IMPOSSIBLE,
 * > puisque le chemin de production ne peut rien appeler d'autre.
 *
 * Convertir ces onze sites à `limiterInstanceDouble` aurait donc ÉLARGI onze
 * doubles au-delà de ce que leur production peut toucher — ce que le dépôt
 * interdit par ailleurs : « un double complet n'est pas neutre : il REMPLACE ce
 * que la suite observait » (#22029).
 *
 * ## Ce que ce balayage garde à la place : la NARROWNESS est porteuse
 *
 * Le piège que #22161 décrit est réel, mais il n'est pas où l'issue le place.
 * Il n'est pas dans les doubles — il est dans la DÉCLARATION :
 *
 * - tant qu'un champ de dépendance nomme le port qu'il emploie, un double
 *   incomplet ne compile pas ;
 * - dès qu'un champ déclare la surface COMPLÈTE, `tsc` exige sept méthodes, et
 *   la seule façon d'y passer un double partiel est un CAST — que les suites
 *   d'appel posent déjà librement sur leurs autres dépendances (`io: {} as never`).
 *
 * Les deux moitiés sont donc : **aucun champ déclaré plus large que ce qu'il
 * emploie** (inventaire ci-dessous) et **aucun cast sur un champ de limiteur**
 * (second relevé). Aucune ne subsume l'autre : la première rend le double
 * partiel non compilable, la seconde ferme l'échappatoire qui la contournerait.
 *
 * ## Ce qu'il PUBLIE au lieu de juger
 *
 * Un type qui n'est ni `Pick<SocketRateLimiter, …>`, ni la classe nue, ni un
 * alias résoluble dans l'arbre balayé est rendu `indécidable` — jamais
 * `complet`. Deviner y fabriquerait des verdicts, et c'est la doctrine du
 * dépôt (§ « Il PUBLIE donc, au lieu de les juger »).
 *
 * @module socket-limiter-dependency-port-sweep
 */
import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve as resolvePath } from 'node:path';

/**
 * Un champ de dépendance de limiteur se reconnaît à son NOM. Les deux
 * orthographes du dépôt : `rateLimiter` (surfaces d'appel) et `limiter`
 * (capture, budgets d'envoi et de réaction).
 */
const CHAMP_DE_LIMITEUR =
  /^\s*(?:readonly\s+)?(rateLimiter|limiter)\s*\??\s*:\s*(.+?)[;,]?\s*(?:\/\/.*)?$/;

/**
 * **Le terminateur ne distingue PAS une déclaration d'un littéral**, et c'est
 * ce qui a d'abord laissé la RACINE du lot hors du relevé : le port le plus
 * large du dépôt n'est pas un champ `readonly x: T;` mais le PARAMÈTRE de
 * `checkSocketRateLimit`, qui finit par une virgule comme
 * `rateLimiter: this.rateLimiter,` dans un objet de dépendances.
 *
 * Le discriminant est donc la VALEUR, pas la ponctuation : un TYPE commence par
 * une majuscule ou par un constructeur de type (`Pick<`, `ReturnType<`), une
 * valeur relayée est camelCase ou pointée. Tout le reste n'est pas une
 * déclaration et sort du relevé — se taire plutôt que de publier un verdict sur
 * une expression.
 */
const VALEUR_EST_UN_TYPE = /^(?:[A-Z]\w*(?:<.*>)?|Pick<|ReturnType<)/;

/** La classe entière, sous ses deux orthographes du dépôt. */
const SURFACE_COMPLETE = new Set(['SocketRateLimiter', 'ReturnType<typeof getSocketRateLimiter>']);

const PICK_DU_LIMITEUR = /^Pick<\s*SocketRateLimiter\s*,\s*(.+?)\s*>$/;

/** Un cast sur un champ de limiteur — l'unique échappatoire au contrat. */
const CAST_SUR_CHAMP = /(?:rateLimiter|limiter)\s*:[^,;\n]*\bas\s+(?:never|any|unknown)\b/;

export type VerdictDePort = 'étroit' | 'complet' | 'indécidable';

export type SiteDePort = {
  readonly fichier: string;
  readonly ligne: number;
  readonly champ: string;
  readonly type: string;
  readonly verdict: VerdictDePort;
  /** Les méthodes que le port nomme, quand il est étroit et les énumère. */
  readonly methodes?: readonly string[];
};

export type SiteDeCast = {
  readonly fichier: string;
  readonly ligne: number;
  readonly extrait: string;
};

export function collecterSourcesTs(dir: string, out: string[] = []): string[] {
  for (const entree of readdirSync(dir, { withFileTypes: true })) {
    const complet = resolvePath(dir, entree.name);
    if (entree.isDirectory()) {
      if (entree.name !== 'node_modules') collecterSourcesTs(complet, out);
    } else if (entree.isFile() && complet.endsWith('.ts')) {
      out.push(complet);
    }
  }
  return out;
}

const estUnTest = (chemin: string): boolean => chemin.includes('__tests__');

/**
 * Les alias de port déclarés dans l'arbre, résolus UNE fois : `export type X = {`
 * suivi de membres, ou `export type X = <un type qu'on sait classer>`.
 *
 * Le corps est lu par ÉQUILIBRAGE d'accolades, pas par une expression
 * régulière — un type d'objet contient des signatures dont les retours portent
 * eux-mêmes des accolades (`Promise<RateLimitSpend>` non, mais `{ a: { b } }`
 * oui), et un `[\s\S]*?\}` s'arrête à la première venue.
 */
export function collecterAliasDePort(fichiers: readonly string[]): Map<string, string> {
  const alias = new Map<string, string>();
  for (const fichier of fichiers) {
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    for (const m of source.matchAll(/export type (\w*(?:RateLimiter|BudgetLimiter))\s*=\s*/g)) {
      const apres = (m.index ?? 0) + m[0].length;
      if (source[apres] !== '{') {
        const fin = source.indexOf(';', apres);
        alias.set(m[1], source.slice(apres, fin === -1 ? apres : fin).trim());
        continue;
      }
      let profondeur = 0;
      let i = apres;
      while (i < source.length) {
        if (source[i] === '{') profondeur += 1;
        else if (source[i] === '}') {
          profondeur -= 1;
          if (profondeur === 0) break;
        }
        i += 1;
      }
      alias.set(m[1], source.slice(apres, i + 1));
    }
  }
  return alias;
}

/**
 * Les membres d'un corps de type d'objet, au PREMIER niveau d'accolade.
 * `checkLimit(key: string, config: RateLimitConfig): Promise<boolean>;` rend
 * `checkLimit` ; un champ de données le rend aussi — ce qui est voulu : un port
 * étroit est étroit par son NOMBRE de membres, pas par leur nature.
 */
export function membresDuCorps(corps: string): readonly string[] {
  const segments: string[] = [];
  let profondeur = 0;
  let courant = '';
  for (const c of corps) {
    if (c === '{' || c === '<' || c === '(' || c === '[') profondeur += 1;
    else if (c === '}' || c === '>' || c === ')' || c === ']') profondeur -= 1;
    if (profondeur === 1 && (c === ';' || c === ',')) {
      segments.push(courant);
      courant = '';
      continue;
    }
    if (profondeur >= 1) courant += c;
  }
  segments.push(courant);
  return segments
    .map((segment) => /^\s*\{?\s*(?:readonly\s+)?([A-Za-z_]\w*)/.exec(segment)?.[1])
    .filter((nom): nom is string => nom !== undefined);
}

export function classerType(type: string, alias: Map<string, string>, vus = new Set<string>()): {
  verdict: VerdictDePort;
  methodes?: readonly string[];
} {
  const nu = type.trim();
  if (SURFACE_COMPLETE.has(nu)) return { verdict: 'complet' };
  const pick = PICK_DU_LIMITEUR.exec(nu);
  if (pick) {
    const methodes = [...pick[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    return methodes.length > 0 ? { verdict: 'étroit', methodes } : { verdict: 'indécidable' };
  }
  if (alias.has(nu) && !vus.has(nu)) {
    vus.add(nu);
    const corps = alias.get(nu) ?? '';
    if (corps.startsWith('{')) {
      const methodes = membresDuCorps(corps);
      return methodes.length > 0 ? { verdict: 'étroit', methodes } : { verdict: 'indécidable' };
    }
    return classerType(corps, alias, vus);
  }
  return { verdict: 'indécidable' };
}

/** Les ports de dépendance DÉCLARÉS par la production, avec leur verdict. */
export function balayerPortsDeDependance(racine: string): readonly SiteDePort[] {
  const fichiers = collecterSourcesTs(racine);
  const alias = collecterAliasDePort(fichiers);
  const sites: SiteDePort[] = [];
  for (const fichier of fichiers) {
    if (estUnTest(fichier)) continue;
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    source.split('\n').forEach((ligne, index) => {
      const m = CHAMP_DE_LIMITEUR.exec(ligne);
      if (!m) return;
      const type = m[2].trim();
      if (!VALEUR_EST_UN_TYPE.test(type)) return;
      const { verdict, methodes } = classerType(type, alias);
      sites.push({
        fichier: relative(racine, fichier),
        ligne: index + 1,
        champ: m[1],
        type,
        verdict,
        ...(methodes ? { methodes } : {}),
      });
    });
  }
  return sites;
}

/** Les ports déclarés sur la surface COMPLÈTE — l'inventaire que le cliquet gèle. */
export function portsSurLaSurfaceComplete(racine: string): readonly SiteDePort[] {
  return balayerPortsDeDependance(racine).filter((s) => s.verdict === 'complet');
}

/** Les casts posés sur un champ de limiteur, dans les suites comme en production. */
export function castsSurUnChampDeLimiteur(racine: string): readonly SiteDeCast[] {
  const sites: SiteDeCast[] = [];
  for (const fichier of collecterSourcesTs(racine)) {
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    if (!/rateLimiter|limiter/.test(source)) continue;
    source.split('\n').forEach((ligne, index) => {
      if (!CAST_SUR_CHAMP.test(ligne)) return;
      sites.push({ fichier: relative(racine, fichier), ligne: index + 1, extrait: ligne.trim() });
    });
  }
  return sites;
}
