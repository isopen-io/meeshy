import { describe, expect, test } from 'bun:test';

import { usernameMaxLength, usernameMinLength, usernamePatternSource } from '@meeshy/shared/types/api-schemas';

import { FIXTURE_PEOPLE } from './fixtures-friends';
import { fixturePublicProfile } from './fixtures-rich-text';
import { NETWORK_ONLY_NAVIGATIONS } from '../net/network-only-navigations';

/**
 * **LE CORPUS NE CONTREDIT PLUS LA COUPE `/u/`** (#7126) — `/u/<pseudo>`
 * revient à la coquille hors ligne, `/u/<fichier>.<extension>` part au réseau :
 * la coupe repose sur « un pseudo ne porte pas de point »
 * (`usernamePatternSource`, que l'inscription et le changement de pseudo
 * appliquent). Un corpus à points ouvrait des fiches que le hors-ligne refuse.
 */

const refused = (address: string): boolean => NETWORK_ONLY_NAVIGATIONS.some((pattern) => pattern.test(address));

const people = Object.entries(FIXTURE_PEOPLE);

describe('FIXTURE_PEOPLE — conformes à la règle du pseudo (#7126)', () => {
  test('le corpus compte ses huit personnes — aucune boucle vide ne passe à vide', () => {
    expect(people).toHaveLength(8);
  });

  test('chaque pseudo correspond à usernamePatternSource et aux bornes 3-16', () => {
    const pattern = new RegExp(usernamePatternSource);
    for (const [key, person] of people) {
      expect({ key, username: person.username, valid: pattern.test(person.username) }).toEqual({
        key,
        username: person.username,
        valid: true,
      });
      expect({ key, username: person.username, length: person.username.length, withinBounds: person.username.length >= usernameMinLength && person.username.length <= usernameMaxLength }).toEqual({
        key,
        username: person.username,
        length: person.username.length,
        withinBounds: true,
      });
    }
  });

  test('fixturePublicProfile résout chaque personne par son pseudo', () => {
    for (const [key, person] of people) {
      const view = fixturePublicProfile(person.username);
      expect({ key, username: person.username, resolved: view !== null }).toEqual({
        key,
        username: person.username,
        resolved: true,
      });
      if (view === null) continue;
      expect(view.profile.id).toBe(person.id);
      expect(view.profile.username).toBe(person.username);
    }
  });

  test('`/u/<pseudo>` du corpus reste à la coquille — `/` final et requête compris', () => {
    for (const [key, person] of people) {
      for (const address of [`/u/${person.username}`, `/u/${person.username}/`, `/u/${person.username}?from=thread`]) {
        expect({ key, address, refused: refused(address) }).toEqual({ key, address, refused: false });
      }
    }
  });
});
