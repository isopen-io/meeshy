/**
 * LE BALAYAGE DES DOUBLES DE `socket-rate-limiter` DANS LES SUITES DU GATEWAY
 * (#22029).
 *
 * ## Ce qu'un double de ce module remplace
 *
 * `utils/socket-rate-limiter.ts` expose DEUX choses de nature différente : une
 * TABLE de budgets (`SOCKET_RATE_LIMITS`, 48 entrées au 2026-12-05) et une
 * CLASSE dont les handlers consomment sept méthodes publiques. Un harnais qui
 * doublait le module réénumérait l'une, l'autre, ou les deux à la main.
 *
 * C'est le patron que le `CLAUDE.md` de la passerelle nomme depuis le cycle 91
 * — « un double PARTIEL d'un module perd en silence tout ce que le module
 * GAGNE » — et dont il comptait déjà trois exemplaires (schémas partagés au
 * cycle 91, `api-schemas` au cycle 93, `SERVER_EVENTS` au cycle 104). Celui-ci
 * est le quatrième, et le plus peuplé.
 *
 * ## Les DEUX niveaux de perte, et pourquoi un seul discriminant ne suffit pas
 *
 * | niveau | ce que le harnais réénumère | ce qu'un budget NEUF y devient |
 * |---|---|---|
 * | MODULE | `SOCKET_RATE_LIMITS: { MESSAGE_SEND: {…} }` | `undefined` |
 * | INSTANCE | `getSocketRateLimiter: () => ({ checkLimit })` | la MÉTHODE neuve est `undefined` |
 *
 * #21945 a buté sur le premier, #22036 sur le second — dans une suite qui
 * portait DÉJÀ la forme prescrite (`jest.requireActual` + surcharge ciblée) et
 * qui est tombée comme les autres :
 *
 * ```ts
 * ...(jest.requireActual('…/socket-rate-limiter') as object),
 * getSocketRateLimiter: () => ({ checkLimit: async () => true }),   // ← partiel
 * ```
 *
 * > **Une règle qui garde un niveau ne garde pas le niveau d'en dessous.**
 * > `requireActual` prolonge le MODULE ; il ne dit rien de la FORME de l'objet
 * > qu'une surcharge REND.
 *
 * ## Pourquoi la seule forme CONFORME est la forme à la RACINE
 *
 * Le balayage ne demande pas « ce double est-il complet ? » mais « ce double
 * DÉRIVE-t-il sa complétude ? », et il n'admet que `limiterModuleDouble`
 * (`helpers/socket-rate-limiter-double.ts`). Trois raisons, chacune mesurée :
 *
 * 1. **Un double écrit à la main est complet à la DATE où on l'écrit.** Les dix
 *    suites réparées par #22036 portaient toutes les méthodes du jour ; `spend`
 *    et `giveBack` les ont périmées en un lot.
 * 2. **La complétude d'une instance écrite à la main n'est pas DÉCIDABLE
 *    statiquement.** `getSocketRateLimiter: () => mockGetSocketRateLimiter()`
 *    renvoie un objet construit ailleurs, dont la forme se pilote dans le corps
 *    de la suite. Un balayage qui voudrait juger ces sites publierait des
 *    verdicts sur une intuition — ce que le dépôt refuse (§ « il PUBLIE ce qu'il
 *    ne sait pas juger »). En n'admettant que la forme dérivée, il n'y a plus
 *    de classe indécidable, donc plus d'inventaire à porter.
 * 3. **Une règle retapée à chaque suite est une règle qu'une suite finira par ne
 *    pas avoir** — et le dépôt a déjà écrit celle-ci trois fois sans qu'elle se
 *    propage.
 *
 * ## Ce que ce module NE dit pas
 *
 * Il ne parle que des doubles de CE module. Un harnais qui n'en pose aucun
 * (la majorité) est hors périmètre, et c'est le bon défaut : quand un module
 * n'expose que des constantes pures, la bonne réponse n'est même pas
 * `jest.requireActual`, c'est **pas de double du tout** (`SERVER_EVENTS`,
 * `ROOMS` — cycle 104).
 *
 * @module socket-limiter-double-sweep
 */
import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve as resolvePath } from 'node:path';

