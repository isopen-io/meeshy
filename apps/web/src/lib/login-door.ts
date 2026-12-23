import { PASSWORD_MIN, isEmailValid } from './signup-form';

/**
 * LA PORTE QUE LE BOUTON DE LA CONNEXION OUVRE, ET QU'IL DIT (#25911) —
 * miroir de `LoginDoor` sur iOS (`MeeshyUI/Auth/LoginDoor.swift`) et Android
 * (`:core:model`) : toute évolution touche les trois.
 */
export type LoginDoor = 'password' | 'emailCode' | 'needsPasswordOrEmail';

/** « Me connecter » s'allume deux caractères avant le minimum du serveur (décision porteur 2026-12-22). */
export const LOGIN_PASSWORD_UNLOCK = PASSWORD_MIN - 2;

export function resolveLoginDoor(identifier: string, password: string): LoginDoor {
  if (password.length >= LOGIN_PASSWORD_UNLOCK) return 'password';
  return password === '' && isEmailValid(identifier) ? 'emailCode' : 'needsPasswordOrEmail';
}

export function canContinueLogin(identifier: string, password: string): boolean {
  return identifier.trim() !== '' && resolveLoginDoor(identifier, password) !== 'needsPasswordOrEmail';
}
