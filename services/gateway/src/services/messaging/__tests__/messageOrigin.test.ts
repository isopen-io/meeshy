/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { resolveMessageOrigin } from '../messageOrigin';

const typedSend = { declared: 'typed', forwarded: false, messageSource: 'user', hasText: true, endToEnd: false } as const;

describe('resolveMessageOrigin (#21177)', () => {
  it('retient typed et pasted déclarés', () => {
    expect(resolveMessageOrigin(typedSend)).toBe('typed');
    expect(resolveMessageOrigin({ ...typedSend, declared: 'pasted' })).toBe('pasted');
  });

  it('ne croit jamais un client pour forwarded', () => {
    expect(resolveMessageOrigin({ ...typedSend, declared: 'forwarded' })).toBeNull();
  });

  it('écrit forwarded pour un transfert admis, quelle que soit la déclaration', () => {
    expect(resolveMessageOrigin({ ...typedSend, forwarded: true })).toBe('forwarded');
    expect(resolveMessageOrigin({ ...typedSend, declared: undefined, forwarded: true })).toBe('forwarded');
  });

  it('ignore une valeur inconnue ou absente', () => {
    expect(resolveMessageOrigin({ ...typedSend, declared: 'dictated' })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, declared: 42 })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, declared: undefined })).toBeNull();
  });

  it('ne donne aucune origine à un message système ni à un message sans texte', () => {
    expect(resolveMessageOrigin({ ...typedSend, messageSource: 'system' })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, messageSource: 'system', forwarded: true })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, hasText: false })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, hasText: false, forwarded: true })).toBeNull();
  });

  it('retient suggested hors E2EE, et ne l’écrit jamais en clair sur un message chiffré de bout en bout (D8, #22890)', () => {
    expect(resolveMessageOrigin({ ...typedSend, declared: 'suggested' })).toBe('suggested');
    expect(resolveMessageOrigin({ ...typedSend, declared: 'suggested', endToEnd: true })).toBeNull();
    expect(resolveMessageOrigin({ ...typedSend, declared: 'typed', endToEnd: true })).toBe('typed');
  });

  it('traite une source absente comme user', () => {
    expect(resolveMessageOrigin({ ...typedSend, messageSource: undefined })).toBe('typed');
  });
});
