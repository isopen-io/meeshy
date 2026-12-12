/**
 * #23539 — la fin d'un appel P2P se classe en (statut, raison) par une loi pure.
 *
 * Un APPELÉ qui a rejoint (`call:join` accusé) et raccroche avant la réponse
 * SDP refuse l'appel : il ne l'a pas « manqué ».
 */

import { describe, it, expect } from '@jest/globals';
import { CallEndReason, CallStatus, ParticipantRole } from '@meeshy/shared/prisma/client';

import { classifyCallEnd } from '../callEndClassification';

const participants = () => [
  { participantId: 'part-caller', role: ParticipantRole.initiator, leftAt: null },
  { participantId: 'part-callee', role: ParticipantRole.participant, leftAt: null }
];

type Overrides = Partial<Parameters<typeof classifyCallEnd>[0]>;

const classify = (overrides: Overrides) =>
  classifyCallEnd({
    resolvedReason: CallEndReason.completed,
    answeredAt: null,
    reporterParticipantId: 'part-callee',
    participants: participants(),
    preJoinDecline: false,
    isDirectCall: true,
    ...overrides
  });

describe('classifyCallEnd (#23539)', () => {
  it('classe en refus l’appelé joint qui raccroche sans raison avant la réponse', () => {
    expect(classify({})).toEqual({ status: CallStatus.rejected, endReason: CallEndReason.rejected });
  });

  it('garde « manqué » quand l’initiateur annule sans raison avant la réponse', () => {
    expect(classify({ reporterParticipantId: 'part-caller' })).toEqual({
      status: CallStatus.missed,
      endReason: CallEndReason.missed
    });
  });

  it('traite le « rejected » de l’initiateur comme une fin sans raison', () => {
    expect(classify({ reporterParticipantId: 'part-caller', resolvedReason: CallEndReason.rejected })).toEqual({
      status: CallStatus.missed,
      endReason: CallEndReason.missed
    });
  });

  it('garde le refus explicite de l’appelé', () => {
    expect(classify({ resolvedReason: CallEndReason.rejected })).toEqual({
      status: CallStatus.rejected,
      endReason: CallEndReason.rejected
    });
  });

  it('termine un appel répondu avec la raison donnée', () => {
    const answeredAt = new Date();
    expect(classify({ answeredAt })).toEqual({ status: CallStatus.ended, endReason: CallEndReason.completed });
    expect(classify({ answeredAt, resolvedReason: CallEndReason.connectionLost })).toEqual({
      status: CallStatus.ended,
      endReason: CallEndReason.connectionLost
    });
  });

  it('garde « failed » de l’appelé joint avant la réponse, sous le statut manqué', () => {
    expect(classify({ resolvedReason: CallEndReason.failed })).toEqual({
      status: CallStatus.missed,
      endReason: CallEndReason.failed
    });
  });

  it('ne touche pas au refus d’avant-join (preJoinDecline)', () => {
    expect(classify({ preJoinDecline: true })).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed });
    expect(classify({ preJoinDecline: true, resolvedReason: CallEndReason.rejected })).toEqual({
      status: CallStatus.rejected,
      endReason: CallEndReason.rejected
    });
  });

  it('ne classe pas en refus un appelé dont la ligne est déjà partie', () => {
    const left = participants().map((row) =>
      row.participantId === 'part-callee' ? { ...row, leftAt: new Date() } : row
    );
    expect(classify({ participants: left })).toEqual({ status: CallStatus.missed, endReason: CallEndReason.missed });
  });

  it('garde « manqué » sur un appel de GROUPE où l’appelé joint raccroche en dernier sans raison', () => {
    const initiatorLeft = participants().map((row) =>
      row.participantId === 'part-caller' ? { ...row, leftAt: new Date() } : row
    );
    expect(classify({ isDirectCall: false, participants: initiatorLeft })).toEqual({
      status: CallStatus.missed,
      endReason: CallEndReason.missed
    });
  });
});
