import { readFileSync } from 'fs';
import { join, relative, sep } from 'path';

import { blankOutNonCode, walk } from './detached-promise-catch-sweep';

/**
 * Chaque site capable de DÉCLARER l'adresse de son émission vivante la déclare
 * (#23894).
 *
 * `enqueueForOfflineParticipants` prend depuis #23892 le second terme de sa
 * relation : `liveAudience`, l'ADRESSE qu'a employée l'émission vivante de
 * l'événement. Le DÉFAUT est `'conversation-room'`, la valeur qui ARME — un
 * site qui omet la déclaration SUR-ENFILE, et les trois clients absorbent le
 * doublon (#16687).
 *
 * ─── Ce lot est une OPTIMISATION, pas une garde de correction ────────────────
 *
 * Il faut le dire avant de lire le reste, parce que cela décide de ce qu'on
 * fait quand le cliquet tombe. Le défaut de #23892 a été choisi précisément
 * pour que l'oubli coûte des entrées Redis et jamais un message. Une famille qui
 * adresse les rooms PERSONNELLES sans le déclarer paie une entrée de file par
 * événement et par pair ayant fermé son fil — c'est-à-dire presque tout le monde
 * presque tout le temps, un client n'ayant qu'un fil ouvert à la fois. Sur le
 * producteur le plus chaud du service, c'est une écriture Redis de plus par
 * message et par destinataire, toutes vouées au doublon.
 *
 * **Quand il tombe, la réparation est une DÉCLARATION dérivée de l'expression
 * qui compose l'adresse, jamais un `'participant-rooms'` d'habitude de
 * famille.** Une déclaration fausse est strictement pire que son absence : elle
 * fait TAIRE la file pour un pair que l'émission n'a pas atteint, et ce qui se
 * perd est le message.
 *
 * ─── Pourquoi il n'est PAS greffé sur le balayage voisin ─────────────────────
 *
 * `live-emission-before-enqueue-sweep.ts` garde une AUTRE question — l'ORDRE de
 * l'émission et de l'enfilage — et ses noms d'enfilage ont servi de point de
 * départ à celui-ci. Les fondre rendrait un rouge qui ne dit pas laquelle des
 * deux lois a cédé. Un instrument, une question.
 *
 * Et il y a un TROISIÈME voisin, dont seul le nom est proche :
 * `socketio/__tests__/live-audience-bound-sweep.ts` (#20020) garde la BORNE des
 * lectures de participants vivants. Celui-ci ne lit rien de la base : il garde
 * la DÉCLARATION d'un champ. Même mot, deux lois.
 *
 * ─── Ce qu'il DÉRIVE, et c'est tout l'intérêt ────────────────────────────────
 *
 * Rien n'est énuméré à la main. La chaîne part du TYPE et descend :
 *
 * 1. les types de production dont le corps déclare `liveAudience` —
 *    {@link paramsTypesDeclaringLiveAudience} ;
 * 2. les noms dont une signature prend un paramètre de l'un de ces types —
 *    {@link enqueueEntryPoints} ; ce sont les sites CAPABLES de déclarer ;
 * 3. les appels de ces noms, et le verdict porté sur leur littéral.
 *
 * Cette chaîne décide aussi ce qui reste DEHORS, et le fait bien : les six
 * transports de réaction passent un `ReactionOfflineQueueParams` qui ne déclare
 * PAS `liveAudience`, parce que leur famille a une loi d'adresse unique que
 * `enqueueOfflineReactionEvent` déclare pour eux. Leur demander une déclaration
 * la ferait retaper six fois. **Un site qui ne peut pas déclarer n'est pas en
 * dette : il est hors sujet**, et c'est le type qui le dit, pas une liste.
 *
 * ─── Ses LIMITES, avec leur conséquence ──────────────────────────────────────
 *
 * Il est TEXTUEL. Il voit un appel par son NOM et son argument par appariement
 * d'accolades. Ce qu'il ne sait pas juger, il le PUBLIE en `indécidable` au lieu
 * de le certifier conforme — la règle de `gates-transverses.mjs` — et un
 * `indécidable` ROUGIT tant qu'une résolution ÉCRITE ne le reprend pas :
 *
 * 1. **La déclaration peut vivre dans un objet composé AILLEURS.** Un
 *    `enqueue(queued)` dont `queued` est une variable, un paramètre ou le
 *    résultat d'un appel n'a aucun littéral à lire. De même un littéral qui
 *    porte un `...spread` : la clé peut venir du relais, et conclure « nu » y
 *    fabriquerait un faux défaut.
 * 2. **Il juge le site d'APPEL, jamais la fonction appelée.** Une déclaration
 *    posée par le callee pour le compte de ses appelants — le cas de la famille
 *    réaction ci-dessus — ne se voit pas d'ici ; c'est l'étape 1 de la chaîne
 *    qui l'écarte, par le type.
 * 3. **Un nom d'entrée est un NOM**, pas une résolution de portée. Deux noms
 *    identiques dans deux modules sans rapport se confondent. Mesuré : aucun
 *    homonyme aujourd'hui, et le jour où il y en a un, le verdict est
 *    `indécidable` ou `nu` — jamais un faux vert.
 * 4. **Un type de paramètre lu par son NOM** ignore `Omit<…>`, `Pick<…>` et les
 *    intersections qui RETIRERAIENT `liveAudience` d'un type qui le déclare.
 *    Aucune occurrence aujourd'hui ; un tel site serait compté capable alors
 *    qu'il ne l'est pas, donc rougirait à tort — un faux défaut, jamais une
 *    fausse certification.
 *
 * La clé d'un site est `fichier#callee#rang`, jamais un numéro de ligne, qui
 * dérive à la première édition et transforme le cliquet en bruit (règle du
 * cycle 87 bis).
 */
