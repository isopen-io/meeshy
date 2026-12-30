/**
 * Le BALAYAGE de #4642 : tout appelant de la descente de CADRAGE charge les
 * QUATRE colonnes du Prisme.
 *
 * ## Pourquoi il part de la DONNÉE et non du nom du helper
 *
 * `AuthService.resendVerificationEmail` appelait `recipientLanguage(user, 'fr')`
 * — la SSOT, importée, correctement appelée — sur un `user` projeté par
 *
 * ```ts
 * select: { id: true, email: true, …, systemLanguage: true, emailVerifiedAt: true }
 * ```
 *
 * Les trois autres rangs arrivaient `undefined`, donc « non réglés », donc tout
 * lecteur dont la langue applicative vit dans `regionalLanguage` (ou dans la
 * seule `deviceLocale`, rang 4) recevait son e-mail de vérification en `'fr'`.
 *
 * **Un `grep recipientLanguage` rend ce site CONFORME.** Un site converti à
 * moitié — l'appel adopté, la projection gardée — est indiscernable d'un site
 * conforme par tout balayage qui cherche le NOM. C'est la leçon 261 dans sa
 * forme la plus chère (une énumération porte deux affirmations, et seule la
 * première est vérifiable) et la leçon 276 mot pour mot : *c'est la projection
 * trop étroite, pas l'appel manquant, qui rend une descente impossible en aval
 * sans qu'aucun témoin ne rougisse*.
 *
 * Ce balayage part donc de chaque APPEL, remonte son premier argument jusqu'à
 * la REQUÊTE qui l'a chargé, et lit les colonnes de cette requête. Il porte sur
 * le COUPLE `select` / appel, jamais sur l'un des deux.
 *
 * ## Ce que « remonter jusqu'à la requête » sait suivre
 *
 * | forme | exemple du dépôt |
 * |---|---|
 * | liaison directe | `const user = await this.prisma.user.findUnique({ select })`, ou `tx.user…` dans une transaction |
 * | lecture rejouée | `const users = await readAgain(() => this.prisma.user.findMany({ select }), …)` |
 * | absence de `select` | `findUnique({ where })` — Prisma rend TOUS les scalaires ⇒ complet |
 * | itération | `for (const user of users)`, `users.map(deliverTo)`, `mapFanOut(users, (user) => …)` |
 * | relation | `const user = resetToken.user` avec `include: { user: { select } } }` |
 * | étalement | `...RECIPIENT_LANG_SELECT`, `...this.LANG_SELECT` |
 * | projection nommée | `select: this.LANG_SELECT` |
 * | paramètre de fonction LOCALE | `envoyer(user, …)` — résolu par ses appels |
 * | RESTE de destructuration | `const { password, ...user } = account` — remonte à `account` |
 *
 * Un étalement se résout sur sa DÉFINITION — dans le fichier, ou chez le voisin
 * importé à un saut. Reconnaître le seul nom `RECIPIENT_LANG_SELECT` comme
 * valant quatre colonnes referait le piège du helper un cran plus bas : ce
 * serait de nouveau un NOM qui atteste, et une jumelle privée qui perdrait une
 * colonne passerait au vert.
 *
 * ## Ce qu'il ne sait PAS suivre — et ce que ça coûte
 *
 * Une chaîne qu'il ne peut pas remonter rend `non-resolue`, **jamais
 * `complete`** : un balayage négatif doit se tromper du côté qui accuse. Un tel
 * site doit donc être EXEMPTÉ explicitement, avec sa raison — c'est le geste
 * qui force la question plutôt que de la laisser tomber dans un silence.
 * `EXEMPTIONS` porte les cas du dépôt.
 *
 * Deux limites de mécanique, dites avec leur conséquence :
 *
 * - **L'équilibrage des délimiteurs ignore les littéraux de regex.** Les
 *   chaînes et les commentaires sont neutralisés (§ `squelette`), pas les
 *   `/…/`. Une accolade non appariée dans une regex allongerait une tranche
 *   lue : la résolution échouerait, donc rendrait `non-resolue` — du côté qui
 *   accuse.
 * - **La résolution est bornée à six sauts.** Au-delà, `non-resolue`.
 *
 * @see utils/recipient-language.ts — la SSOT dont ce balayage garde les appelants.
 */
import { existsSync, readFileSync } from 'fs';
import { dirname, join, relative } from 'path';

import { isHandWrittenSource, walk } from './helpers/file-size-sweep';

/** Les quatre rangs du Prisme, dans l'ordre — la forme de `RECIPIENT_LANG_SELECT`. */
export const COLONNES_DU_PRISME = [
  'systemLanguage',
  'regionalLanguage',
  'customDestinationLanguage',
  'deviceLocale',
] as const;

/** Les trois portes de `utils/recipient-language.ts`. */
export const HELPERS_DE_CADRAGE = [
  'recipientLanguage',
  'recipientLanguages',
  'recipientDateLocale',
] as const;

