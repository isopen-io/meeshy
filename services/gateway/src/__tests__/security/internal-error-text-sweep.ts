import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

import { stripComments } from '../../routes/__tests__/response-schema-sweep';

/**
 * Le balayage du TEXTE servi sous un 500 (#24770).
 *
 * Un 500 dit « je ne m'attendais pas à ça ». Par construction, le `message` de
 * l'exception qui l'a provoqué n'a donc pas été écrit pour un client : c'est
 * un chemin disque, une contrainte Prisma, une adresse ZMQ, la phrase d'une
 * bibliothèque. Le servir publie l'intérieur du serveur dans une charge HTTP
 * que n'importe qui peut lire.
 *
 * ## Ce que le balayage juge, et pourquoi il est BLANC
 *
 * Le discriminant n'est pas « le texte cite-t-il `error.message` ? » — ce
 * serait une liste NOIRE, qui porte la seconde affirmation que personne ne
 * vérifie (« ce sont LES formes qui fuient »). Le relevé de #24770 l'a payé :
 * son `grep -rnE "sendInternalError\(reply, *error\.message"` rendait NEUF
 * sites, et il y en avait SEIZE — les sept manquants s'écrivaient
 * `error instanceof Error ? error.message : '…'` (la forme qui a l'air
 * GARDÉE), passaient par une variable locale, ou voyageaient par l'option
 * `message` au lieu de l'argument `error`.
 *
 * La liste est donc BLANCHE et porte sur la FORME DE CE QUI EST SERVI : le
 * texte d'un 500 est un littéral de chaîne, ou un gabarit sans interpolation.
 * Toute autre forme est RAPPORTÉE — y compris celles qui sont sûres : un
 * paramètre de garde partagée, le champ d'un résultat de service. Le balayage
 * ne prétend pas les juger ; il les PUBLIE, et chacune porte sa résolution
 * ÉCRITE dans l'inventaire de son cliquet.
 *
 * ## Les DEUX canaux, pas un
 *
 * `errorResponseSchema` déclare `error` ET `message`, et l'enveloppe pose
 * toujours le second (`message: options?.message || error`). Garder le premier
 * en laissant le second est le défaut de la leçon 275 — « une protection se
 * mesure sur tout ce que la charge TRANSPORTE » — et il était vivant :
 * `routes/attachments/metadata.ts` servait un `error` parfaitement fixe
 * (`'METADATA_FETCH_FAILED'`) avec le texte de l'exception dans son `message`.
 *
 * ## TROIS portes, pas deux
 *
 * `sendInternalError` et `sendError(reply, 500, …)` sont les producteurs
 * DÉCLARÉS. La troisième porte ne passe par aucun des deux : un
 * `reply.status(500).send({ … })` écrit à la main, qui compose l'enveloppe
 * lui-même. Elle a été trouvée en posant au relevé de ce cliquet la question
 * qu'il pose aux autres — *de quoi cette énumération est-elle l'énumération ?*
 * — et elle portait DEUX fuites, dont une dans `validation/helpers.ts`, le
 * valideur PARTAGÉ par des dizaines de routes d'administration et de messages.
 *
 * Un `reply.status(x).send(…)` dont le statut est une VARIABLE n'est pas
 * décidable au balayage : il est rapporté, comme tout ce qui n'est pas un
 * libellé fixe, et sa résolution s'écrit dans l'inventaire.
 *
 * ## Ce que ce balayage a laissé passer, et ce qu'il faut en retenir
 *
 * Son premier jet n'appariait le canal `message` que par `message\s*:`. Le
 * RACCOURCI ES6 `{ message }` n'a pas de deux-points : il ne rendait donc pas
 * « non résolu » (publié) mais `undefined` (**ni jugé ni publié**) — l'inverse
 * exact de la polarité revendiquée deux paragraphes plus haut. Derrière ce
 * trou vivait `routes/voice/translation.ts`, la JUMELLE de l'`errorResponse`
 * que le lot venait de corriger dans le répertoire voisin : cinq routes
 * authentifiées servaient le texte de leurs exceptions pendant que ce cliquet
 * était VERT.
 *
 * > **Une absence de correspondance n'est pas un verdict de sûreté.** Dans un
 * > balayage à liste blanche, toute branche qui rend « rien à signaler » doit
 * > être relue en se demandant *si mon corpus était vide ici, à quoi
 * > ressemblerait ma sortie ?* — c'est la question du relevé de branches
 * > (#24791) portée à une regex. Et l'autre moitié est la règle de la JUMELLE
 * > du `CLAUDE.md` : avant de clore une famille, demander si l'entité corrigée
 * > en a une.
 *
 * ## La portée est le PAQUET, pas un répertoire
 *
 * Le balayage lit tout `services/gateway/src`, moins `utils/response.ts` (le
 * producteur lui-même) et les répertoires de témoins. Déclarer `routes/`
 * serait une affirmation à maintenir — vraie au 2026-12-19, muette le jour où
 * un service rend un 500.
 */

