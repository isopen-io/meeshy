/**
 * **LA PASSERELLE CONFRONTE SES PROPRES REFUS DE `call:join` À LA LOI QUI LES CLASSE**
 * (#23458, #23460).
 *
 * ## Ce que ce cliquet garde, et pourquoi il vit ICI
 *
 * `packages/shared/types/call-join-refusal.ts` dit ce qu'un refus de `call:join` PROUVE,
 * et les clients en déduisent s'ils doivent quitter une participation peut-être créée.
 * Sa table est une ÉNUMÉRATION, donc elle porte deux affirmations : « ces codes sont
 * classés ainsi » (vérifiable chez elle) et **« ce sont les refus que `call:join`
 * rend »** — celle que personne ne relit (leçon 261). La seconde ne peut se vérifier que
 * là où les refus sont ÉCRITS : ici.
 *
 * ## La direction qu'il garde est la DANGEREUSE
 *
 * Un code classé « preuve » rend un départ facultatif. S'il devenait atteignable APRÈS
 * l'écriture de la participation, le client renoncerait à un départ qu'il doit, et la
 * ligne resterait — une présence que les autres voient et qu'aucun des quatre niveaux de
 * `CallCleanupService` ne balaie (ils terminent une SESSION, aucun ne balaie par
 * PARTICIPANT). **Le symptôme est muet.** D'où la règle centrale : rien de ce qui est
 * relevé après l'écriture ne peut être une preuve, à une exception DÉCLARÉE près.
 *
 * ## Sa limite, écrite
 *
 * Il lit une SOURCE : les codes en littéral, en `CALL_ERROR_CODES.X`, et le NOM des
 * classes d'erreur (sans quoi `CallAlreadyEndedError` — `CALL_ENDED`, la preuve la plus
 * employée — serait invisible). Il ne lit pas une valeur calculée, et le `catch` du
 * gestionnaire en est une : son code est le premier segment du MESSAGE de l'erreur
 * attrapée. C'est exactement pour ce cas que le défaut de la loi est `sans-preuve`, et
 * c'est pour cela que ce cliquet n'a pas à le juger.
 *
 * @jest-environment node
 */

import { describe, expect, it } from '@jest/globals';
import { classerRefusDeJointure } from '@meeshy/shared/types/call-join-refusal';
import { resolve as resolvePath } from 'node:path';

import { APPELS_INTERDITS_APRES_ECRITURE, refusDeJoinCallAttempt, refusDuGestionnaireDeJointure, type RefusReleve } from '../helpers/call-join-refusal-sweep';

const SRC = resolvePath(__dirname, '..', '..');
const GESTIONNAIRE = resolvePath(SRC, 'socketio', 'call-join-event.ts');
const SERVICE = resolvePath(SRC, 'services', 'CallService.ts');

/**
 * Le code que sert chaque CLASSE d'erreur de refus. Une classe non inventoriée est un
 * rouge : son code est hors de portée de toute lecture de littéral, donc elle entrerait
 * en silence dans l'une ou l'autre tranche.
 */
const CODE_DES_CLASSES: Readonly<Record<string, string>> = {
  CallAlreadyEndedError: 'CALL_ENDED',
};

/**
 * **L'UNIQUE PREUVE ADMISE APRÈS L'ÉCRITURE, ET SA RAISON.**
 *
 * `CALL_STATE_CONFLICT` est levé par `joinCallAttempt` APRÈS son `$transaction`, et il
 * reste une preuve qu'aucune ligne n'existe — parce que la transaction a été ANNULÉE :
 * la branche qui mène à ce code exige `outcome === 'conflict'`, c'est-à-dire soit un
 * `lock.count === 0` qui JETTE depuis l'intérieur de la transaction, soit un `P2034` que
 * MongoDB rend en abandonnant la sienne. Les deux défont le `tx.callParticipant.create`
 * qui les précède. Et il n'est levé qu'à la SECONDE tentative, la première se rejouant
 * sur un état frais.
 *
 * Toute autre entrée ici serait une exception à instruire, pas une ligne à ajouter.
 */
const PREUVES_ADMISES_APRES_ECRITURE: Readonly<Record<string, ReadonlyArray<string>>> = {
  'services/CallService.ts': ['CALL_STATE_CONFLICT'],
};