export type LiveAudienceVerdict = 'déclare' | 'nu' | 'indécidable';

export type UndecidableReason = 'argument-non-littéral' | 'littéral-composé-par-spread';

export interface EnqueueSiteReading {
  /** Chemin relatif à `src/`, pour que la clé ne dérive pas avec le dépôt. */
  readonly file: string;
  /** Le nom d'entrée appelé, tel qu'il est écrit au site. */
  readonly callee: string;
  /** Rang de l'appel de CE nom dans CE fichier, à partir de 0. */
  readonly rank: number;
  readonly verdict: LiveAudienceVerdict;
  /** L'appel, dépouillé et borné — jamais un numéro de ligne. */
  readonly call: string;
  /** Pour un `indécidable` : ce que le balayage n'a pas su lire. */
  readonly undecidable?: UndecidableReason;
}

/**
 * Un nom d'entrée est un nom ET une ARITÉ.
 *
 * C'est ce qui résout l'homonymie sans résoudre les portées : `enqueue` nomme
 * ici le port de `callSummaryEditedDelivery` (un paramètre, l'objet de file) ET
 * `DeliveryQueue.enqueue(queueKey, entry, options?)`, qui n'a rien à voir avec
 * cette famille. Les distinguer par le NOM est impossible ; les distinguer par
 * le nombre de paramètres est exact pour tous les sites du dépôt, et c'est le
 * TYPE qui le dit.
 */
export interface EnqueueEntryPoint {
  readonly name: string;
  /** Nombre de paramètres déclarés par la signature. */
  readonly arity: number;
  /** Rang du paramètre qui porte le type capable de déclarer. */
  readonly paramsIndex: number;
}

const EXPRESSION_KEY_LENGTH = 90;

export function siteKey(site: EnqueueSiteReading): string {
  return `${site.file}#${site.callee}#${site.rank}`;
}

function bounded(expression: string): string {
  const flat = expression.replace(/\s+/g, ' ').trim();
  return flat.length <= EXPRESSION_KEY_LENGTH ? flat : `${flat.slice(0, EXPRESSION_KEY_LENGTH)}…`;
}

