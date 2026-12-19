import { describe, it, expect } from '@jest/globals';
import { declaredProvenanceFields } from '../declaredProvenance';

const CALL_ID = '65a1b2c3d4e5f60718293a4b';

const declared = (overrides: Partial<Parameters<typeof declaredProvenanceFields>[0]> = {}) =>
  declaredProvenanceFields({
    declaredOrigin: 'captured',
    legacyCapturedInApp: false,
    declaredAudioKind: 'voicemail',
    declaredVoicemailCallId: CALL_ID,
    attachmentType: 'audio',
    ...overrides,
  });

describe('déclaration d’une messagerie à l’upload (#21180)', () => {
  it('retient l’appel que suit une messagerie', () => {
    expect(declared()).toEqual({ capturedInApp: true, origin: 'captured', audioKind: 'voicemail', voicemailCallId: CALL_ID });
  });

  it('fait d’une messagerie sans appel lisible un vocal ordinaire, sans refuser l’envoi', () => {
    expect(declared({ declaredVoicemailCallId: undefined })).toEqual({ capturedInApp: true, origin: 'captured', audioKind: 'voice' });
    expect(declared({ declaredVoicemailCallId: 'call-1' })).toEqual({ capturedInApp: true, origin: 'captured', audioKind: 'voice' });
  });

  it('ignore un appel déclaré sur un audio qui n’est pas une messagerie', () => {
    expect(declared({ declaredAudioKind: 'voice' })).toEqual({ capturedInApp: true, origin: 'captured', audioKind: 'voice' });
    expect(declared({ declaredAudioKind: undefined })).toEqual({ capturedInApp: true, origin: 'captured' });
  });

  it('garde la ligne d’un ancien client identique à celle d’hier', () => {
    expect(declared({ declaredAudioKind: undefined, declaredVoicemailCallId: undefined })).toEqual({ capturedInApp: true, origin: 'captured' });
  });
});
