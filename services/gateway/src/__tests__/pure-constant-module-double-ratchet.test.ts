/**
 * UN DOUBLE PARTIEL D'UN MODULE DE CONSTANTES PURES NE PEUT PLUS ENTRER
 * (#22130, suite de #22029).
 *
 * DEUX modules du paquet partagé n'exposent que des TYPES et des CONSTANTES :
 * `types/video-call` (`CALL_EVENTS`, `CALL_TERMINAL_STATUSES`) et
 * `types/socketio-events` (`SERVER_EVENTS`, `CLIENT_EVENTS`, `ROOMS`). Les
 * doubler ne remplace aucun comportement : cela RÉÉNUMÈRE une table à la main,
 * et tout ce que la table gagne ensuite arrive `undefined`.
 *
 * Pour eux, la bonne réponse n'est même pas `jest.requireActual` : c'est **pas
 * de double du tout** (règle du cycle 104). Un lot qui les convertirait à
 * `requireActual` aurait raté la conclusion.
 *
 * ## Le troisième n'est PAS de cette espèce, et #22130 le classait à tort
 *
 * `config/message-limits` est un module de la PASSERELLE, pas du paquet
 * partagé, et il n'expose pas que des constantes : `validateMessageLength`,
 * `shouldConvertToTextAttachment` et `canTranslateMessage` sont des FONCTIONS.
 * Le doubler peut donc être légitime — on remplace une décision, pas une table
 * — et sa bonne forme est `requireActual` + surcharge CIBLÉE, jamais le
 * retrait. Mesuré en écrivant ce cliquet ; l'issue l'avait rangé parmi les
 * « modules de constantes pures ».
 *
 * Ce qu'il garde pour lui est donc plus faible et reste utile : **aucun double
 * partiel NEUF**. Un harnais qui réénumère `MESSAGE_LIMITS` à la main perd
 * chaque borne ajoutée ensuite, que son intention porte sur les fonctions ou
 * non.
 *
 * ## Deux pannes MESURÉES, pas des hypothèses
 *
 * - **cycle 93** — un double de `api-schemas` listant deux schémas à la main a
 *   rendu `undefined` à une composition au chargement du module : **154 témoins
 *   ont cessé de se charger**.
 * - **cycle 104** — un double de `socketio-events` énumérant 27 constantes de
 *   `SERVER_EVENTS` n'avait pas la 28e, `COMMENT_UNLIKED` :
 *   `broadcastCommentUnliked` émettait un événement au nom **`undefined`** sur
 *   ses DEUX adresses, et son témoin était VERT — il assertait les rooms,
 *   jamais le NOM.
 *
 * Et les deux issues sont ASYMÉTRIQUES : le harnais rougit en nommant la cause
 * (cas chanceux), ou la constante `undefined` traverse un chemin tolérant et
 * **la garde se tait**. Le symptôme est alors un vert sur une règle qui ne
 * s'applique plus.
 *
 * ## Ce que ce cliquet NE garde pas
 *
 * `api-schemas` (49 fichiers mesurés le 2026-12-12) reste hors de portée : ses
 * schémas sont FAITS RESPECTER par `fast-json-stringify`, donc les retirer
 * demande une relecture par route, et l'arbitrage est déjà instruit par #4649
 * (dont la mesure dit que 84 des 87 suites restaient vertes sans leur bouchon).
 * Le dire ici plutôt que l'inclure : un cliquet dont l'inventaire compte 49
 * dettes d'un seul module n'interdit plus rien d'utile.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative } from 'path';
import { isHandWrittenTest, walk } from './helpers/file-size-sweep';

const SRC = join(__dirname, '..');

/**
 * `video-call` et `types/socketio-events` sont VIDES, et c'est l'état à
 * défendre. Les dix doubles de `video-call` sont partis au cycle 281 (81 suites,
 * 1 242 témoins restés verts) ; les **vingt-trois** de `types/socketio-events`
 * au cycle 285 (23 suites, **980 témoins restés verts**). Dans les deux cas ils
 * ne remplaçaient RIEN : le module n'expose que des constantes et des fabriques
 * de noms de room, et aucune suite n'en pilotait la valeur.
 *
 * Le pire de ces vingt-trois déclarait **deux** constantes de `SERVER_EVENTS`
 * sur près de deux cents (`conversations/ban.test.ts`) : tout autre nom
 * d'événement touché par le code sous test arrivait `undefined`, et une émission
 * au nom `undefined` ne fait tomber aucun témoin qui n'assert que la room
 * (cycle 104). Quand une ligne reparaît, la réparation est le RETRAIT du double,
 * jamais une entrée d'inventaire.
 *
 * `config/message-limits` est VIDE aussi, et par l'AUTRE remède : il exporte
 * une table ET trois fonctions, et une suite peut légitimement vouloir en
 * piloter une — ses seize doubles portent donc `requireActual` plus leur
 * surcharge ciblée, jamais un retrait. Les vingt-et-une suites concernées (844
 * témoins) sont restées vertes.
 *
 * **Les trois populations ont été mesurées deux fois, et le premier compte était
 * faux dans le sens qui rassure** : 23 au lieu de 30 pour `types/socketio-events`,
 * 8 au lieu de 16 pour `config/message-limits`. La cause était la fenêtre de
 * taille fixe du discriminant (voir `doublesSansRequireActual`), qui blanchissait
 * un site par le `requireActual` de son VOISIN. Une ligne ne peut que PARTIR :
 * un site qui s'ajoute rougit, et un site réparé doit sortir de la liste (sinon
 * l'inventaire raconte une dette soldée).
 */