/**
 * Les sites LÉGITIMEMENT hors périmètre, avec leur raison.
 *
 * Un site qu'on ne sait pas résoudre n'entre PAS ici sans qu'on ait ouvert sa
 * chaîne : c'est la différence entre une exemption et un trou. Et le balayage
 * prend cette carte en PARAMÈTRE pour que le méta-témoin puisse la retirer et
 * vérifier que l'exemption PORTE quelque chose — une exemption qui ne cache
 * rien se relit comme une décision alors qu'elle n'en est plus une.
 */
export const EXEMPTIONS: Readonly<Record<string, string>> = {
  'utils/recipient-language.ts':
    "la SSOT elle-même : ses appels internes portent sur SES PROPRES paramètres, " +
    "dont la projection appartient à ses appelants — c'est-à-dire à tout ce que " +
    'ce balayage mesure par ailleurs.',
  'services/linkUnfurl/page.ts':
    "l'aperçu d'un lien est une fonction PURE (`composeLinkUnfurl`) dont la source " +
    'arrive en paramètre d’une fonction exportée, appelée depuis la route : la chaîne ' +
    'sort du fichier. Sa requête, `loadLinkUnfurlSource`, vit dans le même fichier et ' +
    'étale `...RECIPIENT_LANG_SELECT` sous `creator` — le témoin de cette exemption ' +
    'le relit dans la source.',
  'services/auth/new-session-email.ts':
    "la requête passe par une dépendance INJECTÉE (`deps.users.findUnique`, #21220), " +
    'pour la testabilité — jamais par un `prisma.user` littéral, le seul motif que ' +
    'ce balayage sait remonter. Son `select` étale bien `...RECIPIENT_LANG_SELECT` ' +
    "(vérifié à l'œil, à côté de `email`/`username`) ; le témoin de cette exemption " +
    'le relit dans la source.',
};

export type VerdictDeProjection = 'complete' | 'etroite' | 'non-resolue';

/** Un appel de cadrage, et ce que la requête qui l'alimente charge vraiment. */
export type AppelDeCadrage = {
  /** Chemin relatif à la racine balayée. */
  readonly fichier: string;
  readonly helper: string;
  /** Le premier argument, tel qu'il est écrit. */
  readonly receveur: string;
  readonly verdict: VerdictDeProjection;
  /** Les colonnes du Prisme que la projection porte, dans l'ordre des rangs. */
  readonly colonnes: readonly string[];
  /** Les colonnes qui manquent — vide quand `verdict` vaut `complete`. */
  readonly manquantes: readonly string[];
  /** Comment la chaîne a été remontée, ou pourquoi elle ne l'a pas été. */
  readonly trace: string;
};

const CHAINES_OU_COMMENTAIRES =
  /("(?:\\.|[^"\\])*")|('(?:\\.|[^'\\])*')|(`(?:\\.|[^`\\])*`)|(\/\*[\s\S]*?\*\/)|(\/\/[^\n]*)/g;

/**
 * Le SQUELETTE d'un source : chaînes et commentaires vidés, sauts de ligne et
 * longueurs préservés.
 *
 * Vider les chaînes n'est pas une précaution de plus : c'est ce qui rend
 * l'appariement des délimiteurs fiable. Une accolade dans un message d'erreur
 * — `'Unexpected }'` — décalerait toutes les tranches lues après elle. Les
 * INDEX restent ceux du fichier, donc une position trouvée ici nomme la même
 * ligne que dans la source.
 */
export const squelette = (source: string): string =>
  source.replace(CHAINES_OU_COMMENTAIRES, (m) => m.replace(/[^\n]/g, ' '));

const OUVRANTS = '({[';
const FERMANTS = ')}]';

/** L'index du délimiteur fermant apparié à l'ouvrant posé en `debut`. */
const finDuBloc = (source: string, debut: number): number => {
  let profondeur = 0;
  for (let i = debut; i < source.length; i += 1) {
    const c = source[i] as string;
    if (OUVRANTS.includes(c)) profondeur += 1;
    else if (FERMANTS.includes(c)) {
      profondeur -= 1;
      if (profondeur === 0) return i;
    }
  }
  return source.length;
};

/** Les tranches de premier niveau d'une liste séparée par des virgules. */
const partiesDe = (texte: string): readonly string[] => {
  const parties: string[] = [];
  let profondeur = 0;
  let debut = 0;
  for (let i = 0; i < texte.length; i += 1) {
    const c = texte[i] as string;
    if (OUVRANTS.includes(c) || c === '<') profondeur += 1;
    else if (FERMANTS.includes(c) || c === '>') profondeur -= 1;
    else if (c === ',' && profondeur === 0) {
      parties.push(texte.slice(debut, i));
      debut = i + 1;
    }
  }
  parties.push(texte.slice(debut));
  return parties.map((p) => p.trim()).filter((p) => p.length > 0);
};