/**
 * **CE QU'UNE FONCTION APPELÉE LÈVE EST INVISIBLE À UN RELEVÉ DE LITTÉRAUX** (#23537), et
 * c'est par là que `CALL_NOT_FOUND` — un code du jeu de PREUVE — est devenu atteignable
 * après l'écriture, via la relecture `getCallSession`.
 *
 * La liste d'appels INTERDITS ne fermait que le cas connu. C'est une énumération, donc
 * elle porte la seconde affirmation que personne ne vérifie — « ce sont LES appels
 * dangereux » (leçon 261). L'inventaire ci-dessous l'inverse : le relevé rend TOUS les
 * appels de code du dépôt faits après l'écriture, et chacun doit être DÉCLARÉ. Un appel
 * neuf non déclaré est un ROUGE, et c'est le but — il force à lire ce qu'il lève, dans
 * le lot qui l'ajoute.
 *
 * Les quatre verdicts, et ce qu'ils engagent :
 *
 * | verdict | ce qu'il affirme |
 * |---|---|
 * | `aucune-levee` | ce code ne peut pas lever — mesuré sur sa source |
 * | `levee-non-classee` | il peut lever, et aucun code classé ne peut en sortir |
 * | `preuve-admise` | il peut lever un code du jeu de preuve, et c'est JUSTE ici |
 * | `frontiere` | c'est l'écriture elle-même, la borne de la tranche |
 */
const APPELS_POST_ECRITURE_DECLARES: Readonly<Record<string, { readonly verdict: string; readonly raison: string }>> = {
  'deps.callService.joinCall': { verdict: 'frontiere', raison: "l'écriture elle-même : la borne qui définit la tranche" },
  'deps.cancelDisconnectGrace': { verdict: 'aucune-levee', raison: 'lit une Map, annule un minuteur, journalise — aucune levée possible' },
  'socket.join': { verdict: 'levee-non-classee', raison: "erreur d'adaptateur Socket.IO : son message n'est le préfixe d'aucun code connu" },
  'deps.callHolders.refusesJoin': { verdict: 'aucune-levee', raison: 'lit une Map ; un échec de `fetchSockets` est avalé et rend faux (#25742)' },
  'deps.callHolders.refusesReturn': { verdict: 'aucune-levee', raison: 'lecture et écriture de la tenue, échecs avalés (magasin, `fetchSockets`) : salle illisible, rend faux (#26712)' },
  'deps.callHolders.choose': { verdict: 'aucune-levee', raison: 'écriture de la tenue, magasin muet replié sur la mémoire du nœud, aucune levée (#26712)' },
  dismissLosingDevice: { verdict: 'levee-non-classee', raison: "sort de la salle et émet : seule une erreur d'adaptateur Socket.IO, préfixe d'aucun code connu (#26712)" },
  'deps.callHolders.joinsBesideHolder': { verdict: 'aucune-levee', raison: 'lecture de la tenue et de la salle, échecs avalés (magasin, `fetchSockets`) : rend faux, l’arrivée s’annonce (#26717)' },
  'hasUserAlreadyAnswered': { verdict: 'aucune-levee', raison: 'fonction pure sur la session déjà lue : dit si ce compte avait décroché, pour marquer la reprise (#26247)' },
  'socket.emit': { verdict: 'levee-non-classee', raison: "erreur d'adaptateur Socket.IO : son message n'est le préfixe d'aucun code connu" },
  'socket.leave': { verdict: 'levee-non-classee', raison: "erreur d'adaptateur Socket.IO : son message n'est le préfixe d'aucun code connu" },
  evictStaleSameUserSockets: { verdict: 'levee-non-classee', raison: 'aucun `throw` dans `socketio/call-room-eviction.ts` (mesuré) ; un échec de `fetchSockets` porte un message d\'adaptateur' },
  resolveParticipantAvatar: { verdict: 'aucune-levee', raison: 'projection pure du participant vers son avatar' },
  isTransientWriteConflict: { verdict: 'aucune-levee', raison: 'prédicat pur sur le code Prisma `P2034`' },
  'this.joinCallAttempt': {
    verdict: 'preuve-admise',
    raison: "la RÉCURSION de la seconde tentative : elle peut lever `CALL_STATE_CONFLICT`, et c'est juste — la tentative en conflit a jeté depuis sa transaction, donc aucune ligne ne subsiste",
  },
  'this.turnCredentialService.generateCredentials': {
    verdict: 'levee-non-classee',
    raison: "les deux `throw` de `TURNCredentialService` sont dans son CONSTRUCTEUR (validation du secret au démarrage) et portent un message `[SECURITY] …` ; la génération elle-même est un HMAC",
  },
  'this.sessionReadBackAfterJoinWrite': {
    verdict: 'levee-non-classee',
    raison: "son objet MÊME est de convertir toute levée de `getCallSession` en un message qui n'est le préfixe d'aucun code connu (#23458)",
  },
  'deps.peerReconnection.rejoined': { verdict: 'levee-non-classee', raison: "aucun `throw` dans `socketio/call-peer-reconnection.ts` (mesuré) ; seule une erreur d'adaptateur Socket.IO à l'émission pourrait sortir, et son message n'est le préfixe d'aucun code connu" },
  'this.activeCallClaim.notifyChanged': { verdict: 'aucune-levee', raison: 'son corps entier est dans un `try/catch` qui journalise et avale (mesuré)' },
};

