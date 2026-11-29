/**
 * **LE CÂBLAGE de la garde de `mention:created`, balayé — parce qu'un témoin de
 * la FONCTION ne dit rien des SITES qui l'appellent (#20897).**
 *
 * L'audit adversarial de #20897 a mesuré ceci : en rendant UN de ses quatre
 * sites d'appel à la loi du plancher seul — exactement la mutation que le lot
 * nomme comme la sienne — **368 suites et 5 035 témoins restaient VERTS**, les
 * 26 témoins du lot compris. Le lot livrait une garde dont le dépôt ne savait
 * pas qu'elle était branchée.
 *
 * Les deux raisons, et aucune n'est une inattention :
 *
 * - les témoins du lot exercent la LOI (`namedReadersWithheld`, 12 témoins) et
 *   la FONCTION (`emitMentionCreated`, 8 témoins). Le défaut vivait dans
 *   l'espace entre les deux — **le site d'appel** — et c'est l'espace exact où
 *   vivait déjà le défaut d'origine ;
 * - le compilateur ne peut pas le tenir : `{ kind: 'withheld', keys:
 *   blockedReaderKeys(readership) }` satisfait `NamedReaderVerdict` aussi bien
 *   que le verdict composé. **Le type dit la FORME, jamais la PROVENANCE.**
 *
 * > C'est la leçon C3 de l'audit de #20906 — « les projections élargies
 * > n'avaient AUCUN témoin » — rejouée un lot plus tard sur le CÂBLAGE au lieu
 * > de la projection. Le lot qui a écrit cette leçon a reproduit sa forme.
 *
 * ─── Pourquoi un balayage, et pas quatre témoins de comportement ────────────
 *
 * Un témoin par transport prouve le CHEMIN (et il en existe un, sur
 * `PUT /messages/:messageId`). Il ne prouve rien du CINQUIÈME transport, et le
 * doc-comment d'`emitMentionCreated` dit lui-même que l'unité existe parce
 * qu'« un cinquième transport aurait la même occasion de ne pas recopier » le
 * bloc. Le balayage est ce qui tient cette promesse : **inventaire VIDE, et la
 * réparation est de câbler, jamais d'ajouter une ligne.**
 *
 * Il garde DEUX propriétés, qu'il ne faut pas fondre :
 *
 * 1. tout appel d'`emitMentionCreated` passe un `withheld` qui vient de
 *    `namedReadersWithheld` — la PROVENANCE, que le type ne dit pas ;
 * 2. personne n'émet `MENTION_CREATED` sans passer par l'unité partagée.
 *
 * La seconde a un inventaire GELÉ à deux entrées, et c'est une DETTE MESURÉE,
 * pas une autorisation : les deux émetteurs du chemin d'ENVOI, trouvés par le
 * même audit, qui ne portent ni plancher, ni lien, ni appartenance (#20967).
 * Les garder visibles est ce qui forcera la question au prochain lot — les
 * fondre dans le premier inventaire les ferait lire comme « câblés ».
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const GATEWAY_SRC = join(__dirname, '..');

/** L'unité partagée elle-même, et les témoins — ni l'une ni les autres ne sont des appelants. */
const isProductionSource = (path: string): boolean =>
  path.endsWith('.ts')
  && !path.includes('__tests__')
  && !path.endsWith('.test.ts')
  && !path.endsWith('emitMentionCreated.ts');

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sources(full, found);
    else if (isProductionSource(full)) found.push(full);
  }
  return found;
}

/**
 * Le source DÉPOUILLÉ de ses commentaires.
 *
 * Sans cela, l'exemple `ts` du doc-comment de `mentionFanOut.ts` — qui MONTRE
 * la couture que ce cliquet interdit — compte comme un appel, et le balayage
 * « retrouve les commentaires des cycles précédents au lieu des défauts »
 * (§ cliquet des schémas de réponse). Mesuré : l'inventaire rendait
 * `mentionFanOut.ts` DEUX fois.
 *
 * Les chaînes ne sont pas analysées : aucun `emitMentionCreated({` du dépôt ne
 * vit dans un littéral, et deviner la citation coûterait plus que ce que ça
 * garde.
 */
const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/**
 * L'argument d'un appel, lu par équilibrage des accolades depuis `emitMentionCreated({`.
 *
 * Une expression régulière ne suffit pas : l'argument est un objet littéral
 * multi-ligne qui contient lui-même des objets et des fonctions fléchées, et
 * un `.*` glouton avalerait le site suivant.
 */