/** Le texte de la valeur portée par `cle` au PREMIER niveau d'un objet. */
const valeurDeCle = (corps: string, cle: string): string | undefined => {
  const jeton = new RegExp(`(^|[^\\w$.])${cle}\\s*:`, 'g');
  let trouve: RegExpExecArray | null;
  while ((trouve = jeton.exec(corps)) !== null) {
    const avant = corps.slice(0, trouve.index + trouve[0].length);
    let profondeur = 0;
    for (const c of avant) {
      if (OUVRANTS.includes(c)) profondeur += 1;
      else if (FERMANTS.includes(c)) profondeur -= 1;
    }
    if (profondeur !== 1) continue;
    const reste = corps.slice(trouve.index + trouve[0].length);
    const decalage = reste.length - reste.trimStart().length;
    const valeur = reste.slice(decalage);
    if (OUVRANTS.includes(valeur[0] as string)) {
      return valeur.slice(0, finDuBloc(valeur, 0) + 1);
    }
    return (partiesDe(valeur)[0] ?? '').replace(/[}\])].*$/s, '').trim();
  }
  return undefined;
};

/** Les clés et les étalements de PREMIER niveau d'un objet littéral. */
const clesEtEtalements = (corps: string): { cles: string[]; etalements: string[] } => {
  const cles: string[] = [];
  const etalements: string[] = [];
  let profondeur = 0;
  const jetons = /([A-Za-z_$][\w$]*)\s*:|\.\.\.\s*((?:this\.)?[A-Za-z_$][\w$]*)|[({[)}\]]/g;
  let trouve: RegExpExecArray | null;
  while ((trouve = jetons.exec(corps)) !== null) {
    const jeton = trouve[0];
    if (OUVRANTS.includes(jeton)) profondeur += 1;
    else if (FERMANTS.includes(jeton)) profondeur -= 1;
    else if (profondeur === 1) {
      if (trouve[1] !== undefined) cles.push(trouve[1]);
      if (trouve[2] !== undefined) etalements.push(trouve[2]);
    }
  }
  return { cles, etalements };
};

const IMPORT_RELATIF = /\bfrom\s*['"](\.[^'"]*)['"]/g;

const resoudreVoisin = (fichier: string, specificateur: string): string | undefined => {
  const base = join(dirname(fichier), specificateur);
  const candidats = base.endsWith('.js')
    ? [`${base.slice(0, -3)}.ts`]
    : [`${base}.ts`, join(base, 'index.ts')];
  return candidats.find((candidat) => existsSync(candidat));
};

type Contexte = {
  readonly fichier: string;
  readonly source: string;
  /** Le source BRUT — seuls les imports s'y relisent, pour trouver un voisin. */
  readonly brut: string;
};

/** L'objet littéral que porte `nom`, dans ce fichier ou chez un voisin importé. */
const objetLitteralNomme = (ctx: Contexte, nom: string): string | undefined => {
  const nu = nom.replace(/^this\./, '');
  const declaration = new RegExp(`\\b${nu}\\s*(?::[^=;]*)?=\\s*\\{`);
  const ici = declaration.exec(ctx.source);
  if (ici !== null) {
    const ouvrant = ici.index + ici[0].length - 1;
    return ctx.source.slice(ouvrant, finDuBloc(ctx.source, ouvrant) + 1);
  }
  for (const specificateur of [...ctx.brut.matchAll(IMPORT_RELATIF)].map((m) => m[1] as string)) {
    const voisin = resoudreVoisin(ctx.fichier, specificateur);
    if (voisin === undefined) continue;
    const source = squelette(readFileSync(voisin, 'utf8'));
    const trouve = declaration.exec(source);
    if (trouve === null) continue;
    const ouvrant = trouve.index + trouve[0].length - 1;
    return source.slice(ouvrant, finDuBloc(source, ouvrant) + 1);
  }
  return undefined;
};

/** Les colonnes du Prisme qu'une PROJECTION porte, étalements résolus. */
const colonnesDuneProjection = (
  ctx: Contexte,
  projection: string,
  profondeur: number,
): readonly string[] => {
  if (profondeur > 6) return [];
  const { cles, etalements } = clesEtEtalements(projection);
  const vues = new Set(cles);
  for (const etalement of etalements) {
    const objet = objetLitteralNomme(ctx, etalement);
    if (objet === undefined) continue;
    for (const c of colonnesDuneProjection(ctx, objet, profondeur + 1)) vues.add(c);
  }
  return COLONNES_DU_PRISME.filter((c) => vues.has(c));
};

type Resolution =
  | { readonly ok: true; readonly colonnes: readonly string[]; readonly trace: string }
  | { readonly ok: false; readonly trace: string };

/** Toutes les colonnes : une lecture sans `select` rend TOUS les scalaires. */
const TOUTES: Resolution = {
  ok: true,
  colonnes: COLONNES_DU_PRISME,
  trace: 'aucun select — Prisma rend tous les scalaires',
};

