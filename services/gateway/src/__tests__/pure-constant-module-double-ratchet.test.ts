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
 * `video-call` est VIDE, et c'est l'état à défendre : ses dix doubles sont
 * partis au cycle 281, et les 81 suites concernées (1 242 témoins) sont restées
 * vertes — ils ne remplaçaient RIEN. Quand une ligne reparaît, la réparation
 * est le RETRAIT du double, jamais une entrée d'inventaire.
 *
 * Les deux autres portent leur population MESURÉE le 2026-12-12 — 23 pour
 * `types/socketio-events`, 8 pour `config/message-limits`, comptées en
 * FICHIERS (l'issue comptait des FABRIQUES, donc ses chiffres et ceux-ci ne se
 * comparent pas). Une ligne ne peut que PARTIR : un site qui s'ajoute rougit,
 * et un site réparé doit sortir de la liste (sinon l'inventaire raconte une
 * dette soldée).
 */
const GELES: Readonly<Record<string, readonly string[]>> = {
  'types/video-call': [],
  'config/message-limits': [
    '__tests__/unit/handlers/MessageHandler.atRestEdit.test.ts',
    '__tests__/unit/handlers/MessageHandler.attachmentReplyCitation.test.ts',
    '__tests__/unit/handlers/MessageHandler.core.test.ts',
    '__tests__/unit/handlers/MessageHandler.hybridDeviceLayerAttachments.test.ts',
    '__tests__/unit/handlers/MessageHandler.moderatorEdit.test.ts',
    '__tests__/unit/handlers/MessageHandler.newcomerSlowMode.test.ts',
    '__tests__/unit/handlers/MessageHandler.stickerOnly.test.ts',
    '__tests__/unit/routes/messages-routes.test.ts',
  ],
  'types/socketio-events': [
    '__tests__/unit/handlers/AttachmentReactionHandler.test.ts',
    '__tests__/unit/handlers/ConversationHandler.test.ts',
    '__tests__/unit/routes/conversation-core.test.ts',
    '__tests__/unit/routes/conversation-messages-advanced.delete-e2ee.test.ts',
    '__tests__/unit/routes/conversation-messages-advanced.delete.test.ts',
    '__tests__/unit/routes/conversation-messages-advanced.test.ts',
    '__tests__/unit/routes/conversations-ban.test.ts',
    '__tests__/unit/routes/conversations-delete-for-me.test.ts',
    '__tests__/unit/routes/conversations-leave.test.ts',
    '__tests__/unit/routes/conversations/ban-departed-member.test.ts',
    '__tests__/unit/routes/conversations/ban.test.ts',
    '__tests__/unit/routes/conversations/delete-for-me.test.ts',
    '__tests__/unit/routes/conversations/leave.test.ts',
    '__tests__/unit/routes/links/messages-body-contract.test.ts',
    '__tests__/unit/routes/me/index.test.ts',
    '__tests__/unit/routes/messages-extended.test.ts',
    '__tests__/unit/routes/messages-routes.test.ts',
    '__tests__/unit/routes/messages.test.ts',
    '__tests__/unit/routes/reactions-routes.test.ts',
    '__tests__/unit/services/CallCleanupService.test.ts',
    '__tests__/unit/services/CallService.directCallTurnedGroup.test.ts',
    '__tests__/unit/services/callService-leaveCall.test.ts',
    'socketio/handlers/__tests__/PostReactionHandler.test.ts',
  ],
};

/**
 * Un `jest.mock` de ce module dont la fabrique ne cite PAS `requireActual`.
 *
 * La fenêtre de 1 500 caractères après l'appel est une heuristique, et elle est
 * conservatrice dans le bon sens : trop COURTE, elle publierait un site
 * conforme (une relecture de trop) ; elle ne peut pas blanchir un site fautif,
 * dont la fabrique ne contient le mot nulle part.
 */
export const doublesSansRequireActual = (source: string, cle: string): number => {
  const appel = new RegExp(`jest\\.mock\\(\\s*['"][^'"]*${cle.replace('/', '\\/')}[^'"]*['"]`, 'g');
  let compte = 0;
  for (const trouve of source.matchAll(appel)) {
    const fabrique = source.slice(trouve.index ?? 0, (trouve.index ?? 0) + 1500);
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
const suites = () =>
  walk(SRC, isHandWrittenTest).map((file) => ({ file: relative(SRC, file), source: readFileSync(file, 'utf8') }));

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

  it.each(Object.keys(GELES))('%s : aucun site hors de l’inventaire gelé', (cle) => {
    const geles = new Set(GELES[cle]);
    expect(sitesDe(cle).filter((site) => !geles.has(site))).toEqual([]);
  });

  it.each(Object.keys(GELES))('%s : aucune entrée d’inventaire sans site — une dette soldée se retire', (cle) => {
    const vivants = new Set(sitesDe(cle));
    expect(GELES[cle].filter((site) => !vivants.has(site))).toEqual([]);
  });

  it('`types/video-call` reste à ZÉRO : ses doubles ne remplaçaient rien', () => {
    expect(GELES['types/video-call']).toEqual([]);
    expect(sitesDe('types/video-call')).toEqual([]);
  });
});
