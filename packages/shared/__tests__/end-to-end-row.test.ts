import { describe, expect, it } from 'vitest';

import { END_TO_END_SEALED_CONTENT, endToEndSealsRow, servedSignalApplies } from '../utils/end-to-end-row';

describe('endToEndSealsRow — la ligne est-elle scellée au serveur ? (#24341)', () => {
  it('scelle le mode bout en bout, casse et espaces ignorés, même sans isEncrypted', () => {
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'e2ee' })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: false, encryptionMode: ' E2EE ' })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: null, encryptionMode: 'e2ee' })).toBe(true);
  });

  it('scelle une ligne chiffrée servie sans mode, ou sous un mode inconnu', () => {
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: null })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: true })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: '' })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'mls-v9' })).toBe(true);
  });

  it('laisse lisible par la passerelle une ligne server ou hybrid', () => {
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'server' })).toBe(false);
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: ' Hybrid ' })).toBe(false);
  });

  it('ne scelle pas une ligne en clair, quel que soit le mode hors bout en bout', () => {
    expect(endToEndSealsRow({ isEncrypted: false, encryptionMode: null })).toBe(false);
    expect(endToEndSealsRow({})).toBe(false);
    expect(endToEndSealsRow({ isEncrypted: false, encryptionMode: 'mls-v9' })).toBe(false);
    expect(endToEndSealsRow({ isEncrypted: null, encryptionMode: 'server' })).toBe(false);
  });

  it('scelle une ligne server ou hybrid dont le contenu est le littéral scellé', () => {
    expect(END_TO_END_SEALED_CONTENT).toBe('[Encrypted]');
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'server', content: '[Encrypted]' })).toBe(true);
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'hybrid', content: '[Encrypted]' })).toBe(true);
  });

  it('ne tient pas le littéral pour une preuve sur une ligne qui ne se dit pas chiffrée', () => {
    expect(endToEndSealsRow({ isEncrypted: false, encryptionMode: null, content: '[Encrypted]' })).toBe(false);
    expect(endToEndSealsRow({ content: '[Encrypted]' })).toBe(false);
    expect(endToEndSealsRow({ isEncrypted: true, encryptionMode: 'server', content: ' [Encrypted] ' })).toBe(false);
  });
});

describe('servedSignalApplies — une réaction ou une épingle annoncée en clair s’applique-t-elle ? (#24341)', () => {
  const clear = { isEncrypted: false, encryptionMode: null, content: 'bonjour' };
  const sealed = { isEncrypted: true, encryptionMode: 'e2ee', content: '[Encrypted]' };
  const server = { isEncrypted: true, encryptionMode: 'server', content: 'bonjour' };

  it('s’applique à une ligne en clair et à une ligne server d’une conversation en clair', () => {
    expect(servedSignalApplies({ conversationSealed: false, row: clear })).toBe(true);
    expect(servedSignalApplies({ conversationSealed: false, row: server })).toBe(true);
  });

  it('ne s’applique jamais à une ligne scellée, même si la conversation ne se sait pas chiffrée', () => {
    expect(servedSignalApplies({ conversationSealed: false, row: sealed })).toBe(false);
    expect(servedSignalApplies({ conversationSealed: false, row: { isEncrypted: true } })).toBe(false);
  });

  it('ne s’applique à aucune ligne d’une conversation apprise chiffrée, écrite en clair avant l’activation comprise', () => {
    expect(servedSignalApplies({ conversationSealed: true, row: clear })).toBe(false);
    expect(servedSignalApplies({ conversationSealed: true, row: server })).toBe(false);
    expect(servedSignalApplies({ conversationSealed: true, row: null })).toBe(false);
  });

  it('juge une ligne encore inconnue sur la conversation seule', () => {
    expect(servedSignalApplies({ conversationSealed: false, row: null })).toBe(true);
  });
});
