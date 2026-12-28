import { describe, it, expect } from '@jest/globals';
import { declaredProvenanceFields } from '../declaredProvenance';

const declared = (declaredOrigin: unknown) =>
  declaredProvenanceFields({ declaredOrigin, legacyCapturedInApp: false, declaredAudioKind: undefined, attachmentType: 'image' });

describe('origine déclarée d’une pièce jointe (#21177, D8 #22890)', () => {
  it('retient captured, imported et pasted', () => {
    expect(declared('captured')).toEqual({ capturedInApp: true, origin: 'captured' });
    expect(declared('imported')).toEqual({ capturedInApp: false, origin: 'imported' });
    expect(declared('pasted')).toEqual({ capturedInApp: false, origin: 'pasted' });
  });

  it('ignore suggested : une pièce ne naît jamais d’une réponse suggérée, et l’upload passe sans origine', () => {
    expect(declared('suggested')).toEqual({ capturedInApp: false });
  });
});
