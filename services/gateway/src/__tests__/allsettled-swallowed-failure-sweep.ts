import { readFileSync } from 'fs';
import { relative } from 'path';

import { blankOutNonCode, walk } from './detached-promise-catch-sweep';

/**
 * **UN `try/catch` AUTOUR D'UN `Promise.allSettled` DONT L'ISSUE EST JETÉE EST
 * UN NO-OP** (#20817).
 *
 * `Promise.allSettled` ne rejette JAMAIS : elle résout toujours, avec un
 * `PromiseSettledResult` par entrée. Une opération refusée est donc « settled
 * as rejected », et si personne ne LIT ce tableau, l'échec n'a plus aucun
 * lecteur — le `catch` ne peut pas se déclencher, et la seule chose qu'il
 * contienne (presque toujours un `logger.error`) ne sort jamais.
 *
 * C'est la famille « une garde conditionnée à ce qu'elle garde est un no-op »
 * (cycle 96), dans la variante qui la rend invisible : **la garde est
 * syntaxiquement présente, bien placée, et le collaborateur ne lève pas.** Elle
 * se relit comme une garde par quiconque passe après.
 *
 * Site d'origine, `AuthHandler._authenticateJWTUser` : la socket entrait dans
 * `connectedUsers` sans sa room `user:` — la clé par laquelle `exceptSeparated`
 * EXCLUT (#20338, #20711) — et sans la moindre trace.
 *
 * ─── CE QUE LE DISCRIMINANT RETIENT, ET POURQUOI ────────────────────────────
 *
 * Deux conditions, et aucune ne suffit seule :
 *
 * 1. **L'issue est JETÉE.** Un `const results = await Promise.allSettled(…)`
 *    juge ses résultats : c'est la forme JUSTE, et elle est majoritaire dans
 *    le paquet. Seule la forme en INSTRUCTION — `await Promise.allSettled(…);`
 *    comme expression entière — n'a aucun lecteur de ses rejets.
 * 2. **Le `catch` CONTIENT quelque chose.** C'est lui qui porte l'affirmation
 *    fausse. Un `catch {}` vide n'affirme rien, donc ne trompe personne — et un
 *    `await allSettled` HORS de tout `try` est la forme honnête du
 *    best-effort : « ces N tâches sont indépendantes, aucune ne doit emporter
 *    les autres », ce que le paquet écrit partout à dessein (`#19956`,
 *    `offlineParticipantQueue`, les éventails de notification…).
 *
 * Sans la condition 1, le balayage rendrait les dizaines de sites qui lisent
 * leur tableau ; sans la condition 2, les dizaines qui n'ont pas de `try` du
 * tout. Dans les deux cas il mesurerait la POPULARITÉ de `allSettled` et non la
 * propriété qu'on garde — l'erreur du cycle 107, dont le balayage fut JETÉ
 * plutôt que gelé.
 *
 * **Ce qu'il ne voit pas, écrit pour que ça cesse d'être un angle mort muet** :
 * un `allSettled` dont le tableau est lu mais dont les `rejected` ne sont pas
 * REGARDÉS (`results.map(r => r.value)`) porte le même défaut, et aucune forme
 * textuelle ne l'en distingue.
 *
 * **La condition 1 est une approximation IMPARFAITE, et dans les deux sens** —
 * la première rédaction de ce doc-comment disait « par le bas », ce que l'audit
 * adversarial du lot a mesuré faux en fabriquant huit fixtures : trois faux
 * NÉGATIFS (un en-tête d'instruction sur la même ligne) et un faux POSITIF (un
 * `allSettled` en position d'argument multi-ligne). Les quatre sont fermés, et
 * les fixtures vivent dans le témoin — mais la leçon reste que **« approximation
 * par le bas » est une affirmation, et qu'elle se mesure** (cycle 94).
 *
 * Reste non vu, et assumé : un `catch` dont le corps n'est qu'un COMMENTAIRE
 * (`catch (e) { /* best effort *\/ }`) n'est pas relevé — les commentaires
 * étant dépouillés, il est indistinguable d'un `catch {}` vide, qui n'affirme
 * rien.
 */
export interface SwallowedSettledFailure {
  /** Chemin relatif à `src/` — jamais un numéro de ligne (règle du cycle 87 bis). */
  readonly file: string;
  /** L'appel, dépouillé et borné, comme clé stable à l'édition. */
  readonly expression: string;
}

/**
 * La clé est L'APPEL, borné à sa parenthèse appariée puis capé — jamais une
 * tranche de N caractères du fichier. Une tranche aveugle avalait le `catch`
 * VOISIN de `offlineParticipantQueue` : la clé d'inventaire dérivait alors à
 * la première reformulation d'un message de journal, c'est-à-dire sur une
 * édition qui ne touche pas le site.
 */
const EXPRESSION_KEY_LENGTH = 80;

/** L'index de la fermante appariée à l'ouvrante de `open`, ou -1. */
function matchPair(code: string, open: number, [opener, closer]: readonly [string, string]): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === opener) depth++;
    else if (code[i] === closer) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** L'index de l'accolade fermante appariée à celle de `open`, ou -1. */
function matchBrace(code: string, open: number): number {
  return matchPair(code, open, ['{', '}']);
}