function callArguments(source: string, marker: string): readonly string[] {
  const calls: string[] = [];
  let from = 0;
  for (;;) {
    const at = source.indexOf(marker, from);
    if (at === -1) return calls;
    let depth = 0;
    let end = at + marker.length - 1;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (char === '{' || char === '(') depth += 1;
      else if (char === '}' || char === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    calls.push(source.slice(at, end + 1));
    from = end + 1;
  }
}

export type MentionWiringFinding = {
  readonly file: string;
  readonly reason: 'no-withheld' | 'withheld-not-from-law';
};

/**
 * Les appels d'`emitMentionCreated` qui ne passent PAS le verdict composé.
 *
 * Doit rester VIDE. Quand il rend quelque chose, la réparation est d'appeler
 * `namedReadersWithheld` au site — il n'y a pas d'appel légitime qui compose son
 * verdict autrement, puisque c'est précisément ce que le défaut faisait.
 */
export function sweepMentionCreatedWiring(root: string = GATEWAY_SRC): readonly MentionWiringFinding[] {
  const findings: MentionWiringFinding[] = [];
  for (const file of sources(root)) {
    const source = withoutComments(readFileSync(file, 'utf8'));
    for (const call of callArguments(source, 'emitMentionCreated({')) {
      const where = relative(root, file);
      // `withheld:` chez les transports, raccourci `withheld,` chez l'éventail
      // (il tient le verdict dans une variable du même nom).
      if (!/\bwithheld\s*[,:}]/.test(call)) {
        findings.push({ file: where, reason: 'no-withheld' });
        continue;
      }
      // La PROVENANCE, et elle se lit au niveau du FICHIER depuis que
      // l'éventail est extrait (#20897) : `mentionFanOut.ts` calcule le verdict
      // dans une variable puis la passe, les trois transports REST le composent
      // en ligne. Les deux formes sont justes ; ce qui ne l'est pas, c'est un
      // `withheld` fabriqué AUTREMENT — ce que l'audit a mesuré invisible.
      if (!/\bnamedReadersWithheld\s*\(/.test(source)) {
        findings.push({ file: where, reason: 'withheld-not-from-law' });
      }
    }
  }
  return findings;
}

/**
 * Les émetteurs de `MENTION_CREATED` qui ne passent pas par l'unité partagée.
 *
 * GELÉ à deux entrées — le chemin d'ENVOI, qui n'a jamais reçu les gardes de
 * l'édition (#20967). Ce n'est pas « décidé large » : c'est « mesuré, pas encore
 * instruit », et les deux phrases ne se confondent pas.
 */
export const RAW_MENTION_EMITTERS: readonly string[] = [
  'socketio/MeeshySocketIOManager.ts',
  'socketio/handlers/MessageHandler.ts',
];

/**
 * Les fichiers qui APPELLENT l'unité partagée — la preuve que le balayage
 * ci-dessus regarde bien quelque chose.
 *
 * Un balayage négatif dont la sonde ne trouve rien reste VERT : il atteste alors
 * le vide. C'est la discipline de `presence-visibility-viewer-aware-guard`, qui
 * « prouve d'abord qu'elle balaie bien ces trois racines ».
 */
export function mentionCreatedCallSites(root: string = GATEWAY_SRC): readonly string[] {
  const sites: string[] = [];
  for (const file of sources(root)) {
    const source = withoutComments(readFileSync(file, 'utf8'));
    const calls = callArguments(source, 'emitMentionCreated({').length;
    for (let index = 0; index < calls; index += 1) sites.push(relative(root, file));
  }
  return sites.sort();
}

/**
 * Qui APPELLE `emitMentionCreated` — les trois transports REST (la route
 * `conversations` en porte deux) et l'éventail partagé.
 *
 * `MessageHandler` n'y est plus : #20897 l'a fait passer par
 * `fanOutMentionCreated` (`socketio/mentionFanOut.ts`), sur refus du budget de
 * taille. C'est l'inventaire des appelants DIRECTS ; `MENTION_FAN_OUT_SITES`
 * tient l'autre entrée.
 */
export const MENTION_CREATED_CALL_SITES: readonly string[] = [
  'routes/conversations/messages-advanced-edit.ts',
  'routes/conversations/messages-advanced-edit.ts',
  'routes/messages-writes.ts',
  'socketio/mentionFanOut.ts',
];

/** Qui passe par l'éventail partagé, qui compose les deux lois lui-même. */
export const MENTION_FAN_OUT_SITES: readonly string[] = ['socketio/handlers/MessageHandler.ts'];

export function mentionFanOutCallSites(root: string = GATEWAY_SRC): readonly string[] {
  const sites: string[] = [];
  for (const file of sources(root)) {
    if (file.endsWith('mentionFanOut.ts')) continue;
    const source = withoutComments(readFileSync(file, 'utf8'));
    const calls = callArguments(source, 'fanOutMentionCreated({').length;
    for (let index = 0; index < calls; index += 1) sites.push(relative(root, file));
  }
  return sites.sort();
}

export function sweepRawMentionEmitters(root: string = GATEWAY_SRC): readonly string[] {
  const emitters: string[] = [];
  for (const file of sources(root)) {
    const source = withoutComments(readFileSync(file, 'utf8'));
    // L'ÉMISSION, pas la mention du nom : `emit(SERVER_EVENTS.MENTION_CREATED`.
    if (/\.emit\(\s*SERVER_EVENTS\.MENTION_CREATED/.test(source)) emitters.push(relative(root, file));
  }
  return emitters.sort();
}