/** Les deux producteurs de 500 du paquet. `sendError` n'est retenu que sur un statut 500 littéral. */
export type InternalErrorChannel = 'error' | 'message';

export type InternalErrorTextSite = {
  readonly file: string;
  readonly line: number;
  /** Lequel des deux champs de l'enveloppe porte ce texte. */
  readonly channel: InternalErrorChannel;
  /** L'expression servie, normalisée en une ligne. */
  readonly expression: string;
};

/** Fin (exclusive) du groupe ouvert à `open`, en sautant les littéraux. */
function matchDelimiter(source: string, open: number): number {
  const closers: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const opener = source[open];
  const closer = closers[opener];
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== c) {
        if (source[j] === '\\') j += 2;
        else j++;
      }
      i = j;
      continue;
    }
    if (c === opener) depth++;
    else if (c === closer) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return source.length;
}

/** Découpe une liste d'arguments au premier niveau de parenthésage. */
function splitArguments(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      current += c;
      while (j < args.length && args[j] !== c) {
        if (args[j] === '\\') {
          current += args[j] + (args[j + 1] ?? '');
          j += 2;
          continue;
        }
        current += args[j];
        j++;
      }
      current += args[j] ?? '';
      i = j;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  if (current.trim().length > 0) parts.push(current);
  return parts.map((p) => p.trim());
}

/** La valeur de la clé `message` d'un objet d'options littéral, ou `undefined`. */
function messageOption(optionsArgument: string | undefined): string | undefined {
  if (optionsArgument === undefined) return undefined;
  if (!optionsArgument.startsWith('{')) return undefined;
  const close = matchDelimiter(optionsArgument, 0);
  const body = optionsArgument.slice(1, close);
  for (const entry of splitArguments(body)) {
    // Le raccourci ES6 `{ message }` n'a PAS de deux-points. L'apparier d'abord,
    // sinon il rend `undefined` — et `undefined` ne veut pas dire « sûr », il
    // veut dire « non jugé ET non publié », soit l'inverse exact de la polarité
    // que ce balayage revendique. C'est ce trou qui a laissé
    // `routes/voice/translation.ts` servir le texte de ses exceptions à cinq
    // routes authentifiées pendant que ce cliquet était VERT (#24770, audit
    // adversarial). Un raccourci se juge sur l'identifiant qu'il nomme.
    if (/^message$/.test(entry.trim())) return 'message';
    const m = /^message\s*:\s*([\s\S]+)$/.exec(entry);
    if (m) return m[1].trim();
  }
  return undefined;
}

/**
 * Un texte SÛR est un littéral de chaîne, ou un gabarit sans interpolation.
 *
 * Rien d'autre n'est déclaré sûr — pas même une concaténation de littéraux :
 * ce qui n'est pas reconnu est rapporté, jamais absous. Une liste blanche
 * échoue en rapportant trop, une liste noire en rapportant trop peu, et seul
 * le second sens ouvre une porte.
 */
