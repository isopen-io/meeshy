/**
 * LE BALAYAGE DES DÉPENDANCES DE LIMITEUR SOCKET (#22161).
 *
 * ## Ce que ce module a appris en se trompant
 *
 * Sa première rédaction affirmait : « contre un champ déclaré complet, `tsc`
 * exige les sept méthodes, et un double partiel ne passe que par un CAST ».
 * **Mesuré FAUX**, et à l'envers de ce qui compte.
 *
 * `SocketRateLimiter` porte quatre membres PRIVÉS (`limits`, `cleanupInterval`,
 * `localKey`, `cleanup`). Son type est donc NOMINAL : aucun objet littéral ne
 * le satisfait, **même complet sur les sept méthodes publiques**. Déclarer la
 * classe EXIGE la vraie instance :
 *
 * ```
 * TS2739: Type '{ checkLimit; spend; giveBack; getRateLimitInfo; reset; destroy;
 *   getTrackedCount; }' is missing the following properties from type
 *   'SocketRateLimiter': limits, cleanupInterval, localKey, cleanup
 * ```
 *
 * Un `Pick<SocketRateLimiter, …>` est au contraire STRUCTUREL, et la bivariance
 * des méthodes autorise son habitant à ignorer `config` :
 *
 * ```ts
 * const muet: Pick<SocketRateLimiter, 'spend'> = {
 *   spend: async () => ({ allowed: true, window: 0, resetInMs: 0, clusterCounted: false }),
 * };            // tsc VERT — un limiteur qui autorise TOUT SEAU, sans cast
 * ```
 *
 * > **Un port étroit n'est pas toujours plus fort qu'une surface large.** Quand
 * > le type large est NOMINAL, le déclarer INTERDIT tout double écrit à la
 * > main ; le narrower échange cette interdiction contre une liste de méthodes.
 * > Le narrowing est un resserrement de CONTRAT et un relâchement de GARDE, et
 * > seul le second compte sur un seau de débit.
 *
 * ## Les deux régimes du dépôt, et pourquoi ils coexistent
 *
 * | régime | qui | ce qu'il permet | pourquoi |
 * |---|---|---|---|
 * | **NOMINAL** — la classe | `checkSocketRateLimit` et ses deux relais de passage | la vraie instance SEULE | ces sites ne pilotent aucun refus : ils passent le limiteur, point |
 * | **STRUCTUREL** — `Pick<…,'checkLimit'>`, `CaptureRateLimiter` | les dix surfaces d'appel, la capture | un double écrit à la main | leurs suites PILOTENT le refus (`mockResolvedValueOnce(false)`), ce que la classe nominale interdirait |
 *
 * Les deux sont des DÉCISIONS. Ce balayage ne les arbitre pas : il gèle lequel
 * s'applique où, pour qu'un lot qui « nettoie » un site nominal en port
 * structurel — exactement ce que la première rédaction de ce module a fait —
 * soit obligé de le dire.
 *
 * ## Ce qu'il PUBLIE au lieu de juger, et pourquoi `indécidable` ROUGIT
 *
 * Un type qu'il ne sait pas résoudre est `indécidable`. Pour la règle du gel,
 * **un `indécidable` silencieux serait indistinguable d'un vert** : il rougit
 * donc, avec son inventaire propre. C'est la correction du défaut que son
 * premier jet portait — publier sans faire rougir laissait sept formes
 * d'élargissement (`SocketRateLimiter & {…}`, `interface X extends …`,
 * `InstanceType<typeof …>`, une union, une intersection, un alias non exporté,
 * un `Pick` à `keyof`) passer la règle en silence.
 *
 * @module socket-limiter-dependency-port-sweep
 */
import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve as resolvePath } from 'node:path';

/**
 * Un champ de dépendance de limiteur se reconnaît à son NOM, et la déclaration
 * peut tenir sur une ligne de type littéral (`type M = { readonly rateLimiter: X }`)
 * autant que sur une ligne à elle. Le motif n'est donc PAS ancré en début de
 * ligne — son premier jet l'était, et rendait invisible tout champ écrit dans
 * un type littéral d'une seule ligne.
 */
