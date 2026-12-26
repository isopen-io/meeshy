/**
 * @jest-environment node
 *
 * La fin synthétique d'une capture ponctuelle, et l'oubli d'un enregistrement que son auteur n'a jamais terminé
 * (il a quitté l'appel, sa connexion est tombée).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createScreenshotEndRelay } from '../call-screenshot-end';

const TTL = 5_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const relayOf = () => {
  const relay = createScreenshotEndRelay(TTL);
  const observe = (participantId: string, kind: 'recording' | 'screenshot', isCapturing: boolean, emitEnd: () => void = () => undefined) =>
    relay.observe({ callId: 'appel', participantId, kind, isCapturing, emitEnd });
  return {
    startRecording: (who: string) => observe(who, 'recording', true),
    stopRecording: (who: string) => observe(who, 'recording', false),
    screenshot: (who: string) => {
      const emitEnd = jest.fn();
      observe(who, 'screenshot', true, emitEnd);
      jest.advanceTimersByTime(TTL);
      return emitEnd;
    },
  };
};

describe('la fin d’une capture ponctuelle', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('part après la durée de vie de la capture', () => {
    expect(relayOf().screenshot('A')).toHaveBeenCalledTimes(1);
  });

  it('ne part pas pendant un enregistrement du même participant, et repart quand il l’a terminé', () => {
    const relay = relayOf();
    relay.startRecording('A');
    jest.advanceTimersByTime(MINUTE);

    expect(relay.screenshot('A')).not.toHaveBeenCalled();
    expect(relay.screenshot('B')).toHaveBeenCalledTimes(1);

    relay.stopRecording('A');
    expect(relay.screenshot('A')).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['sans autre enregistrement', () => undefined],
    ['après l’enregistrement d’un autre', (relay: ReturnType<typeof relayOf>) => relay.startRecording('B')],
  ])('un enregistrement jamais terminé est oublié, %s', (_label, meanwhile) => {
    const relay = relayOf();
    relay.startRecording('A');
    jest.advanceTimersByTime(13 * HOUR);
    meanwhile(relay);

    expect(relay.screenshot('A')).toHaveBeenCalledTimes(1);
  });

  it('un enregistrement repris est daté de sa reprise', () => {
    const relay = relayOf();
    relay.startRecording('A');
    jest.advanceTimersByTime(8 * HOUR);
    relay.startRecording('A');
    jest.advanceTimersByTime(8 * HOUR);

    expect(relay.screenshot('A')).not.toHaveBeenCalled();
  });
});
