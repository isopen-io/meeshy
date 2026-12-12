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
 * Il juge une SOURCE, donc il énonce sa limite : il lit les codes écrits en littéral ou
 * en `CALL_ERROR_CODES.X`, et se tait sur une valeur calculée — le `catch` du
 * gestionnaire en est une (son code est le premier segment du MESSAGE de l'erreur), et
 * c'est précisément pour ce cas que le défaut de la loi est « sans preuve ».
 */

export type RefusReleve = { readonly code: string; readonly ligne: number; readonly forme: 'ack' | 'throw' | 'throw-classe' };

/** Le code d'un accusé s'écrit en `CALL_ERROR_CODES.X` **ou** en littéral entre quotes —
 *  les deux orthographes vivent dans ce fichier. Ne lire que la première laissait un
 *  refus écrit en littéral INVISIBLE au relevé : trouvé par la mutation qui devait faire
 *  rougir ce cliquet et ne l'a pas fait. */
const CODE_D_ACK = /ack\?\.\(\{\s*success:\s*false,\s*error:\s*\{\s*code:\s*(?:CALL_ERROR_CODES\.)?['"`]?([A-Za-z_][A-Za-z0-9_]*)/g;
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
  for (const match of tranche.matchAll(CODE_D_ACK))
    releves.push({ code: match[1] ?? '', ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'ack' });
  for (const match of tranche.matchAll(CODE_DE_THROW)) {
    const code = match[1] ?? (match[2] ?? '').split(':')[0] ?? '';
    releves.push({ code, ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'throw' });
  }
  for (const match of tranche.matchAll(CLASSE_DE_THROW))
    releves.push({ code: match[1] ?? '', ligne: ligneDe(source, decalage + (match.index ?? 0)), forme: 'throw-classe' });
  return releves;
};

export type RefusDeJointure = {
  readonly avantEcriture: ReadonlyArray<RefusReleve>;
  readonly apresEcriture: ReadonlyArray<RefusReleve>;
};

/**
 * Le gestionnaire `call:join`, coupé à `this.callService.joinCall(` — l'appel qui ÉCRIT —
 * et borné par l'accusé POSITIF, après lequel il n'y a plus de refus à servir.
 */
export const refusDuGestionnaireDeJointure = (fichier: string): RefusDeJointure => {
  const source = readFileSync(fichier, 'utf8');
  const handler = decoupe(source, 'socket.on(CALL_EVENTS.JOIN,', 'socket.on(CALL_EVENTS.LEAVE,');
  const decalage = source.indexOf('socket.on(CALL_EVENTS.JOIN,');
  const ecriture = handler.indexOf('this.callService.joinCall(');
  if (ecriture < 0) throw new Error('appel à joinCall introuvable dans le gestionnaire');
  const succes = handler.indexOf('ack?.({ success: true');
  if (succes < 0) throw new Error('accusé positif introuvable dans le gestionnaire');
  return {
    avantEcriture: relever(handler.slice(0, ecriture), decalage, source),
    apresEcriture: relever(handler.slice(ecriture, succes), decalage + ecriture, source),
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
  };
};