const CHAMP_DE_LIMITEUR = /(?:^|[{;,])\s*(?:readonly\s+)?(rateLimiter|limiter)\s*\??\s*:\s*/g;

/**
 * Le type se lit par ÉQUILIBRAGE des chevrons, pas par `[^;,}]+` : la rédaction
 * d'avant tronquait `Pick<SocketRateLimiter, 'checkLimit'>` à sa virgule, donc
 * publiait `indécidable` les dix sites les plus conformes du dépôt. Un
 * discriminant qui coupe son entrée juge une autre entrée que la sienne.
 */
export function litTypeDuChamp(ligne: string, depuis: number): string {
  let profondeur = 0;
  let i = depuis;
  for (; i < ligne.length; i += 1) {
    const c = ligne[i];
    if (c === '<' || c === '(' || c === '[') profondeur += 1;
    else if (c === '>' || c === ')' || c === ']') profondeur -= 1;
    else if (profondeur === 0 && (c === ';' || c === ',' || c === '}')) break;
  }
  return ligne.slice(depuis, i).trim();
}

/**
 * LA PORTÉE, et elle est une AFFIRMATION comme les autres. Le dépôt porte DEUX
 * classes de limiteur : `SocketRateLimiter` (ce module) et le `RateLimiter`
 * REST (`utils/rate-limiter.ts`). Cinq handlers déclarent `limiter: RateLimiter`
 * — sans rapport. La rédaction d'avant les publiait `indécidable`, donc les
 * faisait rougir une règle qui ne les concerne pas.
 *
 * Un champ est DANS la portée si son type nomme `SocketRateLimiter`, ou si
 * l'alias qu'il nomme se résout sur les types PROPRES de ce module
 * (`RateLimitConfig`, `RateLimitSpend`) — ce qui est exactement ce qui
 * distingue un port du limiteur socket d'un port d'autre chose.
 */
const TYPES_PROPRES = /SocketRateLimiter|RateLimitConfig|RateLimitSpend/;

export function dansLaPortee(type: string, alias: Map<string, string | null>): boolean {
  if (TYPES_PROPRES.test(type)) return true;
  const corps = alias.get(type.trim());
  return typeof corps === 'string' && TYPES_PROPRES.test(corps);
}

/**
 * La surface NOMINALE : la classe, sous toutes les orthographes qui la
 * désignent exactement.
 */
const SURFACE_NOMINALE = new Set([
  'SocketRateLimiter',
  'ReturnType<typeof getSocketRateLimiter>',
  'InstanceType<typeof SocketRateLimiter>',
]);

/**
 * Un `Pick` n'est STRUCTUREL de façon décidable que si son second argument
 * n'est QUE des littéraux séparés par `|`. `Pick<SocketRateLimiter, 'spend' |
 * keyof SocketRateLimiter>` était certifié `étroit ["spend"]` par le premier
 * jet, qui extrayait les littéraux et ignorait le reste — la forme exacte du
 * piège du cycle 239 (reconnaître la forme conforme AVANT de chercher le
 * défaut).
 */
const PICK_DU_LIMITEUR = /^Pick<\s*SocketRateLimiter\s*,\s*(.+?)\s*>$/;
const QUE_DES_LITTERAUX = /^'[^']+'(?:\s*\|\s*'[^']+')*$/;

/** Une valeur relayée (`this.x`, `deps.x`) n'est pas une DÉCLARATION de type. */
const VALEUR_EST_UN_TYPE = /^(?:[A-Z]\w*|Pick<|ReturnType<|InstanceType<)/;

export type VerdictDePort = 'nominal' | 'structurel' | 'indécidable';

export type SiteDePort = {
  readonly fichier: string;
  readonly ligne: number;
  readonly champ: string;
  readonly type: string;
  readonly verdict: VerdictDePort;
  readonly methodes?: readonly string[];
};