/** Le spécificateur se reconnaît SANS quote de fin : les harnais de
 * `__tests__/unit/handlers/` mockent l'orthographe `.js`, et le premier relevé
 * de #21945 en a raté cinq sur six en cherchant `socket-rate-limiter'`. */
const SPECIFICATEUR = /socket-rate-limiter(?:\.js)?$/;

const APPEL_JEST_MOCK = /jest\.mock\(\s*(['"])([^'"]+)\1\s*,/g;

export type VerdictDouble = 'conforme' | 'table-reenumeree' | 'instance-reenumeree';

export type SiteDouble = {
  readonly fichier: string;
  readonly specificateur: string;
  readonly verdict: VerdictDouble;
};

export function collecterFichiersDeTest(dir: string, out: string[] = []): string[] {
  for (const entree of readdirSync(dir, { withFileTypes: true })) {
    const complet = resolvePath(dir, entree.name);
    if (entree.isDirectory()) {
      collecterFichiersDeTest(complet, out);
    } else if (entree.isFile() && complet.endsWith('.test.ts')) {
      out.push(complet);
    }
  }
  return out;
}

/**
 * Le corps de la fabrique, lu par ÉQUILIBRAGE de parenthèses depuis le
 * `jest.mock(` — pas par une expression régulière. Une fabrique contient des
 * objets, des flèches et des appels imbriqués ; un `[\s\S]*?\}\)\)` s'arrête au
 * premier `})` venu, qui est presque jamais le bon.
 */
export function corpsDeFabrique(source: string, indexApres: number): string {
  let profondeur = 1;
  let i = indexApres;
  while (i < source.length && profondeur > 0) {
    const c = source[i];
    if (c === '(') profondeur += 1;
    else if (c === ')') profondeur -= 1;
    i += 1;
  }
  return source.slice(indexApres, i);
}

/**
 * Les sites de double de ce module, avec leur verdict.
 *
 * `racine` est le `src` à balayer ; les chemins rendus sont RELATIFS à elle,
 * pour qu'un inventaire ne dérive pas avec l'arborescence du poste.
 */
export function balayerDoublesDuLimiteur(racine: string): SiteDouble[] {
  const sites: SiteDouble[] = [];
  for (const fichier of collecterFichiersDeTest(racine)) {
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    if (!source.includes('socket-rate-limiter')) continue;
    for (const appel of source.matchAll(APPEL_JEST_MOCK)) {
      const specificateur = appel[2];
      if (!SPECIFICATEUR.test(specificateur)) continue;
      const corps = corpsDeFabrique(source, (appel.index ?? 0) + appel[0].length);
      sites.push({
        fichier: relative(racine, fichier),
        specificateur,
        verdict: verdictDeFabrique(corps),
      });
    }
  }
  return sites;
}

/**
 * Le verdict d'UNE fabrique, sur un discriminant en DEUX parties — une par
 * niveau de perte.
 *
 * ## Ce qui est CONFORME, et pourquoi ce n'est pas « seulement la forme à la racine »
 *
 * Le premier jet de ce balayage n'admettait que `limiterModuleDouble`, et il
 * s'est trompé sur le site le plus intéressant du dépôt :
 * `reaction-replay-budget-22036.test.ts` monte le VRAI limiteur
 * (`new actual.SocketRateLimiter()`, partagé par les quatre handlers) pour
 * prouver le comportement de budget réel. Il ne réénumère RIEN — c'est la forme
 * la plus fidèle qui existe — et la règle d'avant lui ordonnait de passer à un
 * faux.
 *
 * > **Un cliquet qui prescrit une FORME au lieu d'interdire un DÉFAUT finit par
 * > interdire mieux que ce qu'il prescrit.** Le défaut est la RÉÉNUMÉRATION, pas
 * > l'absence d'un helper : le discriminant nomme donc les deux objets écrits à
 * > la main, et laisse passer tout ce qui dérive du module réel.
 *
 * ## Sa limite, écrite parce qu'un cliquet dont la limite ne l'est pas se lit comme complet
 *
 * Il juge la FABRIQUE, pas le fichier. Une instance écrite à la main dans la
 * portée du dessus (`const faux = jest.fn(() => ({ checkLimit … }))`, rendue par
 * `getSocketRateLimiter: () => faux()`) échappe au second volet : ce que la
 * fabrique rend n'est alors pas décidable statiquement, et deviner y
 * fabriquerait des verdicts (§ CLAUDE.md, « il PUBLIE ce qu'il ne sait pas
 * juger »). Les deux sites du dépôt qui avaient cette forme sont convertis par
 * #22029 ; le jour où un troisième apparaît, c'est la relecture de la PR qui
 * l'attrape, pas ce balayage.
 */
export function verdictDeFabrique(corps: string): VerdictDouble {
  // L'ORDRE compte, et c'est une mutation de ce lot qui l'a montré : tester
  // d'abord `limiterModuleDouble` rendait `conforme` AVANT de regarder la
  // table, si bien qu'une réénumération passée par le point d'extension
  // `module:` restait invisible. Un cliquet qui reconnaît une forme CONFORME
  // avant de chercher le DÉFAUT se laisse contourner par sa propre échappatoire.
  if (/SOCKET_RATE_LIMITS\s*:\s*\{/.test(corps)) return 'table-reenumeree';
  // Le VRAI limiteur, instancié depuis `requireActual`, est la forme la plus
  // fidèle qui existe : elle ne modélise rien, elle EST le limiteur. Elle nomme
  // pourtant les deux fabriques — pour leur faire rendre le même objet partagé
  // — donc l'exemption est explicite, et bornée à `new …SocketRateLimiter()`.
  if (/new\s+[A-Za-z_][A-Za-z0-9_.]*\.SocketRateLimiter\s*\(/.test(corps)) return 'conforme';
  // Le second volet nomme les deux FABRIQUES, pas la méthode `checkLimit` : un
  // premier jet cherchait `checkLimit:` et accusait les quatre suites de #22036,
  // qui exposent un `checkLimit` ESPIONNÉ par le point d'extension `instance:`.
  // Surcharger UN membre d'une instance dérivée n'est pas la réénumérer — seul
  // un objet qui se SUBSTITUE à l'instance l'est, et cela se voit à ce que la
  // fabrique nomme elle-même `getSocketRateLimiter` ou `SocketRateLimiter`,
  // que `limiterModuleDouble` pose à sa place.
  if (/(?<![A-Za-z0-9_])(?:getSocketRateLimiter|SocketRateLimiter)\s*:/.test(corps)) {
    return 'instance-reenumeree';
  }
  return 'conforme';
}

/** Les sites qui réénumèrent — l'inventaire que le cliquet exige VIDE. */
export function doublesQuiReenumerent(racine: string): readonly SiteDouble[] {
  return balayerDoublesDuLimiteur(racine).filter((s) => s.verdict !== 'conforme');
}

/**
 * Les méthodes PUBLIQUES de `SocketRateLimiter`, lues dans sa source.
 *
 * Le double DÉRIVE sa surface d'ici plutôt que de la fixer : c'est la seule
 * façon qu'une huitième méthode ne manque pas en silence. Mesuré en écrivant ce
 * balayage — la « forme complète » de #22036 en portait six sur sept
 * (`getTrackedCount` manquait, sans appelant de production, donc piège armé et
 * non panne).
 */
export function methodesPubliquesDuLimiteur(cheminDuModule: string): readonly string[] {
  const source = readFileSync(cheminDuModule, 'utf8');
  const debut = source.indexOf('export class SocketRateLimiter');
  if (debut < 0) throw new Error('classe SocketRateLimiter introuvable — le balayage regarde le mauvais fichier');
  // Borné à la ligne `}` de colonne 0 qui FERME la classe : sans elle, le
  // balayage lit les fonctions de module qui la suivent et compte `if` parmi
  // les méthodes (mesuré en écrivant ce fichier).
  const apres = source.slice(debut);
  const fin = apres.search(/^\}/m);
  const corps = fin < 0 ? apres : apres.slice(0, fin);
  const MOTS_DE_CONTROLE = new Set(['constructor', 'if', 'for', 'while', 'switch', 'catch', 'return']);
  const noms = new Set<string>();
  for (const m of corps.matchAll(/^ {2}(?!private |static |\/)(?:public )?(?:async )?([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/gm)) {
    if (!MOTS_DE_CONTROLE.has(m[1])) noms.add(m[1]);
  }
  return [...noms].sort();
}