/** L'appel, de `Promise.allSettled` à sa parenthèse appariée, dépouillé et capé. */
function callKey(raw: string, code: string, at: number): string {
  const open = code.indexOf('(', at);
  const close = matchPair(code, open, ['(', ')']);
  const call = (close < 0 ? raw.slice(at, at + EXPRESSION_KEY_LENGTH) : raw.slice(at, close + 1))
    .replace(/\s+/g, ' ')
    .trim();
  return call.length > EXPRESSION_KEY_LENGTH ? `${call.slice(0, EXPRESSION_KEY_LENGTH)}…` : call;
}

/**
 * Les spans des blocs `try` dont le `catch` CONTIENT du code.
 *
 * Un `finally` seul ne compte pas : il ne prétend pas traiter d'erreur.
 */
function tryBlocksWithHandlingCatch(code: string): readonly { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  const re = /\btry\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const open = code.indexOf('{', m.index);
    const close = matchBrace(code, open);
    if (close < 0) continue;
    const after = code.slice(close + 1);
    const handler = /^\s*catch\s*(\([^)]*\))?\s*\{/.exec(after);
    if (!handler) continue;
    const catchOpen = close + 1 + after.indexOf('{', handler.index);
    const catchClose = matchBrace(code, catchOpen);
    if (catchClose < 0) continue;
    if (code.slice(catchOpen + 1, catchClose).trim().length === 0) continue;
    spans.push({ start: open, end: close });
  }
  return spans;
}

/**
 * Les en-têtes d'instruction qui ne CONSOMMENT pas la valeur de ce qui les
 * suit : `await Promise.allSettled(x)` jette son tableau autant sous un `if`
 * que seul sur sa ligne.
 *
 * L'audit adversarial du lot a mesuré les trois formes que le discriminant
 * manquait, toutes de la même cause — un préfixe d'instruction sur la MÊME
 * ligne désarmait la détection :
 *
 * ```ts
 * try { if (x) await Promise.allSettled(jobs); }                 catch (e) { log(e) }
 * try { if (x) {…} else await Promise.allSettled(jobs); }         catch (e) { log(e) }
 * try { for (const g of groups) await Promise.allSettled(g); }    catch (e) { log(e) }
 * ```
 *
 * Aucun site de cette forme n'existait dans le paquet — **la faille était donc
 * dans la GARANTIE, pas dans l'inventaire**, et c'est le genre de trou qu'un
 * cliquet vert ne signale jamais.
 */
const STATEMENT_HEADS = ['if', 'for', 'while', 'switch'] as const;

/** Retire de la TÊTE du préfixe les en-têtes qui ne consomment pas la valeur. */
function stripStatementHeads(prefix: string): string {
  let rest = prefix.trimStart();
  for (;;) {
    const before = rest;
    rest = rest.replace(/^\}?\s*else\s+/, '').replace(/^do\s+/, '').trimStart();
    const head = STATEMENT_HEADS.find((kw) => new RegExp(`^${kw}\\s*\\(`).test(rest));
    if (head !== undefined) {
      const open = rest.indexOf('(');
      const close = matchPair(rest, open, ['(', ')']);
      if (close >= 0) rest = rest.slice(close + 1).trimStart();
    }
    if (rest === before) return rest;
  }
}

/**
 * L'appel est-il l'expression ENTIÈRE d'une instruction — donc son tableau
 * jeté ?
 *
 * DEUX bornes, et il en faut deux :
 *
 * - **avant** : le texte entre la frontière d'instruction précédente et
 *   l'appel ne doit porter que des en-têtes qui ne consomment pas la valeur,
 *   plus l'`await` (ou le `void`, qui détache — leçon 230). Un `=`, un
 *   `return` ou un spread signent un LECTEUR.
 * - **après** : la parenthèse appariée de l'appel doit être suivie d'une fin
 *   d'instruction (`;` ou `}`). Sans cette seconde borne, un `allSettled` en
 *   position d'ARGUMENT sur sa propre ligne passait pour une instruction —
 *   faux POSITIF mesuré par l'audit sur
 *   `await Promise.all([\n  Promise.allSettled([a]),\n  …])`, dont le résultat
 *   est pourtant lu. C'était le plus coûteux des deux sens, parce que le
 *   cliquet INTERDIT d'inventorier sans raison : son auteur n'aurait eu
 *   AUCUNE réparation correcte à sa disposition.
 */
function resultIsDiscarded(code: string, at: number): boolean {
  let start = at - 1;
  while (start >= 0 && !';{}\n'.includes(code[start])) start--;
  if (!/^\s*(await\s+|void\s+)?$/.test(stripStatementHeads(code.slice(start + 1, at)))) return false;

  const close = matchPair(code, code.indexOf('(', at), ['(', ')']);
  if (close < 0) return false;
  return /^\s*[;}]/.test(code.slice(close + 1));
}

export function sweepSwallowedSettledFailures(srcDir: string): SwallowedSettledFailure[] {
  const found: SwallowedSettledFailure[] = [];
  for (const file of walk(srcDir)) {
    const raw = readFileSync(file, 'utf8');
    const code = blankOutNonCode(raw);
    const spans = tryBlocksWithHandlingCatch(code);
    if (spans.length === 0) continue;

    const re = /Promise\s*\.\s*allSettled\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(code)) !== null) {
      const at = m.index;
      if (!spans.some(({ start, end }) => at > start && at < end)) continue;
      if (!resultIsDiscarded(code, at)) continue;
      found.push({
        file: relative(srcDir, file).split('\\').join('/'),
        expression: callKey(raw, code, at),
      });
    }
  }
  return found;
}
