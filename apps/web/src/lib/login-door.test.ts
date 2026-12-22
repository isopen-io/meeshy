import { describe, expect, test } from 'bun:test';

import { LOGIN_PASSWORD_UNLOCK, canContinueLogin, resolveLoginDoor } from './login-door';
import { PASSWORD_MIN } from './signup-form';

/** Miroir de `LoginDoorTests.swift` et `LoginDoorTest.kt` : même saisie, même porte (#25911). */
describe('la porte de la connexion', () => {
  test('un e-mail seul reçoit un lien', () => {
    expect(resolveLoginDoor(' ada@meeshy.example ', '')).toBe('emailCode');
    expect(canContinueLogin('ada@meeshy.example', '')).toBe(true);
  });

  test('un pseudo, un numéro ou une adresse à moitié tapée attendent le mot de passe', () => {
    for (const identifier of ['ada', '+33612345678', 'ada@']) {
      expect(resolveLoginDoor(identifier, '')).toBe('needsPasswordOrEmail');
      expect(canContinueLogin(identifier, '')).toBe(false);
    }
  });

  test('un mot de passe commencé attend le minimum du serveur moins deux', () => {
    expect(LOGIN_PASSWORD_UNLOCK).toBe(PASSWORD_MIN - 2);
    for (const identifier of ['ada', 'ada@meeshy.example', '+33612345678']) {
      expect(resolveLoginDoor(identifier, 'a'.repeat(LOGIN_PASSWORD_UNLOCK - 1))).toBe('needsPasswordOrEmail');
      expect(resolveLoginDoor(identifier, 'a'.repeat(LOGIN_PASSWORD_UNLOCK))).toBe('password');
    }
  });

  test('sans identifiant, rien ne part', () => {
    expect(canContinueLogin('  ', 'secret-1')).toBe(false);
  });
});
