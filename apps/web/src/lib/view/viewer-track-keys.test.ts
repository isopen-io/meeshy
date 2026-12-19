import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { trackLeapOf } from './viewer-track-keys';

const key = (name: string, extra: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; target: EventTarget | null }> = {}) => ({
  key: name,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  target: null,
  ...extra,
});

beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => releaseHappyDomIfRegistered());

describe('trackLeapOf — la piste au clavier', () => {
  test('Maj+flèche saute dans le sens physique ; la flèche seule ne saute pas', () => {
    expect(trackLeapOf(key('ArrowRight', { shiftKey: true }))).toBe('forward');
    expect(trackLeapOf(key('ArrowLeft', { shiftKey: true }))).toBe('backward');
    expect(trackLeapOf(key('ArrowRight'))).toBeNull();
  });

  test('J recule, L avance, en capitales aussi', () => {
    expect(trackLeapOf(key('j'))).toBe('backward');
    expect(trackLeapOf(key('L'))).toBe('forward');
    expect(trackLeapOf(key('k'))).toBeNull();
  });

  test('un raccourci du navigateur ou un champ de saisie garde sa touche', () => {
    expect(trackLeapOf(key('l', { ctrlKey: true }))).toBeNull();
    expect(trackLeapOf(key('l', { metaKey: true }))).toBeNull();
    const field = document.createElement('input');
    expect(trackLeapOf(key('l', { target: field }))).toBeNull();
  });
});
