/**
 * Nettoyer un texte coûte un temps proportionnel à sa taille, balises imbriquées comprises. On regarde ici ce que
 * DOMPurify REÇOIT : un texte rempli de balises lui arrive allégé, un texte ordinaire lui arrive tel quel. Le double
 * rend ce qu'il reçoit (jsdom ne se charge pas sous Jest).
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('isomorphic-dompurify', () => ({ __esModule: true, default: { sanitize: jest.fn((text: string) => text) } }));

import DOMPurify from 'isomorphic-dompurify';
import { SecuritySanitizer } from '../../../utils/sanitize';
import { createLinkSchema, updateLinkSchema } from '../../../routes/links/types';

const handedOver = (): string => String(jest.mocked(DOMPurify.sanitize).mock.lastCall?.[0]);
const tagOpenings = (text: string): number => (text.match(/<[a-z/!?]/gi) ?? []).length;

describe('un texte rempli de balises', () => {
  it('perd ses balises avant DOMPurify, et garde son texte', () => {
    expect(SecuritySanitizer.sanitizeText('a<i>'.repeat(5_000))).toBe('a'.repeat(5_000));
    expect(tagOpenings(handedOver())).toBeLessThanOrEqual(50);
  });

  it.each([
    ['imbriquées pour survivre à un premier passage', '<<b>i>a'.repeat(200)],
    ['jamais fermées', '<i a'.repeat(300)],
    ['précédées d’une longue suite de chevrons', `${'<'.repeat(5_000)} ${'<i a'.repeat(100)}`],
  ])('arrive allégé même quand les balises sont %s', (_, text) => {
    SecuritySanitizer.sanitizeText(text);
    expect(tagOpenings(handedOver())).toBeLessThanOrEqual(50);
  });
});

describe('un texte ordinaire', () => {
  it.each([
    ['soixante lignes de code', 'if (a < b && c > d) { }\n'.repeat(60).trim()],
    ['soixante cœurs', '<3 '.repeat(60).trim()],
  ])('arrive tel quel : %s', (_, text) => {
    SecuritySanitizer.sanitizeText(text);
    expect(handedOver()).toBe(text);
  });
});

describe('le nom et la description d’un lien', () => {
  it.each([['création', createLinkSchema], ['mise à jour', updateLinkSchema]] as const)('sont bornés à la %s', (_, schema) => {
    expect(schema.safeParse({ name: 'x'.repeat(500), description: 'x'.repeat(5_000) }).success).toBe(true);
    expect(schema.safeParse({ name: 'x'.repeat(501) }).success).toBe(false);
    expect(schema.safeParse({ description: 'x'.repeat(5_001) }).success).toBe(false);
  });
});
