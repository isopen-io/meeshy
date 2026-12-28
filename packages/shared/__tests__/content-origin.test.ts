import { describe, it, expect } from 'vitest';
import {
  CONTENT_ORIGINS,
  DECLARABLE_ORIGINS,
  AUDIO_KINDS,
  parseDeclaredOrigin,
  parseDeclaredAttachmentOrigin,
  parseDeclaredAudioKind,
  originInClear,
  originFamily,
  capturedInAppOf,
} from '../types/content-origin.js';

describe('origine d’un contenu (#21177)', () => {
  it('connaît six origines, dont cinq déclarables : forwarded ne se déclare jamais', () => {
    expect(CONTENT_ORIGINS).toEqual(['captured', 'typed', 'pasted', 'imported', 'forwarded', 'suggested']);
    expect(DECLARABLE_ORIGINS).toEqual(['captured', 'typed', 'pasted', 'imported', 'suggested']);
  });

  it('retient suggested déclaré pour un texte, jamais pour une pièce jointe (D8, #22890)', () => {
    expect(parseDeclaredOrigin('suggested')).toBe('suggested');
    expect(parseDeclaredAttachmentOrigin('suggested')).toBeNull();
    expect(parseDeclaredAttachmentOrigin('captured')).toBe('captured');
    expect(parseDeclaredAttachmentOrigin('imported')).toBe('imported');
    expect(parseDeclaredAttachmentOrigin('forwarded')).toBeNull();
    expect(parseDeclaredAttachmentOrigin('dictated')).toBeNull();
  });

  it('ne laisse jamais suggested en clair à côté d’un contenu chiffré de bout en bout (D8, #22890)', () => {
    expect(originInClear('suggested', { endToEnd: true })).toBeNull();
    expect(originInClear('suggested', { endToEnd: false })).toBe('suggested');
    expect(originInClear('typed', { endToEnd: true })).toBe('typed');
    expect(originInClear('pasted', { endToEnd: true })).toBe('pasted');
    expect(originInClear(null, { endToEnd: true })).toBeNull();
  });

  it('retient une déclaration par égalité stricte de chaîne', () => {
    expect(parseDeclaredOrigin('captured')).toBe('captured');
    expect(parseDeclaredOrigin('typed')).toBe('typed');
    expect(parseDeclaredOrigin('pasted')).toBe('pasted');
    expect(parseDeclaredOrigin('imported')).toBe('imported');
  });

  it('ignore forwarded, une autre casse, un booléen, une valeur inconnue ou absente', () => {
    expect(parseDeclaredOrigin('forwarded')).toBeNull();
    expect(parseDeclaredOrigin('Typed')).toBeNull();
    expect(parseDeclaredOrigin(' typed')).toBeNull();
    expect(parseDeclaredOrigin(true)).toBeNull();
    expect(parseDeclaredOrigin('dictated')).toBeNull();
    expect(parseDeclaredOrigin(undefined)).toBeNull();
    expect(parseDeclaredOrigin(null)).toBeNull();
    expect(parseDeclaredOrigin({ origin: 'typed' })).toBeNull();
  });

  it('range captured et typed dans le direct, le reste dans l’externe, l’inconnu nulle part', () => {
    expect(originFamily('captured')).toBe('live');
    expect(originFamily('typed')).toBe('live');
    expect(originFamily('suggested')).toBe('live');
    expect(originFamily('pasted')).toBe('external');
    expect(originFamily('imported')).toBe('external');
    expect(originFamily('forwarded')).toBe('external');
    expect(originFamily(null)).toBeNull();
    expect(originFamily(undefined)).toBeNull();
  });

  it('dit capturedInApp vrai exactement quand l’origine est captured, et garde l’ancien booléen sans origine', () => {
    expect(capturedInAppOf({ origin: 'captured', legacyCapturedInApp: false })).toBe(true);
    expect(capturedInAppOf({ origin: 'imported', legacyCapturedInApp: true })).toBe(false);
    expect(capturedInAppOf({ origin: null, legacyCapturedInApp: true })).toBe(true);
    expect(capturedInAppOf({ origin: null, legacyCapturedInApp: false })).toBe(false);
    expect(capturedInAppOf({ origin: undefined, legacyCapturedInApp: undefined })).toBe(false);
  });
});

describe('nature d’un audio (#21184)', () => {
  it('connaît quatre natures', () => {
    expect(AUDIO_KINDS).toEqual(['voice', 'file', 'talkie', 'voicemail']);
  });

  it('retient une nature connue sur un audio seulement', () => {
    expect(parseDeclaredAudioKind('voice', 'audio')).toBe('voice');
    expect(parseDeclaredAudioKind('file', 'audio')).toBe('file');
    expect(parseDeclaredAudioKind('talkie', 'audio')).toBe('talkie');
    expect(parseDeclaredAudioKind('voicemail', 'audio')).toBe('voicemail');
  });

  it('rend null hors audio ou pour une valeur inconnue', () => {
    expect(parseDeclaredAudioKind('voice', 'image')).toBeNull();
    expect(parseDeclaredAudioKind('voice', 'video')).toBeNull();
    expect(parseDeclaredAudioKind('Voice', 'audio')).toBeNull();
    expect(parseDeclaredAudioKind('podcast', 'audio')).toBeNull();
    expect(parseDeclaredAudioKind(undefined, 'audio')).toBeNull();
    expect(parseDeclaredAudioKind('voice', undefined)).toBeNull();
  });
});
