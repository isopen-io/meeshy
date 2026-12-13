import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { KnownPerson } from '@/lib/profile/known-people';

import { knownPeople } from './known-people-instance';
import type { KnownPersonEntry } from './known-people-store';

/**
 * **CE QUE LE CACHE DE PERSONNES DIT À UNE SURFACE QUI N'A QU'UN IDENTIFIANT**
 * (#23240) — l'amorce d'une fiche, l'hôte d'un évènement qui ne nomme personne
 * (Bring, « Tu es où ? », batterie), l'avatar d'un auteur dont la charge ne
 * porte pas le contour. Lecture synchrone, jamais de réseau : ce qui n'est pas
 * connu rend `null`, et la surface garde son repli.
 */
const asKnownPerson = (entry: KnownPersonEntry | null): KnownPerson | null =>
  entry === null || entry.username === null ? null : { username: entry.username, displayName: entry.displayName, avatar: entry.avatar, id: entry.id };

export const knownPersonById = (id: string): KnownPerson | null => (id === '' ? null : asKnownPerson(knownPeople.person(id)));

export const knownPersonByHandle = (handle: string): KnownPerson | null => asKnownPerson(knownPeople.personByUsername(handle));

export const knownRingOf = (id: string | undefined): ServedProfileDecorItem | null =>
  id === undefined || id === '' ? null : (knownPeople.person(id)?.ring ?? null);
