/**
 * **LES PUBLICATIONS SUPPRIMÉES EN FIXTURES** (#25872) — le pendant de `recordFixtureStory` (`stories-publish.ts`) et
 * de `recordFixtureMood` (`status.ts`) : sans lui, supprimer ma story hors réseau ne tenait que jusqu'à la relecture
 * suivante, le plateau et le corpus du lecteur resservant le corpus littéral d'origine.
 *
 * Le registre vit le temps de l'ONGLET (`sessionStorage`, jamais `localStorage`) : un rechargement ne ressuscite pas
 * ce que l'utilisateur a supprimé, et un nouvel onglet repart du corpus de démonstration. Sans stockage de session
 * (navigation privée qui refuse, `bun test` sans DOM), il se replie sur la mémoire du module.
 *
 * Ce module n'est chargé qu'à la demande, par les branches `__FIXTURES__ && source === 'fixtures'` : le chemin réseau
 * réel ne le lit jamais, et il ne pèse rien au premier rendu.
 */
export const FIXTURE_REMOVALS_STORAGE_KEY = 'meeshy.fixtures.removed-posts';

const memory = new Set<string>();

const tabStorage = (): Storage | undefined => {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
};

const isIdList = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const parsed = (raw: string | null): readonly string[] => {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return isIdList(value) ? value : [];
  } catch {
    return [];
  }
};

const readRemovals = (): ReadonlySet<string> => {
  const storage = tabStorage();
  if (storage === undefined) return memory;
  try {
    return new Set(parsed(storage.getItem(FIXTURE_REMOVALS_STORAGE_KEY)));
  } catch {
    return memory;
  }
};

const writeRemovals = (ids: ReadonlySet<string>): void => {
  memory.clear();
  ids.forEach((id) => memory.add(id));
  try {
    tabStorage()?.setItem(FIXTURE_REMOVALS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    return;
  }
};

export function recordFixtureRemoval(postId: string): void {
  const current = readRemovals();
  if (current.has(postId)) return;
  writeRemovals(new Set([...current, postId]));
}

/** Une publication de l'onglet qui reprend un identifiant supprimé avant un rechargement est une AUTRE publication. */
export function forgetFixtureRemoval(postId: string): void {
  const current = readRemovals();
  if (!current.has(postId)) return;
  writeRemovals(new Set([...current].filter((id) => id !== postId)));
}

/** Le corpus servi, privé de ce qui a été supprimé dans cet onglet — comme la passerelle ne le sert plus. */
export function withoutFixtureRemovals<T extends { readonly id: string }>(posts: readonly T[]): readonly T[] {
  const removed = readRemovals();
  return removed.size === 0 ? posts : posts.filter((post) => !removed.has(post.id));
}

/** Rend le registre vide : un témoin qui supprime en fixtures ne laisse rien au suivant. */
export function resetFixtureStoryRemovals(): void {
  memory.clear();
  try {
    tabStorage()?.removeItem(FIXTURE_REMOVALS_STORAGE_KEY);
  } catch {
    return;
  }
}
