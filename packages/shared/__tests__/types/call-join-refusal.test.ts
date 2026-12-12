import { describe, expect, it } from 'vitest';

import {
  CALL_JOIN_NO_ACK,
  CALL_JOIN_REFUSAL_BY_CODE,
  type CallJoinRefusalProof,
  classerRefusDeJointure,
  refusPeutAvoirEcrit,
  refusProuveRienAQuitter,
} from '../../types/call-join-refusal';

/** Les codes d'une classe, DÉRIVÉS de la table — un témoin qui recopie la constante qu'il juge ne juge rien. */
const codesDe = (proof: CallJoinRefusalProof): ReadonlyArray<string> =>
  Object.entries(CALL_JOIN_REFUSAL_BY_CODE).filter(([, classe]) => classe === proof).map(([code]) => code);

/**
 * Les codes relevés SUR la passerelle pour `call:join`, dans l'ordre où elle peut les
 * rendre. La table de l'en-tête de la loi en est la justification, site par site.
 */
const CLASSES_ATTENDUES = [
  ['NOT_AUTHENTICATED', 'aucune-ligne'],
  ['PERMISSION_DENIED', 'aucune-ligne'],
  ['RATE_LIMIT_EXCEEDED', 'aucune-ligne'],
  ['VALIDATION_ERROR', 'aucune-ligne'],
  ['NOT_A_PARTICIPANT', 'aucune-ligne'],
  ['CALL_NOT_FOUND', 'rien-a-quitter'],
  ['CALL_ENDED', 'rien-a-quitter'],
  ['CALL_NOT_ACTIVE', 'rien-a-quitter'],
  ['MAX_PARTICIPANTS_REACHED', 'aucune-ligne'],
  ['CALL_STATE_CONFLICT', 'aucune-ligne'],
  ['Participant not found after joining', 'sans-preuve'],
  ['Failed to join call', 'sans-preuve'],
  [CALL_JOIN_NO_ACK, 'sans-preuve'],
] as const;

describe('ce qu’un refus de call:join prouve (#23458, #23460)', () => {
  for (const [code, attendue] of CLASSES_ATTENDUES)
    it(`« ${code} » est classé ${attendue}`, () => {
      expect(classerRefusDeJointure(code)).toBe(attendue);
    });

  /**
   * **LE DÉFAUT EST `sans-preuve`, ET C'EST LA MOITIÉ QUI COMPTE.** Un refus
   * post-écriture de `call:join` n'a pas de code à lui : la passerelle l'attrape et son
   * code est le premier segment du MESSAGE de l'erreur (`parseCallHandlerError`). Une
   * loi qui ne ferait payer que des codes ÉNUMÉRÉS laisserait passer exactement la
   * famille qui crée des fantômes — ce témoin est le seul qui tombe si quelqu'un
   * remplace le défaut par une liste.
   */
  it('un code jamais vu ne prouve RIEN — le défaut ne s’énumère pas', () => {
    expect(classerRefusDeJointure('adapter timeout')).toBe('sans-preuve');
    expect(classerRefusDeJointure('')).toBe('sans-preuve');
    expect(refusPeutAvoirEcrit('un code que la passerelle rendra en 2027')).toBe(true);
    expect(refusProuveRienAQuitter('un code que la passerelle rendra en 2027')).toBe(false);
  });
});

/**
 * **LES DEUX QUESTIONS ONT DES DÉFAUTS OPPOSÉS**, et c'est la propriété centrale de la
 * loi : on ne renonce à une dette que sur PREUVE (vol abandonné), et on n'en contracte
 * une que faute de preuve (vol courant). Chacun se trompe du côté sûr.
 */
describe('les deux questions de join-flights, et leurs défauts opposés', () => {
  /**
   * **LES QUATRE REFUS DE PORTE SONT DES PREUVES DEPUIS #23524.** Le témoin d'avant
   * affirmait l'inverse — « ils n'en sont pas une » — et c'était vrai de la LOI, pas du
   * monde : aucun `throw` de la passerelle ne porte trois d'entre eux, et le quatrième
   * n'a qu'un site, hors du chemin de jointure. La preuve est écrite code par code dans
   * la table de la loi.
   */
  it('les quatre refus de porte valent renoncement : la passerelle ne peut pas les servir après l’écriture', () => {
    for (const code of ['NOT_AUTHENTICATED', 'PERMISSION_DENIED', 'RATE_LIMIT_EXCEEDED', 'VALIDATION_ERROR'])
      expect(refusProuveRienAQuitter(code)).toBe(true);
  });

  it('les sept refus qui prouvent valent renoncement — et ne contractent aucune dette', () => {
    for (const code of [...codesDe('rien-a-quitter'), ...codesDe('aucune-ligne')]) {
      expect(refusProuveRienAQuitter(code)).toBe(true);
      expect(refusPeutAvoirEcrit(code)).toBe(false);
    }
  });



  /**
   * Le jeu de preuve compte EXACTEMENT six codes — en ajouter un rouvre la participation
   * fantôme (#23429), et se décide dans son lot (#23524 pour les quatre refus d'entrée).
   */
  it('le jeu de preuve compte exactement sept codes', () => {
    expect([...codesDe('rien-a-quitter'), ...codesDe('aucune-ligne')].sort()).toEqual([
      'CALL_ENDED',
      'CALL_NOT_ACTIVE',
      'CALL_NOT_FOUND',
      'CALL_STATE_CONFLICT',
      'MAX_PARTICIPANTS_REACHED',
      'NOT_AUTHENTICATED',
      'NOT_A_PARTICIPANT',
      'PERMISSION_DENIED',
      'RATE_LIMIT_EXCEEDED',
      'VALIDATION_ERROR',
    ].sort());
  });
});
