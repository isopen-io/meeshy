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
const GESTIONNAIRE = resolvePath(SRC, 'socketio', 'CallEventsHandler.ts');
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

const tranchesApres = () =>
  [
    ['socketio/CallEventsHandler.ts', refusDuGestionnaireDeJointure(GESTIONNAIRE).apresEcriture],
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