/** La fin du bloc ouvert en `start`, par appariement — `-1` si déséquilibré. */
function matchFrom(source: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Les segments de premier niveau d'une liste séparée par des virgules.
 *
 * Trois formes se ressemblent et comptent à l'opposé, et les trois ont été
 * mesurées en écrivant ce balayage — chacune lui faisait rendre **un site de
 * moins**, c'est-à-dire un vert :
 *
 * | forme | exemple | ce qu'elle est |
 * |---|---|---|
 * | générique | `Pick<PrismaClient, 'a'>` | un délimiteur : sans lui, deux paramètres au lieu d'un |
 * | flèche | `(k: string) => v` | **pas** un délimiteur : son `>` descendait la profondeur sous zéro |
 * | comparaison | `sealed.size > 0` | **pas** un délimiteur, pour la même raison |
 *
 * Le discriminant est l'ESPACE : un chevron de générique colle à son
 * identifiant, un opérateur de comparaison est entouré d'espaces, et la flèche
 * se reconnaît à son `=`. Les deux profondeurs restent SÉPARÉES — un chevron ne
 * peut pas refermer une parenthèse.
 *
 * Ce que cela laisse dehors est écrit : `a<b` et `a >b` sans espace, qu'aucun
 * formateur de ce dépôt ne produit. Un tel site serait compté à une arité
 * fausse, donc EXCLU du relevé — un site de moins, jamais un faux vert sur un
 * site présent.
 */
function topLevelSegments(inner: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let angle = 0;
  let segment = '';
  for (let i = 0; i < inner.length; i += 1) {
    const char = inner[i];
    const previous = inner[i - 1] ?? '';
    if (char === '=' && inner[i + 1] === '>') {
      segment += '=>';
      i += 1;
      continue;
    }
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth -= 1;
    else if (char === '<' && /[\w$>\]]/.test(previous)) angle += 1;
    else if (char === '>' && angle > 0 && !/\s/.test(previous)) angle -= 1;
    if (char === ',' && depth === 0 && angle === 0) {
      segments.push(segment);
      segment = '';
      continue;
    }
    segment += char;
  }
  if (segment.trim()) segments.push(segment);
  return segments;
}

/** Les clés de premier niveau d'un littéral d'objet, `…` marquant un spread. */
function topLevelKeys(literal: string): string[] {
  const keys: string[] = [];
  for (const segment of topLevelSegments(literal.slice(1, -1))) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('...')) {
      keys.push('…');
      continue;
    }
    const named = /^(?:readonly\s+)?\[?\s*'?"?([A-Za-z_$][\w$]*)'?"?\s*\]?\s*[:(]/.exec(trimmed);
    if (named) keys.push(named[1]);
    else if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) keys.push(trimmed);
  }
  return keys;
}

/** Le corps d'une déclaration `type X = {…}` / `interface X {…}`, ou `null`. */
function declarationBody(source: string, afterName: number): readonly [number, number] | null {
  for (let i = afterName; i < source.length; i += 1) {
    const char = source[i];
    if (char === '{') {
      const end = matchFrom(source, i, '{', '}');
      return end === -1 ? null : [i, end];
    }
    if (char === ';' || char === '\n') {
      if (char === ';') return null;
      continue;
    }
  }
  return null;
}

/**
 * Les types de production dont le corps déclare `liveAudience`.
 *
 * PREMIER maillon de la dérivation, et il décide de tout le reste : un type qui
 * ne déclare pas le champ rend ses appelants INCAPABLES de le poser, donc hors
 * sujet. La recherche du corps s'arrête au premier `;` — sans cette borne, un
 * alias d'une seule ligne (`type MutationPrisma = Pick<…>;`) emprunte l'accolade
 * du type SUIVANT et se fait certifier capable.
 */
export function paramsTypesDeclaringLiveAudience(root: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const file of walk(root)) {
    const source = blankOutNonCode(readFileSync(file, 'utf8'));
    const re = /\b(?:type|interface)\s+([A-Za-z_$][\w$]*)\b/g;
    for (let match = re.exec(source); match; match = re.exec(source)) {
      const body = declarationBody(source, match.index + match[0].length);
      if (!body) continue;
      if (/\bliveAudience\s*\??\s*:/.test(source.slice(body[0], body[1]))) names.add(match[1]);
    }
  }
  return names;
}

/**
 * Les noms CAPABLES de déclarer : ceux dont une signature de production prend
 * un paramètre typé par l'un des types ci-dessus, avec leur arité.
 *
 * Les ports STRUCTURELS comptent autant que les fonctions — `enqueue`,
 * `enqueueForOfflineParticipants` et `enqueueOfflineMessageMutation` sont
 * déclarés comme champs d'objets de dépendances chez trois de leurs
 * consommateurs, et c'est exactement la forme qu'un relevé par `grep` d'un
 * `export function` manque.
 */