const tranchesApres = () =>
  [
    ['socketio/call-join-event.ts', refusDuGestionnaireDeJointure(GESTIONNAIRE).apresEcriture],
    ['services/CallService.ts', refusDeJoinCallAttempt(SERVICE).apresEcriture],
  ] as const;

const codeDe = (releve: RefusReleve): string => (releve.forme === 'throw-classe' ? CODE_DES_CLASSES[releve.code] ?? `CLASSE NON INVENTORIÉE: ${releve.code}` : releve.code);

describe('les refus de call:join, confrontés à la loi qui les classe (#23458, #23460)', () => {
  it('le relevé VOIT les refus des deux côtés de l’écriture — sinon les règles ne diraient rien', () => {
    const handler = refusDuGestionnaireDeJointure(GESTIONNAIRE);
    const service = refusDeJoinCallAttempt(SERVICE);

    expect(handler.avantEcriture.map(codeDe)).toEqual([
      'NOT_AUTHENTICATED',
      'PERMISSION_DENIED',
      'RATE_LIMIT_EXCEEDED',
      'VALIDATION_ERROR',
      'NOT_A_PARTICIPANT',
    ]);
    expect(handler.apresEcriture.map(codeDe)).toEqual(['Participant not found after joining']);
    expect(service.avantEcriture.map(codeDe).sort()).toEqual(['CALL_ENDED', 'CALL_NOT_FOUND', 'MAX_PARTICIPANTS_REACHED', 'NOT_A_PARTICIPANT', 'NOT_A_PARTICIPANT']);
    expect(service.apresEcriture.map(codeDe)).toEqual(['CALL_STATE_CONFLICT']);
  });

  it('toute CLASSE d’erreur de refus est inventoriée avec son code', () => {
    const classes = [refusDuGestionnaireDeJointure(GESTIONNAIRE), refusDeJoinCallAttempt(SERVICE)]
      .flatMap((releve) => [...releve.avantEcriture, ...releve.apresEcriture])
      .filter((releve) => releve.forme === 'throw-classe')
      .map((releve) => releve.code);

    expect(classes.length).toBeGreaterThan(0);
    expect(classes.filter((classe) => CODE_DES_CLASSES[classe] === undefined)).toEqual([]);
  });

  /**
   * LA RÈGLE CENTRALE. Un refus relevé APRÈS l'écriture ne peut pas être une preuve —
   * hors l'exception déclarée, qui porte sa raison.
   */
  it('AUCUN refus postérieur à l’écriture n’est une preuve, hors l’exception déclarée', () => {
    const fautifs = tranchesApres().flatMap(([fichier, releves]) =>
      releves
        .filter((releve) => releve.forme !== 'illisible')
        .map((releve) => ({ fichier, ligne: releve.ligne, code: codeDe(releve), classe: classerRefusDeJointure(codeDe(releve)) }))
        .filter((site) => site.classe !== 'sans-preuve' && !(PREUVES_ADMISES_APRES_ECRITURE[fichier] ?? []).includes(site.code))
    );

    expect(fautifs).toEqual([]);
  });

  /**
   * **UN REFUS QU'ON NE PEUT PAS CLASSER NE PEUT PAS ÊTRE DÉCLARÉ SÛR.** Trois évasions
   * ont été MESURÉES contre le premier jet de ce cliquet, chacune le laissant vert : un
   * code en littéral entre quotes, un `code:` qui n'est pas la première clé, et un
   * `throw new Error(CALL_ERROR_CODES.X + ': …')`. Les deux premières sont désormais
   * lues ; la troisième ne peut pas l'être par un relevé de source, donc elle est
   * PUBLIÉE `illisible` et refusée de ce côté-ci de l'écriture.
   */
  it('aucun refus ILLISIBLE du côté post-écriture — un code non lisible ne se déclare pas sûr', () => {
    const illisibles = tranchesApres().flatMap(([fichier, releves]) =>
      releves.filter((releve) => releve.forme === 'illisible').map((releve) => ({ fichier, ligne: releve.ligne }))
    );

    expect(illisibles).toEqual([]);
  });

  /**
   * **CE QU'UNE FONCTION APPELÉE LÈVE EST INVISIBLE À TOUT RELEVÉ DE LITTÉRAUX**, et
   * c'est par là que `CALL_NOT_FOUND` — un code du jeu de PREUVE — est devenu
   * atteignable après l'écriture : la relecture `getCallSession` le lève quand son
   * `findUnique` rend `null`, ce qu'une lecture servie par un secondaire en retard
   * produit. Le cliquet n'infère rien ; il interdit nommément cet appel dans la tranche
   * post-écriture, chaque interdit portant sa raison.
   */
  it('aucun APPEL interdit dans la tranche post-écriture', () => {
    expect(APPELS_INTERDITS_APRES_ECRITURE.length).toBeGreaterThan(0);
    expect([
      ...refusDuGestionnaireDeJointure(GESTIONNAIRE).appelsInterdits,
      ...refusDeJoinCallAttempt(SERVICE).appelsInterdits,
    ]).toEqual([]);
  });

  /**
   * LA RÈGLE QUI REMPLACE L'ÉNUMÉRATION PAR UNE DÉCLARATION (#23537). Le relevé rend
   * TOUS les appels de code du dépôt faits après l'écriture ; un appel non déclaré est
   * un rouge, et c'est ce qui force à lire ce qu'il lève dans le lot qui l'ajoute.
   */
  it('le relevé VOIT les appels de domaine des deux tranches — sinon la règle ne dirait rien', () => {
    const handler = refusDuGestionnaireDeJointure(GESTIONNAIRE).appelsDeDomaine.map((site) => site.appel);
    const service = refusDeJoinCallAttempt(SERVICE).appelsDeDomaine.map((site) => site.appel);

    expect(handler).toContain('deps.callService.joinCall');
    expect(handler).toContain('evictStaleSameUserSockets');
    expect(service).toContain('this.sessionReadBackAfterJoinWrite');
    expect(service.length + handler.length).toBeGreaterThan(5);
  });

  it('il ne compte PAS un appel de méthode sur une valeur locale — ce n’est pas du code du dépôt', () => {
    const tous = [
      ...refusDuGestionnaireDeJointure(GESTIONNAIRE).appelsDeDomaine,
      ...refusDeJoinCallAttempt(SERVICE).appelsDeDomaine,
    ].map((site) => site.appel);

    for (const bruit of ['find', 'has', 'then', 'info', 'warn', 'create', 'updateMany', 'findFirst'])
      expect(tous).not.toContain(bruit);
  });

  it('TOUT appel de domaine de la tranche post-écriture est DÉCLARÉ, avec son verdict et sa raison', () => {
    const nonDeclares = [
      ...refusDuGestionnaireDeJointure(GESTIONNAIRE).appelsDeDomaine,
      ...refusDeJoinCallAttempt(SERVICE).appelsDeDomaine,
    ].filter((site) => APPELS_POST_ECRITURE_DECLARES[site.appel] === undefined);

    expect(nonDeclares).toEqual([]);
  });

  it('chaque déclaration porte un verdict connu et une raison non vide', () => {
    const fautives = Object.entries(APPELS_POST_ECRITURE_DECLARES).filter(
      ([, { verdict, raison }]) => !['aucune-levee', 'levee-non-classee', 'preuve-admise', 'frontiere'].includes(verdict) || raison.trim().length < 20
    );

    expect(fautives).toEqual([]);
  });

  /**
   * **UNE DÉCLARATION PÉRIMÉE EST PIRE QU'UNE DÉCLARATION ABSENTE** : elle rend le
   * cliquet vert pour un appel que le code ne fait plus, donc elle masque le rétrécissement
   * de la tranche autant que son élargissement. L'inventaire ne porte donc QUE des appels
   * réellement présents.
   */
  it('aucune déclaration ne survit à l’appel qu’elle décrit', () => {
    const presents = new Set(
      [
        ...refusDuGestionnaireDeJointure(GESTIONNAIRE).appelsDeDomaine,
        ...refusDeJoinCallAttempt(SERVICE).appelsDeDomaine,
      ].map((site) => site.appel)
    );

    expect(Object.keys(APPELS_POST_ECRITURE_DECLARES).filter((appel) => !presents.has(appel))).toEqual([]);
  });

  /**
   * LA SECONDE AFFIRMATION DE LA TABLE. Un refus opposé AVANT l'écriture prouve
   * qu'aucune ligne n'existe : s'il tombait dans `sans-preuve`, un client paierait un
   * départ inutile — un aller-retour, un `call:error` en retour, et un jeton sur le seau
   * `CALL_LEAVE` de 20/min que `call:end` PARTAGE avec le vrai raccroché (#23404). Le
   * rouge force à classer le code neuf dans le lot qui l'ajoute.
   */
  it('tout refus antérieur à l’écriture est classé par la loi — aucun ne tombe dans le défaut', () => {
    const avant = [...refusDuGestionnaireDeJointure(GESTIONNAIRE).avantEcriture, ...refusDeJoinCallAttempt(SERVICE).avantEcriture];
    const sansClasse = avant.map(codeDe).filter((code) => classerRefusDeJointure(code) === 'sans-preuve');

    expect(sansClasse).toEqual([]);
  });
});