const GELES: Readonly<Record<string, readonly string[]>> = {
  'types/video-call': [],
  'config/message-limits': [],
  'types/socketio-events': [],
};

/**
 * L'appel `jest.mock(...)` ENTIER, lu par équilibrage des parenthèses depuis
 * l'ouvrante. Rend la fin de la source si l'appel n'est pas refermé — un
 * fichier non refermé ne compile pas, et il vaut mieux publier le site que le
 * blanchir.
 */
const fabriqueDe = (source: string, debut: number): string => {
  const ouvrante = source.indexOf('(', debut);
  if (ouvrante === -1) return source.slice(debut);
  let profondeur = 0;
  for (let i = ouvrante; i < source.length; i += 1) {
    if (source[i] === '(') profondeur += 1;
    else if (source[i] === ')') {
      profondeur -= 1;
      if (profondeur === 0) return source.slice(debut, i + 1);
    }
  }
  return source.slice(debut);
};

/**
 * Un `jest.mock` de ce module dont la fabrique ne cite PAS `requireActual`.
 *
 * **La fabrique se lit par ÉQUILIBRAGE des parenthèses**, de l'ouvrante de
 * `jest.mock(` à sa fermante — pas par une fenêtre de taille fixe.
 *
 * La version d'origine prenait 1 500 caractères après l'appel, et son
 * doc-comment affirmait qu'elle était « conservatrice dans le bon sens » :
 * trop courte elle publierait un site conforme, mais « elle ne peut pas
 * blanchir un site fautif, dont la fabrique ne contient le mot nulle part ».
 * **Mesuré FAUX au cycle 285, et dans le sens qui ouvre la porte** : la fenêtre
 * franchit la fin de la fabrique et attrape le `requireActual` du `jest.mock`
 * VOISIN — celui du double de limiteur, trois lignes plus bas — ou même le mot
 * dans un COMMENTAIRE. Huit doubles partiels de `config/message-limits`
 * étaient ainsi certifiés conformes ; la population réelle était SEIZE, pas
 * huit.
 *
 * > Une fenêtre de taille fixe ne blanchit pas un site par ce qu'il contient,
 * > mais par ce que son VOISIN contient — et c'est indétectable depuis le site
 * > examiné. Un discriminant qui COUPE son entrée juge autre chose que son
 * > entrée (même leçon que le type tronqué à sa virgule, #22161).
 */
export const doublesSansRequireActual = (source: string, cle: string): number => {
  const appel = new RegExp(`jest\\.mock\\(\\s*['"][^'"]*${cle.replace('/', '\\/')}[^'"]*['"]`, 'g');
  let compte = 0;
  for (const trouve of source.matchAll(appel)) {
    const fabrique = fabriqueDe(source, trouve.index ?? 0);
    if (!fabrique.includes('requireActual')) compte += 1;
  }
  return compte;
};

/**
 * `isHandWrittenTest` et non le défaut de `walk` : celui-ci est
 * `isHandWrittenSource`, qui EXCLUT tout ce qui vit sous un `__tests__` —
 * c'est-à-dire exactement ce qu'on veut lire. Mesuré en l'écrivant : avec le
 * défaut, le balayage rendait zéro site et les deux règles d'inventaire
 * tombaient en annonçant 31 dettes soldées qui ne l'étaient pas.
 */
