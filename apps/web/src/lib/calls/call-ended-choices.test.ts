import { describe, expect, test } from 'bun:test';

import { callEndedChoices, type CallEndedChoice } from './call-ended-choices';

/**
 * **LA RANGÉE DE L'ÉCRAN DE FIN** (#24221) — iOS `CallEndedChoices.resolve` :
 * l'action utile d'abord, « Fermer » toujours en dernier ; la messagerie prime
 * sur « Réessayer » ; jamais trois actions ensemble.
 */

const facts = (overrides: Partial<Parameters<typeof callEndedChoices>[0]> = {}) => ({ canRetry: false, offersVoicemail: false, offersSettings: false, ...overrides });

describe('la loi des choix de l’écran de fin (#24221)', () => {
  test('la messagerie offerte donne « Laisser un message · Fermer », sans « Réessayer »', () => {
    expect(callEndedChoices(facts({ offersVoicemail: true }))).toEqual(['leaveMessage', 'close']);
    expect(callEndedChoices(facts({ offersVoicemail: true, canRetry: true }))).toEqual(['leaveMessage', 'close']);
  });

  test('un échec passager sans messagerie donne « Réessayer · Fermer »', () => {
    expect(callEndedChoices(facts({ canRetry: true }))).toEqual(['retry', 'close']);
  });

  test('le refus définitif du micro garde « Réglages » à gauche de « Fermer »', () => {
    expect(callEndedChoices(facts({ offersSettings: true }))).toEqual(['settings', 'close']);
  });

  test('une fin ordinaire ne propose que « Fermer »', () => {
    expect(callEndedChoices(facts())).toEqual(['close']);
  });

  test('jamais trois actions ensemble, et « Fermer » est toujours la dernière', () => {
    const bools = [false, true];
    for (const canRetry of bools) for (const offersVoicemail of bools) for (const offersSettings of bools) {
      const choices: readonly CallEndedChoice[] = callEndedChoices({ canRetry, offersVoicemail, offersSettings });
      expect(choices.length).toBeLessThanOrEqual(2);
      expect(choices[choices.length - 1]).toBe('close');
    }
  });
});