export function isFixedLabel(expression: string): boolean {
  const trimmed = expression.trim();
  if (/^'(?:[^'\\]|\\[\s\S])*'$/.test(trimmed)) return true;
  if (/^"(?:[^"\\]|\\[\s\S])*"$/.test(trimmed)) return true;
  if (/^`(?:[^`\\$]|\\[\s\S]|\$(?!\{))*`$/.test(trimmed)) return true;
  return false;
}

/** Le numéro de ligne (1-indexé) de l'offset `index`. */
function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source[i] === '\n') line++;
  }
  return line;
}

/**
 * Résout une variable locale déclarée par un `const` du même fichier.
 *
 * C'est la moitié du relevé que l'issue n'avait pas : `const errorMessage =
 * error instanceof Error ? error.message : 'Unknown error'` puis
 * `sendInternalError(reply, errorMessage)` est le MÊME défaut qu'un
 * `error.message` en ligne, et aucun `grep` ancré sur le site d'appel ne le
 * voit. Même résolution que `response-payload-mismatch` : seul un `const` du
 * fichier, rien d'autre. Un paramètre, un import, un champ d'objet restent
 * irrésolus — donc rapportés.
 */
function resolveLocalConst(code: string, identifier: string): string | undefined {
  if (!/^[A-Za-z_$][\w$]*$/.test(identifier)) return undefined;
  const re = new RegExp(`\\bconst\\s+${identifier}\\s*(?::[^=]+)?=\\s*([^;\\n]+)`, 'g');
  const found: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) found.push(m[1].trim());
  if (found.length !== 1) return undefined;
  return found[0];
}

/** Tous les textes servis sous un 500 par un fichier, qui ne sont pas des libellés fixes. */
export function scanInternalErrorTexts(source: string, file: string): ReadonlyArray<InternalErrorTextSite> {
  const code = stripComments(source);
  const sites: InternalErrorTextSite[] = [];

  const report = (index: number, channel: InternalErrorChannel, raw: string) => {
    const expression = raw.replace(/\s+/g, ' ').trim();
    const resolved = resolveLocalConst(code, expression);
    const judged = resolved ?? expression;
    if (isFixedLabel(judged)) return;
    sites.push({ file, line: lineOf(code, index), channel, expression });
  };

  const rawRe = /\breply\s*\.\s*(?:status|code)\s*\(\s*([^)]*?)\s*\)\s*\.\s*send\s*\(/g;
  let raw: RegExpExecArray | null;
  while ((raw = rawRe.exec(code)) !== null) {
    const statusArgument = raw[1].trim();
    if (/^[1-9]\d{2}$/.test(statusArgument) && statusArgument !== '500') continue;

    const open = raw.index + raw[0].length - 1;
    const close = matchDelimiter(code, open);
    const body = splitArguments(code.slice(open + 1, close))[0];
    if (body === undefined || !body.startsWith('{')) continue;

    const entries = splitArguments(body.slice(1, matchDelimiter(body, 0)));
    for (const channel of ['error', 'message'] as const) {
      const entry = entries.find((e) => new RegExp(`^${channel}\\s*:`).test(e));
      if (entry === undefined) continue;
      report(raw.index, channel, entry.replace(new RegExp(`^${channel}\\s*:\\s*`), ''));
    }
  }

  const callRe = /\b(sendInternalError|sendError)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(code)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = matchDelimiter(code, open);
    const args = splitArguments(code.slice(open + 1, close));

    const isSendError = m[1] === 'sendError';
    if (isSendError && args[1]?.trim() !== '500') continue;

    const errorArgument = isSendError ? args[2] : args[1];
    const optionsArgument = isSendError ? args[3] : args[2];

    if (errorArgument !== undefined) report(m.index, 'error', errorArgument);

    const message = messageOption(optionsArgument);
    if (message !== undefined) report(m.index, 'message', message);
  }

  return sites;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== '__tests__' && entry !== 'node_modules') walk(full, acc);
    } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts') && !entry.endsWith('.test.ts')) {
      acc.push(full);
    }
  }
  return acc;
}

/** Tout `services/gateway/src`, moins le producteur lui-même et les témoins. */
export function sweepInternalErrorTexts(srcDir: string): ReadonlyArray<InternalErrorTextSite> {
  return walk(srcDir)
    .filter((full) => relative(srcDir, full) !== join('utils', 'response.ts'))
    .flatMap((full) => scanInternalErrorTexts(readFileSync(full, 'utf8'), relative(srcDir, full)));
}