export type SiteDeDoubleNonTypé = {
  readonly fichier: string;
  readonly ligne: number;
  readonly raison: 'cast-du-champ' | 'cast-de-l-objet';
  readonly derivé: boolean;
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

export const estUnTest = (chemin: string): boolean =>
  chemin.includes('__tests__') || chemin.endsWith('.test.ts') || chemin.endsWith('.spec.ts');

/** Une ligne dont le contenu utile est un commentaire ne DÉCLARE rien. */
const EN_COMMENTAIRE = /^\s*(?:\/\/|\*|\/\*)/;

/**
 * Les alias de port, résolus depuis la PRODUCTION seule.
 *
 * Deux corrections de son premier jet, toutes deux mesurées :
 * - il lisait aussi les fichiers de TEST, si bien qu'un `export type
 *   …RateLimiter` déclaré dans un harnais pouvait certifier `structurel` une
 *   déclaration de production ;
 * - sa carte était PLATE et globale, dernier fichier gagnant, donc le verdict
 *   dépendait de l'ordre de `readdirSync` — deux machines, deux verdicts. Un
 *   nom vu DEUX FOIS avec des corps différents est désormais AMBIGU, donc
 *   `indécidable`.
 */
export function collecterAliasDePort(fichiers: readonly string[]): Map<string, string | null> {
  const alias = new Map<string, string | null>();
  for (const fichier of fichiers) {
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    for (const m of source.matchAll(/export (?:type|interface) (\w*(?:RateLimiter|BudgetLimiter))\s*(=|extends)?\s*/g)) {
      const nom = m[1];
      const apres = (m.index ?? 0) + m[0].length;
      // Une interface qui ÉTEND quoi que ce soit n'est pas résoluble ici.
      const corps = m[2] === 'extends' ? null : litCorps(source, apres);
      const connu = alias.get(nom);
      if (alias.has(nom) && connu !== corps) {
        alias.set(nom, null);
        continue;
      }
      alias.set(nom, corps);
    }
  }
  return alias;
}

function litCorps(source: string, apres: number): string | null {
  if (source[apres] !== '{') {
    const fin = source.indexOf(';', apres);
    return fin === -1 ? null : source.slice(apres, fin).trim();
  }
  let profondeur = 0;
  let i = apres;
  while (i < source.length) {
    if (source[i] === '{') profondeur += 1;
    else if (source[i] === '}') {
      profondeur -= 1;
      if (profondeur === 0) return source.slice(apres, i + 1);
    }
    i += 1;
  }
  return null;
}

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

export function classerType(
  type: string,
  alias: Map<string, string | null>,
  vus = new Set<string>()
): { verdict: VerdictDePort; methodes?: readonly string[] } {
  const nu = type.trim();
  if (SURFACE_NOMINALE.has(nu)) return { verdict: 'nominal' };

  const pick = PICK_DU_LIMITEUR.exec(nu);
  if (pick) {
    if (!QUE_DES_LITTERAUX.test(pick[1])) return { verdict: 'indécidable' };
    return { verdict: 'structurel', methodes: [...pick[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) };
  }

  if (alias.has(nu) && !vus.has(nu)) {
    vus.add(nu);
    const corps = alias.get(nu);
    if (corps === null || corps === undefined) return { verdict: 'indécidable' };
    if (corps.startsWith('{')) {
      // Un corps qui MENTIONNE la classe l'expose peut-être derrière un membre
      // (`{ readonly inner: SocketRateLimiter }`) : indécidable, jamais étroit.
      if (corps.includes('SocketRateLimiter')) return { verdict: 'indécidable' };
      const methodes = membresDuCorps(corps);
      return methodes.length > 0 ? { verdict: 'structurel', methodes } : { verdict: 'indécidable' };
    }
    return classerType(corps, alias, vus);
  }

  return { verdict: 'indécidable' };
}

/** Les dépendances de limiteur DÉCLARÉES par la production, avec leur verdict. */
export function balayerPortsDeDependance(racine: string): readonly SiteDePort[] {
  const fichiers = collecterSourcesTs(racine);
  const alias = collecterAliasDePort(fichiers.filter((f) => !estUnTest(f)));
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
      if (EN_COMMENTAIRE.test(ligne)) return;
      for (const m of ligne.matchAll(CHAMP_DE_LIMITEUR)) {
        const type = litTypeDuChamp(ligne, (m.index ?? 0) + m[0].length);
        if (!VALEUR_EST_UN_TYPE.test(type)) continue;
        if (!dansLaPortee(type, alias)) continue;
        const { verdict, methodes } = classerType(type, alias);
        sites.push({
          fichier: relative(racine, fichier),
          ligne: index + 1,
          champ: m[1],
          type,
          verdict,
          ...(methodes ? { methodes } : {}),
        });
      }
    });
  }
  return sites;
}