/**
 * Les colonnes qu'une requête Prisma charge au bout de `chemin`, `chemin` étant
 * la suite de relations traversées depuis la ligne (`['user']` pour un
 * `resetToken.user`).
 */
const colonnesAuChemin = (
  ctx: Contexte,
  options: string,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  const select = valeurDeCle(options, 'select');
  const include = valeurDeCle(options, 'include');
  if (chemin.length === 0) {
    if (select === undefined) return TOUTES;
    const projection = select.startsWith('{') ? select : objetLitteralNomme(ctx, select);
    if (projection === undefined) return { ok: false, trace: `select non résolu : ${select}` };
    return {
      ok: true,
      colonnes: colonnesDuneProjection(ctx, projection, profondeur),
      trace: 'select de la requête',
    };
  }
  const [tete, ...reste] = chemin;
  const relation =
    (include !== undefined ? valeurDeCle(include, tete as string) : undefined) ??
    (select !== undefined ? valeurDeCle(select, tete as string) : undefined);
  if (relation === undefined) return { ok: false, trace: `relation \`${tete}\` absente du select` };
  if (!relation.startsWith('{')) return TOUTES;
  return colonnesAuChemin(ctx, relation, reste, profondeur + 1);
};

type Fonction = {
  readonly nom: string;
  readonly params: string;
  readonly debutCorps: number;
  readonly finCorps: number;
};

