import { readFileSync } from 'node:fs';

/**
 * **LE RELEVÉ DES REFUS DE `call:join`, DE PART ET D'AUTRE DE SON ÉCRITURE** (#23458,
 * #23460).
 *
 * La loi partagée `packages/shared/types/call-join-refusal.ts` CLASSE les codes ; elle
 * ne peut pas prouver que sa table décrit encore la passerelle. C'est la seconde
 * affirmation de toute énumération (leçon 261) — « ce sont LES refus que `call:join`
 * rend » — et c'est celle que personne ne relit. Ce relevé la rend mesurable : il coupe
 * le gestionnaire et `joinCallAttempt` à l'endroit où la participation est ÉCRITE, et
 * rend, de chaque côté, les codes que la passerelle peut servir.
 *
 * Il juge une SOURCE, et il a DEUX limites, toutes deux écrites parce qu'une limite
 * tacite redevient un angle mort :
 *
 * 1. **Une valeur calculée n'est pas lisible.** Le `catch` du gestionnaire en est une —
 *    son code est le premier segment du MESSAGE de l'erreur attrapée —, et c'est
 *    précisément pour ce cas que le défaut de la loi est `sans-preuve`. Ce qui n'est pas
 *    lisible et vit du côté POST-écriture est relevé `illisible`, et le cliquet le
 *    REFUSE : un refus qu'on ne peut pas classer ne peut pas être déclaré sûr.
 * 2. **Un `throw` d'une fonction APPELÉE est invisible.** C'est par là que
 *    `CALL_NOT_FOUND` — un code du jeu de PREUVE — est devenu atteignable après
 *    l'écriture, via la relecture `getCallSession` : aucun relevé de littéraux ne pouvait
 *    le voir. Le cliquet ne l'infère pas ; il interdit nommément l'appel de cette
 *    relecture-là dans la tranche post-écriture (`APPELS_INTERDITS_APRES_ECRITURE`), et
 *    le cas général est suivi par #23537.
 */

export type RefusReleve = { readonly code: string; readonly ligne: number; readonly forme: 'ack' | 'throw' | 'throw-classe' | 'illisible' };

/**
 * **UN REFUS QUE LE RELEVÉ NE SAIT PAS LIRE EST RELEVÉ COMME `illisible`, jamais ignoré.**
 *
 * Trois formes d'évasion ont été MESURÉES contre le premier jet, chacune laissant le
 * cliquet vert : un code écrit en littéral entre quotes, un `code:` qui n'est pas la
 * PREMIÈRE clé de l'objet d'erreur, et un `throw new Error(` dont l'argument n'est pas un
 * littéral (`CALL_ERROR_CODES.X + ': …'`). Les deux premières sont fermées en balançant
 * les accolades au lieu de lire une suite de clés ; la troisième ne peut pas l'être par
 * un relevé de source — elle est donc PUBLIÉE `illisible`, et le cliquet refuse un
 * illisible du côté POST-écriture. Un refus qu'on ne peut pas classer ne peut pas être
 * déclaré sûr.
 */
