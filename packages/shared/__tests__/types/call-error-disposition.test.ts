import { describe, expect, it } from 'vitest';

import { CALL_ERROR_CODES } from '../../types/call-error-codes';
import { classerErreurAppel } from '../../types/call-join-refusal';

/**
 * **CE QU'UN `call:error` FAIT À L'APPEL EN COURS** (#18657) — la loi d'iOS
 * (`CallErrorDisposition.resolve`, `CallResumePolicy.isTransientDuringResume`),
 * écrite en littéraux pour rester hors du chunk du moteur web. Ces témoins
 * confrontent chaque littéral à `CALL_ERROR_CODES` : un code renommé côté
 * passerelle ne peut pas laisser la loi juger une chaîne que plus personne n'émet.
 */
const codes = Object.values(CALL_ERROR_CODES);

describe('classerErreurAppel', () => {
  it.each(['INVALID_SIGNAL', 'RATE_LIMIT_EXCEEDED', 'TARGET_NOT_FOUND'])('le refus d’une requête de relais %s est un avis, reprise ou non', (code) => {
    expect(codes).toContain(code);
    expect(classerErreurAppel(code, false)).toBe('avis');
    expect(classerErreurAppel(code, true)).toBe('avis');
  });

  it('CALL_ENDED est terminal, jamais transitoire', () => {
    expect(codes).toContain('CALL_ENDED');
    expect(classerErreurAppel('CALL_ENDED', false)).toBe('fin');
    expect(classerErreurAppel('CALL_ENDED', true)).toBe('fin');
  });

  it.each(['NOT_A_PARTICIPANT', 'CALL_STATE_CONFLICT'])('%s est ignoré pendant une reprise, fatal hors reprise', (code) => {
    expect(codes).toContain(code);
    expect(classerErreurAppel(code, true)).toBe('ignorer');
    expect(classerErreurAppel(code, false)).toBe('fatale');
  });

  it('tout autre code est fatal', () => {
    expect(classerErreurAppel('PERMISSION_DENIED', true)).toBe('fatale');
    expect(classerErreurAppel('UNKNOWN', false)).toBe('fatale');
  });
});