/**
 * CE fichier est exclu : son témoin de discriminant porte, en littéraux, une
 * fabrique fautive et une fabrique conforme. Sans l'exclusion, le balayage se
 * nomme lui-même comme un site — et `types/video-call`, dont l'état à défendre
 * est ZÉRO, rougirait sur sa propre démonstration. Même espèce que le témoin de
 * site unique de la loi de négation, qui compose son motif à l'exécution.
 */
const CE_FICHIER = 'pure-constant-module-double-ratchet.test.ts';

const suites = () =>
  walk(SRC, isHandWrittenTest)
    .filter((file) => !file.endsWith(CE_FICHIER))
    .map((file) => ({ file: relative(SRC, file), source: readFileSync(file, 'utf8') }));

const sitesDe = (cle: string): readonly string[] =>
  suites()
    .filter(({ source }) => doublesSansRequireActual(source, cle) > 0)
    .map(({ file }) => file)
    .sort();

describe('aucun double partiel neuf d’un module de constantes pures (#22130)', () => {
  it('le balayage lit bien les suites — une mesure vide passerait au vert', () => {
    const lues = suites();
    expect(lues.length).toBeGreaterThan(1000);
    expect(lues.some(({ file }) => file.endsWith('.test.ts'))).toBe(true);
  });

  it('il RECONNAÎT la forme fautive, et ne compte pas la forme conforme', () => {
    const fautif = "jest.mock('@meeshy/shared/types/video-call', () => ({ CALL_EVENTS: { ENDED: 'call:ended' } }));";
    const conforme = "jest.mock('@meeshy/shared/types/video-call', () => ({ ...jest.requireActual('@meeshy/shared/types/video-call'), CALL_EVENTS: { ENDED: 'x' } }));";
    expect(doublesSansRequireActual(fautif, 'types/video-call')).toBe(1);
    expect(doublesSansRequireActual(conforme, 'types/video-call')).toBe(0);
  });

  it('il ne se laisse PAS blanchir par le `requireActual` du `jest.mock` VOISIN', () => {
    // La forme exacte qui certifiait huit doubles de `message-limits` : une
    // fabrique fautive, puis un voisin conforme à quelques lignes. Avec une
    // fenêtre de taille fixe, le mot était dans la fenêtre et le site passait.
    const avecVoisin = [
      "jest.mock('@meeshy/shared/types/video-call', () => ({ CALL_EVENTS: { ENDED: 'call:ended' } }));",
      '',
      "jest.mock('../../../utils/socket-rate-limiter', () => {",
      // Les chemins sont ceux que CE fichier résoudrait : le garde #6519
      // relève tout `requireActual` et vérifie que sa cible se charge DEPUIS le
      // fichier qui la déclare, littéral de démonstration compris.
      "  const { limiterModuleDouble } = jest.requireActual('./helpers/socket-rate-limiter-double');",
      "  return limiterModuleDouble({ actual: jest.requireActual('../utils/socket-rate-limiter') });",
      '});',
    ].join('\n');

    expect(doublesSansRequireActual(avecVoisin, 'types/video-call')).toBe(1);
  });

  it('il ne se laisse pas blanchir par le mot dans un COMMENTAIRE qui suit', () => {
    const avecCommentaire = [
      "jest.mock('@meeshy/shared/types/video-call', () => ({ CALL_EVENTS: { ENDED: 'call:ended' } }));",
      '',
      '// `requireActual` pour les CONSTANTES : ce double ne porte que ce que la suite pilote.',
    ].join('\n');

    expect(doublesSansRequireActual(avecCommentaire, 'types/video-call')).toBe(1);
  });

  it.each(Object.keys(GELES))('%s : aucun site hors de l’inventaire gelé', (cle) => {
    const geles = new Set(GELES[cle]);
    expect(sitesDe(cle).filter((site) => !geles.has(site))).toEqual([]);
  });

  it.each(Object.keys(GELES))('%s : aucune entrée d’inventaire sans site — une dette soldée se retire', (cle) => {
    const vivants = new Set(sitesDe(cle));
    expect(GELES[cle].filter((site) => !vivants.has(site))).toEqual([]);
  });

  it.each(Object.keys(GELES))('%s : l’inventaire est VIDE, et c’est l’état à défendre', (cle) => {
    expect(GELES[cle]).toEqual([]);
    expect(sitesDe(cle)).toEqual([]);
  });
});