const DEBUT_D_ACK = /ack\?\.\(/g;
const CODE_DANS_L_ACK = /code:\s*(?:CALL_ERROR_CODES\.)?['"`]?([A-Za-z_][A-Za-z0-9_]*)/;
/** Le refus de l'ESPACE dans le lookahead n'est pas cosmétique : avec `(?!['"`])` seul,
 *  `\s*` RÉTROGRADE jusqu'à laisser le lookahead regarder une espace — qui n'est pas une
 *  quote — et tout `throw new Error(` suivi d'un saut de ligne devenait « illisible ».
 *  Mesuré sur le plafond de participants, dont le gabarit est à la ligne suivante. */
const THROW_ILLISIBLE = /throw new Error\(\s*(?![\s'"`])/g;

/** L'argument d'un appel, lu en BALANÇANT les parenthèses et les accolades — un relevé qui
 *  coupe son entrée juge une autre entrée que la sienne (leçon du cliquet des doubles). */
const argumentDe = (source: string, ouvrante: number): string => {
  let profondeur = 0;
  for (let i = ouvrante; i < source.length; i += 1) {
    const caractere = source[i];
    if (caractere === '(' || caractere === '{' || caractere === '[') profondeur += 1;
    if (caractere === ')' || caractere === '}' || caractere === ']') {
      profondeur -= 1;
      if (profondeur === 0) return source.slice(ouvrante, i + 1);
    }
  }
  return source.slice(ouvrante);
};
const CODE_DE_THROW = /throw new Error\(\s*[`'"](?:\$\{(?:CALL_ERROR_CODES\.)?([A-Za-z_][A-Za-z0-9_]*)\}|([^`'"]+))/g;
/** Un refus levé par une CLASSE porte son code dans son constructeur, hors de portée de
 *  toute lecture de littéral : il est relevé par le NOM de la classe, et l'inventaire du
 *  cliquet dit quel code chacune sert. Sans cette forme, `CallAlreadyEndedError` —
 *  c'est-à-dire `CALL_ENDED`, la preuve la plus employée du jeu — serait INVISIBLE. */
const CLASSE_DE_THROW = /throw new (?!Error\b)([A-Z][A-Za-z0-9_]*)\(/g;

const decoupe = (source: string, debut: string, fin: string): string => {
  const from = source.indexOf(debut);
  if (from < 0) throw new Error(`borne de début introuvable : ${debut}`);
  const to = source.indexOf(fin, from + debut.length);
  if (to < 0) throw new Error(`borne de fin introuvable : ${fin}`);
  return source.slice(from, to);
};

const ligneDe = (source: string, index: number): number => source.slice(0, index).split('\n').length;

const relever = (tranche: string, decalage: number, source: string): ReadonlyArray<RefusReleve> => {
  const releves: RefusReleve[] = [];
  for (const match of tranche.matchAll(DEBUT_D_ACK)) {
    const ouvrante = (match.index ?? 0) + match[0].length - 1;
    const argument = argumentDe(tranche, ouvrante);
    if (!/success:\s*false/.test(argument)) continue;
    const code = CODE_DANS_L_ACK.exec(argument)?.[1];
    releves.push({ code: code ?? '', ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: code === undefined ? 'illisible' : 'ack' });
  }
  for (const match of tranche.matchAll(THROW_ILLISIBLE))
    releves.push({ code: '', ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'illisible' });
  for (const match of tranche.matchAll(CODE_DE_THROW)) {
    const code = match[1] ?? (match[2] ?? '').split(':')[0] ?? '';
    releves.push({ code, ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'throw' });
  }
  for (const match of tranche.matchAll(CLASSE_DE_THROW))
    releves.push({ code: match[1] ?? '', ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'throw-classe' });
  return releves;
};

/**
 * **LES APPELS INTERDITS DANS LA TRANCHE POST-ÉCRITURE**, et la raison de chacun.
 *
 * Un relevé de littéraux ne voit pas ce qu'une fonction APPELÉE lève. `getCallSession`
 * lève `CALL_NOT_FOUND` — un code du jeu de PREUVE — quand son `findUnique` rend `null`,
 * ce qui arrive sur une lecture servie par un secondaire en retard : appelée après
 * l'écriture, elle fait renoncer les clients à un départ qu'ils doivent. La relecture
 * post-écriture passe donc par `sessionReadBackAfterJoinWrite`, qui convertit TOUTE
 * levée en un message sans code.
 */
export const APPELS_INTERDITS_APRES_ECRITURE: ReadonlyArray<{ readonly appel: string; readonly raison: string }> = [
  { appel: 'this.getCallSession(', raison: 'lève CALL_NOT_FOUND (jeu de preuve) sur une lecture qui rend null — passer par sessionReadBackAfterJoinWrite' },
];

export type RefusDeJointure = {
  readonly avantEcriture: ReadonlyArray<RefusReleve>;
  readonly apresEcriture: ReadonlyArray<RefusReleve>;
  /** Les appels de `APPELS_INTERDITS_APRES_ECRITURE` trouvés APRÈS l'écriture. */
  readonly appelsInterdits: ReadonlyArray<{ readonly appel: string; readonly ligne: number }>;
  /**
   * **LES APPELS DE CODE DU DÉPÔT FAITS APRÈS L'ÉCRITURE** (#23537) — ce qu'une
   * fonction appelée lève est invisible à tout relevé de littéraux, et c'est par là que
   * `CALL_NOT_FOUND` est devenu atteignable post-écriture. La liste d'appels interdits
   * ne fermait que le cas CONNU : c'est une énumération, donc elle porte la seconde
   * affirmation que personne ne vérifie (leçon 261). Ici le relevé ne juge RIEN — il
   * rend les appels, et le cliquet exige que chacun soit DÉCLARÉ.
   *
   * Reconnus comme « du dépôt » : un appel de méthode (`this.x.y(`) et un identifiant
   * IMPORTÉ par le fichier. Un appel de méthode sur une valeur locale (`rows.find(`,
   * `map.has(`) n'en est pas — il n'exécute aucun code du dépôt.
   */
  readonly appelsDeDomaine: ReadonlyArray<{ readonly appel: string; readonly ligne: number }>;
};

/** Les identifiants que le fichier IMPORTE — la frontière entre son code et le langage. */
const identifiantsImportes = (source: string): ReadonlySet<string> => {
  const noms = new Set<string>();
  for (const match of source.matchAll(/^import\s+(?:type\s+)?(?:\{([^}]*)\}|([A-Za-z_][\w]*))/gm)) {
    for (const brut of (match[1] ?? match[2] ?? '').split(','))
      {
        const nom = brut.trim().split(/\s+as\s+/).pop()?.trim() ?? '';
        if (nom) noms.add(nom);
      }
  }
  return noms;
};

const appelsDeDomaineDans = (
  tranche: string,
  decalage: number,
  source: string,
  importes: ReadonlySet<string>
): ReadonlyArray<{ readonly appel: string; readonly ligne: number }> => {
  const trouves = new Map<string, number>();
  /** `this.x.y(` (`deps.x.y(` dans un module sorti du gestionnaire), et les deux RÉCEPTEURS d'infrastructure nommés — `socket` et `io` —
   *  dont les appels traversent l'adaptateur Socket.IO et peuvent donc lever. Ils ne sont
   *  ni du `this` ni un import, et c'est le témoin « aucune déclaration ne survit à
   *  l'appel qu'elle décrit » qui a trouvé l'oubli : `socket.join` était DÉCLARÉ et
   *  INVISIBLE. */
  for (const match of tranche.matchAll(/\b(this|deps|socket|io)((?:\.[A-Za-z_][\w]*)+)\(/g)) {
    const appel = `${match[1] ?? ''}${match[2] ?? ''}`;
    if (!trouves.has(appel)) trouves.set(appel, ligneDe(source, decalage + (match.index ?? 0)));
  }
  for (const match of tranche.matchAll(/(?<![.\w])([A-Za-z_][\w]*)\(/g)) {
    const appel = match[1] ?? '';
    if (!importes.has(appel) || trouves.has(appel)) continue;
    trouves.set(appel, ligneDe(source, decalage + (match.index ?? 0)));
  }
  return [...trouves].map(([appel, ligne]) => ({ appel, ligne })).sort((a, b) => a.appel.localeCompare(b.appel));
};

const appelsInterditsDans = (tranche: string, decalage: number, source: string): ReadonlyArray<{ readonly appel: string; readonly ligne: number }> =>
  APPELS_INTERDITS_APRES_ECRITURE.flatMap(({ appel }) => {
    const trouves: Array<{ readonly appel: string; readonly ligne: number }> = [];
    let index = tranche.indexOf(appel);
    while (index >= 0) {
      trouves.push({ appel, ligne: ligneDe(source, decalage + index) });
      index = tranche.indexOf(appel, index + appel.length);
    }
    return trouves;
  });

/**
 * Le gestionnaire `call:join` (`call-join-event.ts`), coupé à `deps.callService.joinCall(` — l'appel qui ÉCRIT —
 * et borné par le DERNIER accusé POSITIF, après lequel il n'y a plus de refus à servir
 * (#25742 : l'appareil qui cède est acquitté plus tôt, les refus continuent après lui).
 */
export const refusDuGestionnaireDeJointure = (fichier: string): RefusDeJointure => {
  const source = readFileSync(fichier, 'utf8');
  const decalage = source.indexOf('socket.on(CALL_EVENTS.JOIN,');
  if (decalage < 0) throw new Error('gestionnaire de call:join introuvable');
  const handler = source.slice(decalage);
  const ecriture = handler.indexOf('deps.callService.joinCall(');
  if (ecriture < 0) throw new Error('appel à joinCall introuvable dans le gestionnaire');
  const succes = handler.lastIndexOf('ack?.({ success: true');
  if (succes < 0) throw new Error('accusé positif introuvable dans le gestionnaire');
  return {
    avantEcriture: relever(handler.slice(0, ecriture), decalage, source),
    apresEcriture: relever(handler.slice(ecriture, succes), decalage + ecriture, source),
    appelsInterdits: appelsInterditsDans(handler.slice(ecriture, succes), decalage + ecriture, source),
    appelsDeDomaine: appelsDeDomaineDans(handler.slice(ecriture, succes), decalage + ecriture, source, identifiantsImportes(source)),
  };
};

/**
 * `CallService.joinCallAttempt`, coupé à `this.prisma.$transaction(` — la transaction qui
 * crée la ligne — et borné par la fin de la méthode (`async leaveCall(`).
 */
export const refusDeJoinCallAttempt = (fichier: string): RefusDeJointure => {
  const source = readFileSync(fichier, 'utf8');
  const methode = decoupe(source, 'private async joinCallAttempt(', 'async leaveCall(');
  const decalage = source.indexOf('private async joinCallAttempt(');
  const ecriture = methode.indexOf('this.prisma.$transaction(');
  if (ecriture < 0) throw new Error('transaction de jointure introuvable');
  return {
    avantEcriture: relever(methode.slice(0, ecriture), decalage, source),
    apresEcriture: relever(methode.slice(ecriture), decalage + ecriture, source),
    appelsInterdits: appelsInterditsDans(methode.slice(ecriture), decalage + ecriture, source),
    appelsDeDomaine: appelsDeDomaineDans(methode.slice(ecriture), decalage + ecriture, source, identifiantsImportes(source)),
  };
};