export const portsNominaux = (racine: string): readonly SiteDePort[] =>
  balayerPortsDeDependance(racine).filter((s) => s.verdict === 'nominal');

export const portsIndecidables = (racine: string): readonly SiteDePort[] =>
  balayerPortsDeDependance(racine).filter((s) => s.verdict === 'indécidable');

const HELPERS_DERIVES = /limiterInstanceDouble|limiterModuleDouble|limiterSpendPortFrom/;

/**
 * Les doubles de limiteur dont le CAST annule la garantie de type — qu'il soit
 * posé sur le champ ou, le cas DOMINANT de ces suites, sur l'objet de
 * dépendances ENTIER, plusieurs lignes plus bas.
 *
 * Son premier jet ne regardait que la ligne du champ, sans virgule
 * intermédiaire : il attrapait une forme sur quatre, et laissait passer
 * exactement le motif que les harnais emploient (`const deps = { … } as unknown
 * as CallClientReportDeps`). Il conflatait de plus le limiteur REST (`class
 * RateLimiter`), dont un cast légitime l'aurait fait rougir sans porte.
 *
 * Quand la garantie est annulée, le double doit venir d'un helper DÉRIVÉ : c'est
 * la seule forme qui ne peut pas réénumérer une surface périmée.
 */
export function doublesNonTypés(racine: string): readonly SiteDeDoubleNonTypé[] {
  const sites: SiteDeDoubleNonTypé[] = [];
  for (const fichier of collecterSourcesTs(racine)) {
    if (!estUnTest(fichier)) continue;
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    for (const m of source.matchAll(/(?:^|[{,\s])(rateLimiter|limiter)\s*:\s*(?=[{a-zA-Z])/g)) {
      const debutValeur = (m.index ?? 0) + m[0].length;
      const ligne = source.slice(0, debutValeur).split('\n').length;
      const castChamp = castApres(source, debutValeur);
      const englobant = objetEnglobant(source, debutValeur);
      const castObjet = englobant === null ? null : castApres(source, englobant);
      if (castChamp === null && castObjet === null) continue;
      const valeur = source.slice(debutValeur, englobant ?? debutValeur + 200);
      sites.push({
        fichier: relative(racine, fichier),
        ligne,
        raison: castChamp !== null ? 'cast-du-champ' : 'cast-de-l-objet',
        derivé: HELPERS_DERIVES.test(valeur),
      });
    }
  }
  return sites;
}

/** La fin de la valeur du champ, puis la fin de l'objet qui la contient. */
function objetEnglobant(source: string, depuis: number): number | null {
  let profondeur = 0;
  for (let i = depuis; i < source.length; i += 1) {
    const c = source[i];
    if (c === '{' || c === '(' || c === '[') profondeur += 1;
    else if (c === ')' || c === ']') profondeur -= 1;
    else if (c === '}') {
      if (profondeur === 0) return i + 1;
      profondeur -= 1;
    }
  }
  return null;
}

function castApres(source: string, index: number): string | null {
  const suite = source.slice(index);
  const fin = /^[^,;\n]*?\bas\s+(never|any|unknown|SocketRateLimiter)\b/.exec(suite);
  if (fin) return fin[1];
  const apresObjet = /^\s*\}?\s*as\s+(\w+)/.exec(suite);
  return apresObjet ? apresObjet[1] : null;
}