export function enqueueEntryPoints(
  root: string,
  paramsTypes: ReadonlySet<string>,
): readonly EnqueueEntryPoint[] {
  const found = new Map<string, EnqueueEntryPoint>();
  if (paramsTypes.size === 0) return [];
  for (const file of walk(root)) {
    const source = blankOutNonCode(readFileSync(file, 'utf8'));
    const re = /\b([A-Za-z_$][\w$]*)\s*\??\s*(?::\s*)?(?:<[^<>()]*>)?\s*\(/g;
    for (let match = re.exec(source); match; match = re.exec(source)) {
      const name = match[1];
      if (RESERVED_CALLEES.has(name) || paramsTypes.has(name)) continue;
      const paren = source.indexOf('(', match.index + match[0].length - 1);
      const end = matchFrom(source, paren, '(', ')');
      if (end === -1) continue;
      const params = topLevelSegments(source.slice(paren + 1, end));
      // DEUX formes de capacité, et la seconde a failli manquer deux sites
      // déclarants : le type NOMMÉ (`params: OfflineParticipantQueueParams`) et
      // le type LITTÉRAL écrit dans la signature
      // (`_enqueueOfflineEventForParticipants`, qui épelle ses champs sur
      // place). Ne chercher que le premier aurait rendu invisibles les deux
      // sites d'édition et de suppression de `MessageHandler` — qui déclarent,
      // donc un relevé sans défaut ET sans eux.
      const paramsIndex = params.findIndex((param) => {
        const annotated = /^\s*(?:readonly\s+)?[A-Za-z_$][\w$]*\s*\??\s*:\s*(.*)$/s.exec(param);
        if (!annotated) return false;
        const annotation = annotated[1].trim();
        if (annotation.startsWith('{')) return /\bliveAudience\s*\??\s*:/.test(annotation);
        const named = /^([A-Za-z_$][\w$]*)/.exec(annotation);
        return named !== null && paramsTypes.has(named[1]);
      });
      if (paramsIndex === -1) continue;
      const key = `${name}/${params.length}`;
      if (!found.has(key)) found.set(key, { name, arity: params.length, paramsIndex });
    }
  }
  return [...found.values()];
}

const RESERVED_CALLEES = new Set([
  'function',
  'async',
  'return',
  'await',
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'type',
  'interface',
  'readonly',
]);

/**
 * Le source d'un fichier avec les CORPS de ses déclarations de type effacés.
 *
 * Un port déclaré dans un `type` a la forme exacte d'un appel
 * (`enqueue(queued: MessageMutationQueueParams): Promise<void>`), et le compter
 * décalerait tous les rangs du fichier — donc la clé de chaque site, donc
 * l'inventaire entier, au premier champ ajouté à un type.
 */
function withoutTypeBodies(source: string): string {
  let out = source;
  const re = /\b(?:type|interface)\s+([A-Za-z_$][\w$]*)\b/g;
  const spans: Array<readonly [number, number]> = [];
  for (let match = re.exec(source); match; match = re.exec(source)) {
    const body = declarationBody(source, match.index + match[0].length);
    if (body) spans.push(body);
  }
  for (const [start, end] of spans) {
    out =
      out.slice(0, start) +
      out
        .slice(start, end + 1)
        .replace(/[^\n]/g, ' ') +
      out.slice(end + 1);
  }
  return out;
}

/** Le verdict de chaque site d'appel d'un nom capable de déclarer. */
export function sweepEnqueueSites(root: string): readonly EnqueueSiteReading[] {
  const paramsTypes = paramsTypesDeclaringLiveAudience(root);
  const entryPoints = enqueueEntryPoints(root, paramsTypes);
  const sites: EnqueueSiteReading[] = [];
  if (entryPoints.length === 0) return sites;
  const byName = new Map<string, EnqueueEntryPoint[]>();
  for (const entry of entryPoints) {
    const list = byName.get(entry.name) ?? [];
    list.push(entry);
    byName.set(entry.name, list);
  }
  const callRe = new RegExp(String.raw`\b(${[...byName.keys()].join('|')})\s*\(`, 'g');

  for (const file of walk(root)) {
    const source = withoutTypeBodies(blankOutNonCode(readFileSync(file, 'utf8')));
    // Une expression régulière GLOBALE garde son `lastIndex` d'un `exec` à
    // l'autre, y compris quand la CHAÎNE change : sans cette remise à zéro, le
    // balayage saute le début de chaque fichier après le premier, et son relevé
    // dépend de l'ordre de `readdirSync`. Mesuré en l'écrivant — deux sites
    // déclarants manquaient, et un balayage ne signale jamais un site de MOINS.
    callRe.lastIndex = 0;
    const ranks = new Map<string, number>();
    for (let match = callRe.exec(source); match; match = callRe.exec(source)) {
      const callee = match[1];
      const before = source.slice(Math.max(0, match.index - 24), match.index);
      if (/(?:private|public|protected|function|async)\s+$/.test(before)) continue;
      const paren = source.indexOf('(', match.index);
      const end = matchFrom(source, paren, '(', ')');
      if (end === -1) continue;
      const args = topLevelSegments(source.slice(paren + 1, end));
      const entry = (byName.get(callee) ?? []).find((candidate) => candidate.arity === args.length);
      if (!entry) continue;
      const rank = ranks.get(callee) ?? 0;
      ranks.set(callee, rank + 1);
      sites.push({
        file: relative(root, file).split(sep).join('/'),
        callee,
        rank,
        call: bounded(`${callee}(${args.join(',')})`),
        ...judgeArgument(args[entry.paramsIndex] ?? ''),
      });
    }
  }
  return sites;
}

function judgeArgument(argument: string): Pick<EnqueueSiteReading, 'verdict' | 'undecidable'> {
  const trimmed = argument.trim();
  if (!trimmed.startsWith('{') || matchFrom(trimmed, 0, '{', '}') !== trimmed.length - 1) {
    return { verdict: 'indécidable', undecidable: 'argument-non-littéral' };
  }
  const keys = topLevelKeys(trimmed);
  if (keys.includes('liveAudience')) return { verdict: 'déclare' };
  if (keys.includes('…')) return { verdict: 'indécidable', undecidable: 'littéral-composé-par-spread' };
  return { verdict: 'nu' };
}

export const GATEWAY_SRC = join(__dirname, '..');

/**
 * Ce que le balayage ATTEINT, mesuré par le balayage LUI-MÊME.
 *
 * Une garde négative dont le relevé rend `[]` reste VERTE : c'est le piège de
 * cette famille de cliquets, et le voisin de #17026 le dit déjà. Les trois
 * quantités ci-dessous sont celles dont dépend sa capacité à rendre un constat.
 */
export function sweepReach(root: string): {
  readonly paramsTypes: number;
  readonly entryPoints: number;
  readonly sites: number;
  readonly declaring: number;
} {
  const paramsTypes = paramsTypesDeclaringLiveAudience(root);
  const entryPoints = enqueueEntryPoints(root, paramsTypes);
  const sites = sweepEnqueueSites(root);
  return {
    paramsTypes: paramsTypes.size,
    entryPoints: entryPoints.length,
    sites: sites.length,
    declaring: sites.filter((site) => site.verdict === 'déclare').length,
  };
}

/**
 * **PREMIÈRE phrase — ce qui est DÉCIDÉ room-only.**
 *
 * Un site qui adresse le salon du fil SEUL n'a rien à déclarer : le défaut
 * `'conversation-room'` est déjà le sien, et l'écrire serait une redite qu'un
 * changement d'adresse ne forcerait pas à relire. Une entrée ici affirme que
 * quelqu'un a LU l'expression `io.to(...)` du site et l'a trouvée room-only.
 *
 * **VIDE, et ce n'est pas un hasard de rédaction.** Les deux familles room-only
 * mesurées par #23892 — le régime nominal de `message:new` et la traduction
 * d'un message protégé — ne sont pas des sites qui OMETTENT : elles déclarent
 * une EXPRESSION qui rend `'conversation-room'` quand la branche room-only est
 * servie (`messageNewLiveAudience`, le ternaire de `deliverTextTranslation`).
 * C'est la forme prescrite par la décision : la déclaration se pose là où la
 * branche se choisit, donc elle VARIE avec elle au lieu de la commenter.
 *
 * Une entrée qui apparaît ici est donc un site dont l'adresse est room-only
 * INCONDITIONNELLEMENT — et la question à lui poser avant de l'y inscrire est :
 * *le restera-t-elle au prochain lot qui touche son émission ?*
 */
export const ADRESSE_DECIDEE_ROOM_ONLY: ReadonlyArray<{
  readonly key: string;
  readonly raison: string;
}> = [];

/**
 * **SECONDE phrase — ce qui n'est PAS ENCORE INSTRUIT.**
 *
 * Un site relevé `nu` dont personne n'a lu l'adresse. Ce n'est pas une
 * décision : c'est une dette, avec sa famille et son issue.
 *
 * Les deux listes ne se fondent JAMAIS en une. « Décidé room-only » et « pas
 * encore instruit » ne sont pas la même phrase, et dans un inventaire unique on
 * lira toujours « décidé » — la règle vaut ici comme pour
 * `DELIBERATELY_WIDE` / `MEASURED_NOT_INSTRUCTED` du balayage d'audience.
 *
 * VIDE : au 2026-12-14, les 14 sites capables de déclarer déclarent.
 */
export const NON_INSTRUIT: ReadonlyArray<{
  readonly key: string;
  readonly famille: string;
  readonly issue: string;
}> = [];

/**
 * Les sites que le balayage ne sait pas JUGER, avec leur résolution ÉCRITE.
 *
 * Un `indécidable` ROUGIT tant qu'il n'est pas ici — la règle de
 * `gates-transverses.mjs` : ce qu'un instrument ne sait pas juger se publie, il
 * ne passe pas en silence. Une entrée n'est pas un report : c'est le constat
 * qu'un humain a lu le site et sait d'où vient la déclaration.
 *
 * Les six entrées actuelles sont toutes des RELAIS, et c'est la forme que
 * l'issue annonçait : la déclaration vit dans l'objet que leur APPELANT a
 * composé, et cet appelant est lui-même un site du relevé. Le relais ne peut
 * donc rien déclarer qui ne soit déjà déclaré — lui demander une déclaration
 * ÉCRASERAIT celle de son appelant, ce qui est strictement pire que l'absence :
 * une adresse fausse fait TAIRE la file pour un pair que l'émission n'a pas
 * atteint.
 */
export const RELAIS_RESOLUS: ReadonlyArray<{
  readonly key: string;
  readonly resolution: string;
}> = [
  {
    key: 'socketio/MeeshySocketIOManager.ts#_enqueueForOfflineParticipants#0',
    resolution:
      "corps de `enqueueOfflineMessageMutation` — relaie `params` EN BLOC ; les trois composeurs (`broadcastAttachmentDeleted`, `broadcastViewOnceFact`, `broadcastMessageMutation`) déclarent",
  },
  {
    key: 'socketio/MeeshySocketIOManager.ts#_enqueueForOfflineParticipants#1',
    resolution:
      "corps de `enqueueOfflineLinkMessage` — `{ ...params, eventType }` ; le composeur `broadcastLinkMessage` déclare (ternaire sur la présence de `prisma`)",
  },
  {
    key: 'socketio/MeeshySocketIOManager.ts#_enqueueForOfflineParticipants#2',
    resolution:
      "câblage du port remis à `deliverTextTranslation` — `(params) => this._enqueueForOfflineParticipants(params)` ; le composeur `deliverTextTranslation` déclare",
  },
  {
    key: 'socketio/MeeshySocketIOManager.ts#enqueueForOfflineParticipants#0',
    resolution:
      "corps du relais privé `_enqueueForOfflineParticipants` — passe ses dépendances et relaie `params` ; tous ses appelants sont des sites de ce relevé",
  },
  {
    key: 'socketio/MeeshySocketIOManager.ts#enqueueOfflineMessageMutation#0',
    resolution:
      "câblage du port remis à `deliverCallSummaryEdit` — `(queued) => this.enqueueOfflineMessageMutation(queued)` ; le composeur `callSummaryEditedDelivery` déclare",
  },
  {
    key: 'socketio/handlers/MessageHandler.ts#enqueueForOfflineParticipants#1',
    resolution:
      "corps de `_enqueueOfflineEventForParticipants` — son type de paramètre déclare `liveAudience`, et ses deux appelants (édition, suppression) le posent",
  },
  {
    key: 'socketio/postMessageSyncFanOut.ts#enqueueForOfflineParticipants#0',
    resolution:
      "corps de `syncConversationListOnNewMessage` — `...(params.liveAudience ? { liveAudience } : {})` ; le composeur (`MeeshySocketIOManager._broadcastNewMessage`) déclare `messageNewLiveAudience(readerPlan)`",
  },
];
