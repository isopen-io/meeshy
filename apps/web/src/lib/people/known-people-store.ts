import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

/**
 * **LE CACHE DE PERSONNES DU WEB** (#23240, décision #23237 § 1) — la loi de
 * `KnownPeopleCache` (iOS) : chaque personne qu'une charge a servie, par son
 * identifiant (`User.id`), avec ce qu'un avatar dessine — pseudo, nom, avatar,
 * contour — et la version de cette identité (`identityVersion`, #23242).
 *
 * - **Borné** : {@link DEFAULT_CAPACITY} personnes, la moins récemment vue part
 *   la première.
 * - **Une version différente remplace l'entrée ENTIÈRE** : une personne servie
 *   avec sa version est complète, donc ce qu'elle ne porte pas (un contour
 *   retiré) n'existe plus.
 * - **Sans version, ce qu'une observation ne porte pas garde ce qu'on
 *   connaissait** : une charge qui ne sélectionne pas une colonne ne l'efface
 *   pas. Si elle change l'identité, la version connue est oubliée : la
 *   prochaine personne réduite la redemandera.
 * - **Ce qui date cède à une identité connue** (#26651) : une page ancienne
 *   gardée par l'appareil, une citation, une notification portent l'identité
 *   d'alors. Elles ne nomment que qui n'a pas encore de version ici
 *   (`identity-refs.ts` dit lesquelles).
 * - Jamais une fiche : ni relation, ni présence, ni rôle.
 */
export const DEFAULT_CAPACITY = 4000;

export type KnownPersonEntry = {
  readonly id: string;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly avatar: string | null;
  readonly ring: ServedProfileDecorItem | null;
  readonly identityVersion: string | null;
};

export type ObservedPerson = {
  readonly id: string;
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  readonly ring?: ServedProfileDecorItem | null;
  readonly identityVersion?: string | null;
  /** N'apprend rien d'une personne déjà connue sous une version. */
  readonly yields?: true;
};

export type IdentityRef = { readonly id: string; readonly identityVersion: string };

export type KnownPeopleStore = {
  readonly remember: (people: readonly ObservedPerson[]) => void;
  readonly person: (id: string) => KnownPersonEntry | null;
  readonly personByUsername: (handle: string) => KnownPersonEntry | null;
  /** Les identifiants (sans doublon) dont le cache n'a pas l'identité, ou pas dans cette version. */
  readonly idsNeedingIdentity: (refs: readonly IdentityRef[]) => readonly string[];
  /** Les entrées relues du disque : ce qui a été vu depuis l'ouverture garde la main. */
  readonly restore: (entries: readonly KnownPersonEntry[]) => void;
  readonly entries: () => readonly KnownPersonEntry[];
  readonly clear: () => void;
  /** Avance à chaque `clear` : ce qui a été demandé avant l'a été pour un compte parti. */
  readonly epoch: () => number;
  readonly subscribe: (listener: () => void) => () => void;
};

const replaced = (observed: ObservedPerson): KnownPersonEntry => ({
  id: observed.id,
  username: observed.username ?? null,
  displayName: observed.displayName ?? null,
  avatar: observed.avatar ?? null,
  ring: observed.ring ?? null,
  identityVersion: observed.identityVersion ?? null,
});

const sameRing = (a: ServedProfileDecorItem | null, b: ServedProfileDecorItem | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const sameEntry = (a: KnownPersonEntry, b: KnownPersonEntry): boolean =>
  a.username === b.username &&
  a.displayName === b.displayName &&
  a.avatar === b.avatar &&
  a.identityVersion === b.identityVersion &&
  sameRing(a.ring, b.ring);

function merged(previous: KnownPersonEntry | undefined, observed: ObservedPerson): KnownPersonEntry {
  if (observed.yields === true && previous !== undefined && previous.identityVersion !== null) return previous;
  if (previous === undefined || (observed.identityVersion ?? null) !== null) return replaced(observed);
  const next = {
    id: observed.id,
    username: observed.username ?? previous.username,
    displayName: observed.displayName ?? previous.displayName,
    avatar: observed.avatar ?? previous.avatar,
    ring: observed.ring ?? previous.ring,
  };
  const unchanged = sameEntry({ ...next, identityVersion: previous.identityVersion }, previous);
  return { ...next, identityVersion: unchanged ? previous.identityVersion : null };
}

const handleKey = (handle: string): string => handle.trim().toLowerCase();

export function createKnownPeopleStore(options: { readonly capacity?: number } = {}): KnownPeopleStore {
  const capacity = options.capacity ?? DEFAULT_CAPACITY;
  let table = new Map<string, KnownPersonEntry>();
  let epoch = 0;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((listener) => listener());

  const bounded = (): void => {
    const excess = table.size - capacity;
    if (excess <= 0) return;
    [...table.keys()].slice(0, excess).forEach((id) => table.delete(id));
  };

  return {
    remember: (people) => {
      const changed = people.reduce((count, observed) => {
        if (observed.id === '') return count;
        const previous = table.get(observed.id);
        const next = merged(previous, observed);
        table.delete(observed.id);
        table.set(observed.id, previous !== undefined && sameEntry(previous, next) ? previous : next);
        return previous !== undefined && sameEntry(previous, next) ? count : count + 1;
      }, 0);
      bounded();
      if (changed > 0) notify();
    },
    person: (id) => table.get(id) ?? null,
    personByUsername: (handle) => {
      const key = handleKey(handle);
      if (key === '') return null;
      return [...table.values()].reverse().find((entry) => entry.username !== null && handleKey(entry.username) === key) ?? null;
    },
    idsNeedingIdentity: (refs) => [
      ...new Set(refs.filter((ref) => table.get(ref.id)?.identityVersion !== ref.identityVersion).map((ref) => ref.id)),
    ],
    restore: (entries) => {
      const seen = table;
      table = new Map([...entries.filter((entry) => !seen.has(entry.id)).map((entry) => [entry.id, entry] as const), ...seen]);
      bounded();
      if (entries.length > 0) notify();
    },
    entries: () => [...table.values()],
    clear: () => {
      const had = table.size > 0;
      table = new Map();
      epoch += 1;
      if (had) notify();
    },
    epoch: () => epoch,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
