import { describe, expect, test } from 'bun:test';

import { decodePreviewControl, encodePreviewControl, PREVIEW_CONTROL_LABEL } from './call-preview-control';

/**
 * LE CANAL DE CONTRÔLE DE L'APERÇU (#8796) — le contrat fixé par iOS (#8800) et repris par Android
 * (`CallPreviewControl`) : même libellé, même message, pour que les trois clients s'entendent.
 */
describe('le message « son activé » de l’appelé', () => {
  test('le libellé du canal est celui d’iOS et d’Android', () => {
    expect(PREVIEW_CONTROL_LABEL).toBe('meeshy-preview-control');
  });

  test('l’appelé écrit le JSON texte d’iOS', () => {
    expect(encodePreviewControl(true)).toBe('{"audible":true}');
    expect(encodePreviewControl(false)).toBe('{"audible":false}');
  });

  test('l’appelant lit le texte comme les octets (une trame binaire d’un autre client)', () => {
    expect(decodePreviewControl('{"audible":true}')).toBe(true);
    expect(decodePreviewControl(new TextEncoder().encode('{"audible":false}').buffer)).toBe(false);
    expect(decodePreviewControl(new TextEncoder().encode('{"audible":true,"extra":1}'))).toBe(true);
  });

  test('une trame illisible, ou sans « audible » booléen, ne dit rien', () => {
    expect(decodePreviewControl('pas du json')).toBeNull();
    expect(decodePreviewControl('{"audible":"yes"}')).toBeNull();
    expect(decodePreviewControl('{}')).toBeNull();
    expect(decodePreviewControl('[true]')).toBeNull();
    expect(decodePreviewControl(42)).toBeNull();
  });
});