const DECLARATIONS: readonly RegExp[] = [
  /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]*)?=\s*(?:async\s*)?\(/g,
  /^[ \t]*(?:private|public|protected)\s+(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/gm,
];

/** L'expression initiale d'une liaison `const X = …`, sans son `await`. */
const initialiseurApres = (source: string, depuis: number): string => {
  let profondeur = 0;
  for (let i = depuis; i < source.length; i += 1) {
    const c = source[i] as string;
    if (OUVRANTS.includes(c)) profondeur += 1;
    else if (FERMANTS.includes(c)) profondeur -= 1;
    else if (c === ';' && profondeur === 0) return source.slice(depuis, i).trim();
  }
  return source.slice(depuis).trim();
};

/**
 * Le CORPS d'une fonction, à partir de la parenthèse fermante de ses
 * paramètres. Rend `undefined` quand ce qui suit n'est pas un corps : sans
 * cette borne, `const x = (a || b);` passerait pour une fonction dont le corps
 * commence à la PROCHAINE accolade du fichier — une portée fantôme qui
 * engloberait tout ce qui suit.
 *
 * Les deux formes d'un corps sont prises, et la seconde n'est pas un détail :
 * une flèche à corps CONCIS (`const f = (u) => recipientLanguage(u, 'fr')`) est
 * une portée aussi réelle qu'une autre, et ne pas en faire une rendait son
 * paramètre introuvable — donc `non-resolue` là où la chaîne se remonte.
 */
const corpsApres = (source: string, fermante: number): { debut: number; fin: number } | undefined => {
  const suite = /^(\s*(?::[^;{=]*)?)(=>)?\s*/.exec(source.slice(fermante + 1));
  if (suite === null) return undefined;
  const debut = fermante + 1 + suite[0].length;
  if (source[debut] === '{') return { debut, fin: finDuBloc(source, debut) };
  if (suite[2] === undefined) return undefined;
  return { debut, fin: debut + initialiseurApres(source, debut).length };
};

const fonctionsDe = (source: string): readonly Fonction[] =>
  DECLARATIONS.flatMap((motif) => {
    const trouvees: Fonction[] = [];
    const balayage = new RegExp(motif.source, motif.flags);
    let trouve: RegExpExecArray | null;
    while ((trouve = balayage.exec(source)) !== null) {
      const ouvrante = trouve.index + trouve[0].length - 1;
      const fermante = finDuBloc(source, ouvrante);
      const corps = corpsApres(source, fermante);
      if (corps === undefined) continue;
      trouvees.push({
        nom: trouve[1] as string,
        params: source.slice(ouvrante + 1, fermante),
        debutCorps: corps.debut,
        finCorps: corps.fin,
      });
    }
    return trouvees;
  });

/** La dernière occurrence de `motif` dans la tranche `[depuis, avant[`. */
const derniereEntre = (
  source: string,
  motif: RegExp,
  depuis: number,
  avant: number,
): RegExpExecArray | undefined => {
  const balayage = new RegExp(motif.source, motif.flags.includes('g') ? motif.flags : `${motif.flags}g`);
  let dernier: RegExpExecArray | undefined;
  let trouve: RegExpExecArray | null;
  while ((trouve = balayage.exec(source)) !== null) {
    if (trouve.index >= avant) break;
    if (trouve.index >= depuis) dernier = trouve;
  }
  return dernier;
};

/**
 * Les PORTÉES qui contiennent `index`, de la plus interne à la plus externe,
 * la dernière étant le module.
 *
 * Chercher la liaison d'un identifiant « la dernière avant l'appel » sans
 * portée est faux et le dépôt en a donné le cas : un service portait un
 * `const user = …` dans une méthode ET un appel de cadrage dans une AUTRE,
 * quatre cents lignes plus bas. Le balayage y résolvait la projection d'une
 * méthode voisine — un verdict crédible, rendu sur la mauvaise requête.
 */
const porteesDe = (source: string, index: number): readonly (Fonction | undefined)[] => [
  ...fonctionsDe(source)
    .filter((f) => f.debutCorps <= index && index <= f.finCorps)
    .sort((a, b) => b.debutCorps - a.debutCorps),
  undefined,
];

const PIRE: Readonly<Record<VerdictDeProjection, number>> = {
  complete: 0,
  etroite: 1,
  'non-resolue': 2,
};

const verdictDe = (resolution: Resolution): VerdictDeProjection =>
  !resolution.ok
    ? 'non-resolue'
    : COLONNES_DU_PRISME.every((c) => resolution.colonnes.includes(c))
      ? 'complete'
      : 'etroite';

/** Les méthodes de tableau dont le rappel reçoit un ÉLÉMENT, inchangé. */
const METHODES_DE_TABLEAU = ['map', 'filter', 'forEach', 'flatMap', 'find', 'some', 'every'] as const;

/** Les noms liés par un motif de destructuration de tableau, rang par rang. */
const nomsDuTableau = (motif: string): readonly string[] =>
  motif.split(',').map((nom) => nom.trim().replace(/^\.\.\./, '').replace(/\s*=.*$/s, ''));

/** La dernière destructuration `Promise.all` de la tranche qui LIE `ident`. */
const dernierParalleleLiant = (
  source: string,
  motif: RegExp,
  ident: string,
  depuis: number,
  avant: number,
): RegExpExecArray | undefined => {
  const balayage = new RegExp(motif.source, motif.flags);
  let dernier: RegExpExecArray | undefined;
  let trouve: RegExpExecArray | null;
  while ((trouve = balayage.exec(source)) !== null) {
    if (trouve.index >= avant) break;
    if (trouve.index >= depuis && nomsDuTableau(trouve[1] as string).includes(ident)) dernier = trouve;
  }
  return dernier;
};

/** Le dernier rappel de tableau de la tranche dont le CORPS contient `avant`. */
const dernierRappelEnglobant = (
  source: string,
  motif: RegExp,
  depuis: number,
  avant: number,
): RegExpExecArray | undefined => {
  const balayage = new RegExp(motif.source, motif.flags);
  let dernier: RegExpExecArray | undefined;
  let trouve: RegExpExecArray | null;
  while ((trouve = balayage.exec(source)) !== null) {
    if (trouve.index >= avant) break;
    if (trouve.index < depuis) continue;
    const ouvrante = source.indexOf('(', trouve.index);
    if (finDuBloc(source, ouvrante) > avant) dernier = trouve;
  }
  return dernier;
};

/**
 * La RACINE nommée d'une chaîne d'appels de tableau dont le maillon commence
 * en `point` (le `.` de `.map(`) : `rows.filter(…).map(` → `rows`. Chaque
 * maillon remonté doit être lui-même une méthode de tableau — un `.then(` ou
 * un `.findMany(` changerait la nature de l'élément, et la remontée s'arrête.
 */
const racineDeChaine = (
  source: string,
  point: number,
): { readonly nom: string; readonly index: number } | undefined => {
  let i = point - 1;
  while (i >= 0 && /\s/.test(source[i] as string)) i -= 1;
  if (source[i] === ')') {
    let profondeur = 0;
    for (; i >= 0; i -= 1) {
      const c = source[i] as string;
      if (FERMANTS.includes(c)) profondeur += 1;
      else if (OUVRANTS.includes(c)) {
        profondeur -= 1;
        if (profondeur === 0) break;
      }
    }
    const maillon = /\.\s*([A-Za-z_$][\w$]*)\s*$/.exec(source.slice(0, i));
    if (maillon === null) return undefined;
    if (!(METHODES_DE_TABLEAU as readonly string[]).includes(maillon[1] as string)) return undefined;
    return racineDeChaine(source, maillon.index);
  }
  const nom = /([A-Za-z_$][\w$]*)$/.exec(source.slice(0, i + 1));
  if (nom === null || /\.\s*$/.test(source.slice(0, nom.index))) return undefined;
  return { nom: nom[1] as string, index: nom.index };
};

/** Ce que charge l'élément de `Promise.all([…])` lié à `ident` par son rang. */
const resoudreElementParallele = (
  ctx: Contexte,
  parallele: RegExpExecArray,
  ident: string,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  const rang = nomsDuTableau(parallele[1] as string).indexOf(ident);
  const ouvrant = parallele.index + parallele[0].length - 1;
  const element = partiesDe(ctx.source.slice(ouvrant + 1, finDuBloc(ctx.source, ouvrant)))[rang];
  if (element === undefined) return { ok: false, trace: `\`${ident}\` sans élément au rang ${rang}` };
  return resoudreInitialiseur(ctx, element, parallele.index, chemin, profondeur + 1);
};

/**
 * Remonte `ident` jusqu'à la projection qui l'a chargé, `chemin` portant les
 * relations déjà traversées.
 */
const resoudreIdentifiant = (
  ctx: Contexte,
  ident: string,
  avant: number,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  if (profondeur > 6) return { ok: false, trace: 'chaîne de plus de six sauts' };
  const echappe = ident.replace(/[$]/g, '\\$&');
  const liaisons = new RegExp(`\\b(?:const|let|var)\\s+${echappe}\\s*(?::[^=;]*)?=`, 'g');
  const iterations = new RegExp(
    `\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${echappe}\\s+of\\s+([^)]*)\\)`,
    'g',
  );
  // `const { password, ...user } = account` — un RESTE de destructuration. Le
  // reste conserve TOUTES les propriétés sauf celles nommées avant lui : la
  // chaîne se remonte donc à sa source, et c'est `resoudreReste` qui vérifie
  // qu'aucune colonne du prisme n'a été retirée en chemin (#6676).
  const restes = new RegExp(
    `\\b(?:const|let|var)\\s*\\{([^{}]*?)\\.\\.\\.${echappe}\\s*\\}\\s*=\\s*([^;]+);`,
    'g',
  );

  // `const [a, user] = await Promise.all([q0, q1])` — l'élément lié au rang
  // k est ce que charge la k-ième expression du tableau (#8105).
  const enParallele =
    /\b(?:const|let|var)\s*\[([^\]]*)\]\s*(?::[^=;]*)?=\s*(?:await\s+)?Promise\s*\.\s*all\s*\(\s*\[/g;
  // `rows.filter(…).map((user) => …)` — le paramètre d'un rappel de tableau est
  // un ÉLÉMENT de la racine de la chaîne : `filter`, `find`… gardent la ligne
  // telle qu'elle a été chargée (#8105). Un rappel `async` reçoit le même
  // élément (`Promise.all(rows.map(async (user) => …))`, #16724).
  const rappels = new RegExp(
    `\\.\\s*(?:${METHODES_DE_TABLEAU.join('|')})\\s*\\(\\s*(?:async\\s+)?(?:\\(\\s*${echappe}\\s*(?::[^)]*)?\\)|${echappe})\\s*=>`,
    'g',
  );

  // `mapFanOut(rows, (user) => …)` — la boucle bornée des éventails : même élément,
  // la liste vient en premier argument au lieu de précéder le point (#26466).
  const rappelsBornes = new RegExp(
    `\\bmapFanOut\\s*\\(\\s*([A-Za-z_$][\\w$]*)\\s*,\\s*(?:async\\s+)?(?:\\(\\s*${echappe}\\s*(?::[^)]*)?\\)|${echappe})\\s*=>`,
    'g',
  );

  for (const portee of porteesDe(ctx.source, avant)) {
    const depuis = portee?.debutCorps ?? 0;
    const liaison = derniereEntre(ctx.source, liaisons, depuis, avant);
    const iteration = derniereEntre(ctx.source, iterations, depuis, avant);
    const reste = derniereEntre(ctx.source, restes, depuis, avant);
    const parallele = dernierParalleleLiant(ctx.source, enParallele, ident, depuis, avant);
    const rappel = dernierRappelEnglobant(ctx.source, rappels, depuis, avant);
    const rappelBorne = dernierRappelEnglobant(ctx.source, rappelsBornes, depuis, avant);

    // La forme la plus PROCHE de l'appel gagne : une même portée peut lier deux
    // fois le même nom, et c'est la dernière liaison avant l'appel qui vaut.
    const plusProche = [liaison, iteration, reste, parallele, rappel, rappelBorne]
      .filter((m): m is RegExpExecArray => m !== undefined)
      .sort((a, b) => b.index - a.index)[0];

    if (plusProche !== undefined && plusProche === rappelBorne) {
      return resoudreIdentifiant(ctx, rappelBorne[1] as string, rappelBorne.index, chemin, profondeur + 1);
    }
    if (plusProche !== undefined && plusProche === rappel) {
      const racine = racineDeChaine(ctx.source, rappel.index);
      if (racine === undefined) return { ok: false, trace: 'rappel sur une chaîne sans racine nommée' };
      return resoudreIdentifiant(ctx, racine.nom, racine.index, chemin, profondeur + 1);
    }
    if (plusProche !== undefined && plusProche === parallele) {
      return resoudreElementParallele(ctx, parallele, ident, chemin, profondeur);
    }
    if (plusProche !== undefined && plusProche === liaison) {
      return resoudreLiaison(ctx, liaison, chemin, profondeur);
    }
    if (plusProche !== undefined && plusProche === reste) {
      return resoudreReste(ctx, reste as RegExpExecArray, chemin, profondeur);
    }
    if (iteration !== undefined) {
      const itere = (iteration[1] as string).trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(itere)) return { ok: false, trace: `itération sur ${itere}` };
      return resoudreIdentifiant(ctx, itere, iteration.index, chemin, profondeur + 1);
    }
    if (portee !== undefined && partiesDe(portee.params).some((p) => estLeParametre(p, ident))) {
      return resoudreParametre(ctx, portee, ident, chemin, profondeur);
    }
  }
  return { ok: false, trace: `\`${ident}\` sans liaison ni paramètre` };
};

/**
 * Ce qu'un RESTE de destructuration charge : tout ce que porte sa SOURCE, moins
 * les propriétés nommées avant le `...`.
 *
 * Le sens de la garde impose la précaution : si l'une des colonnes du prisme
 * figure parmi les retirées, la chaîne les a PERDUES en route, et le verdict
 * doit accuser plutôt que de remonter à une source qui, elle, les portait.
 * C'est le cas que `PasswordResetService` frôle — il retire `password`, jamais
 * une colonne de langue.
 */
const resoudreReste = (
  ctx: Contexte,
  reste: RegExpExecArray,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  const retirees = partiesDe(reste[1] ?? '').map((p) => (p.split(':')[0] as string).trim());
  const perdue = COLONNES_DU_PRISME.find((c) => retirees.includes(c));
  if (perdue !== undefined) return { ok: false, trace: `le reste retire \`${perdue}\`` };

  const source = (reste[2] ?? '').trim();
  if (!/^[A-Za-z_$][\w$]*$/.test(source)) {
    return { ok: false, trace: `reste sur ${source.slice(0, 40)}` };
  }
  return resoudreIdentifiant(ctx, source, reste.index, chemin, profondeur + 1);
};

const estLeParametre = (partie: string, ident: string): boolean =>
  new RegExp(`^(?:readonly\\s+)?${ident}\\b`).test(partie);

/** Ce qu'une liaison `const X = …` charge, selon la forme de son initialiseur. */
const resoudreLiaison = (
  ctx: Contexte,
  liaison: RegExpExecArray,
  chemin: readonly string[],
  profondeur: number,
): Resolution =>
  resoudreInitialiseur(
    ctx,
    initialiseurApres(ctx.source, liaison.index + liaison[0].length),
    liaison.index,
    chemin,
    profondeur,
  );

/** Ce que charge l'expression `brut` liée en `index` — requête, propriété ou alias. */
const resoudreInitialiseur = (
  ctx: Contexte,
  brut: string,
  index: number,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  // `await readAgain(() => prisma.user.findMany(…))` — la lecture rejouée d'une
  // diffusion (#26478) : ce qu'elle charge est ce que charge sa requête.
  const init = brut.trim().replace(/^await\s+/, '').replace(/^readAgain\s*\(\s*\(\s*\)\s*=>\s*/, '');
  const requete = /^[\w$.()\s]*\b(?:prisma|tx)\b[\w$.]*\s*\(/.exec(init);
  if (requete !== null) {
    const ouvrante = init.indexOf('(', requete[0].length - 1);
    const args = partiesDe(init.slice(ouvrante + 1, finDuBloc(init, ouvrante)));
    const options = args.find((a) => a.startsWith('{'));
    if (options === undefined) return { ok: false, trace: 'requête sans objet d’options' };
    return colonnesAuChemin(ctx, options, chemin, profondeur + 1);
  }
  const propriete = /^([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)$/.exec(init);
  if (propriete !== null) {
    return resoudreIdentifiant(
      ctx,
      propriete[1] as string,
      index,
      [propriete[2] as string, ...chemin],
      profondeur + 1,
    );
  }
  if (/^[A-Za-z_$][\w$]*$/.test(init)) {
    return resoudreIdentifiant(ctx, init, index, chemin, profondeur + 1);
  }
  return { ok: false, trace: `liaison non résolue : ${init.slice(0, 60)}` };
};

/**
 * Le cas où le receveur est un PARAMÈTRE : la question remonte d'un cran — qui
 * appelle cette fonction, et avec quel objet ?
 *
 * Le PIRE des appels gagne. Une fonction locale appelée deux fois, une fois
 * depuis une projection complète et une fois depuis une projection étroite,
 * sert la moitié de ses destinataires dans la mauvaise langue.
 */
const resoudreParametre = (
  ctx: Contexte,
  porteuse: Fonction,
  ident: string,
  chemin: readonly string[],
  profondeur: number,
): Resolution => {
  const rang = partiesDe(porteuse.params).findIndex((p) => estLeParametre(p, ident));
  const resolutions: Resolution[] = [];

  const appels = new RegExp(`\\b${porteuse.nom}\\s*\\(`, 'g');
  let appel: RegExpExecArray | null;
  while ((appel = appels.exec(ctx.source)) !== null) {
    const ouvrante = appel.index + appel[0].length - 1;
    if (ouvrante >= porteuse.debutCorps && ouvrante <= porteuse.finCorps) continue;
    const args = partiesDe(ctx.source.slice(ouvrante + 1, finDuBloc(ctx.source, ouvrante)));
    const argument = args[rang];
    if (argument === undefined || !/^[A-Za-z_$][\w$]*$/.test(argument)) continue;
    resolutions.push(resoudreIdentifiant(ctx, argument, appel.index, chemin, profondeur + 1));
  }

  const pointLibre = new RegExp(
    `([A-Za-z_$][\\w$]*)\\s*\\.\\s*(?:map|forEach|flatMap|filter)\\s*\\(\\s*${porteuse.nom}\\s*\\)`,
    'g',
  );
  let itere: RegExpExecArray | null;
  while (rang === 0 && (itere = pointLibre.exec(ctx.source)) !== null) {
    resolutions.push(
      resoudreIdentifiant(ctx, itere[1] as string, itere.index, chemin, profondeur + 1),
    );
  }

  if (resolutions.length === 0) {
    return { ok: false, trace: `paramètre de \`${porteuse.nom}\`, aucun appel local` };
  }
  const pire = resolutions.sort((a, b) => PIRE[verdictDe(b)] - PIRE[verdictDe(a)])[0] as Resolution;
  return pire.ok
    ? { ...pire, trace: `paramètre de \`${porteuse.nom}\` — ${pire.trace}` }
    : { ok: false, trace: `paramètre de \`${porteuse.nom}\` — ${pire.trace}` };
};

const appelsDunFichier = (ctx: Contexte, relatif: string): readonly AppelDeCadrage[] => {
  const sites = new RegExp(`\\b(${HELPERS_DE_CADRAGE.join('|')})\\s*\\(`, 'g');
  const trouvailles: AppelDeCadrage[] = [];
  let trouve: RegExpExecArray | null;
  while ((trouve = sites.exec(ctx.source)) !== null) {
    if (/\b(?:function|type|interface)\s+$/.test(ctx.source.slice(0, trouve.index))) continue;
    const ouvrante = trouve.index + trouve[0].length - 1;
    const args = partiesDe(ctx.source.slice(ouvrante + 1, finDuBloc(ctx.source, ouvrante)));
    const receveur = (args[0] ?? '').trim();
    const resolution = /^[A-Za-z_$][\w$]*$/.test(receveur)
      ? resoudreIdentifiant(ctx, receveur, trouve.index, [], 0)
      : ({ ok: false, trace: `receveur non identifiant : ${receveur}` } as const);
    const colonnes = resolution.ok ? resolution.colonnes : [];
    trouvailles.push({
      fichier: relatif,
      helper: trouve[1] as string,
      receveur,
      verdict: verdictDe(resolution),
      colonnes,
      manquantes: resolution.ok ? COLONNES_DU_PRISME.filter((c) => !colonnes.includes(c)) : [],
      trace: resolution.trace,
    });
  }
  return trouvailles;
};

/**
 * Tous les appels de cadrage des sources de PRODUCTION d'une racine, avec le
 * verdict MESURÉ de la projection qui les alimente. Trié, pour que deux
 * exécutions rendent la même liste.
 */
export const balayerAppelsDeCadrage = (
  racine: string,
  exemptions: Readonly<Record<string, string>> = EXEMPTIONS,
): readonly AppelDeCadrage[] =>
  walk(racine, isHandWrittenSource)
    .map((fichier) => ({ fichier, relatif: relative(racine, fichier) }))
    .filter(({ relatif }) => exemptions[relatif] === undefined)
    .flatMap(({ fichier, relatif }) => {
      const brut = readFileSync(fichier, 'utf8');
      return appelsDunFichier({ fichier, brut, source: squelette(brut) }, relatif);
    })
    .sort((a, b) => a.fichier.localeCompare(b.fichier) || a.helper.localeCompare(b.helper));

/** Les appels alimentés par une projection ÉTROITE — l'inventaire gardé VIDE. */
export const projectionsEtroites = (
  racine: string,
  exemptions: Readonly<Record<string, string>> = EXEMPTIONS,
): readonly string[] =>
  balayerAppelsDeCadrage(racine, exemptions)
    .filter((appel) => appel.verdict === 'etroite')
    .map((appel) => `${appel.fichier} — ${appel.helper}(${appel.receveur}) sans ${appel.manquantes.join(', ')}`);

/** Les appels dont la chaîne n'a pas pu être remontée — à exempter ou à ouvrir. */
export const chainesNonRemontees = (
  racine: string,
  exemptions: Readonly<Record<string, string>> = EXEMPTIONS,
): readonly string[] =>
  balayerAppelsDeCadrage(racine, exemptions)
    .filter((appel) => appel.verdict === 'non-resolue')
    .map((appel) => `${appel.fichier} — ${appel.helper}(${appel.receveur}) : ${appel.trace}`);
