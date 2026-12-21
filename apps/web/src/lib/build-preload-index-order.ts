/**
 * UNE LISTE DE PRÉCHARGEMENT EST UN ENSEMBLE : on la range dans l'ordre de la table (#25546).
 *
 * Chaque `import()` d'écran porte ses dépendances en indices de la table du chunk (`__vite__mapDeps([…])`), dans
 * l'ordre où Vite les a découvertes — un ordre propre à chaque écran. Les listes de l'entrée pèsent ~12 Ko gzip à la
 * première peinture, et cet ordre arbitraire empêche gzip de reconnaître les mêmes suites d'une route à l'autre.
 * Rangées en ordre croissant, les dépendances partagées deviennent des sous-suites communes : mesuré sur l'entrée,
 * 55 343 → 52 467 octets gzip. Le préchargeur pose ses `<link rel=modulepreload>` d'un même tour synchrone : l'ordre
 * de la liste ne change ni l'ensemble chargé, ni ce qui attend quoi. Les octets ne changent que de place.
 */
const MAP_DEPS_CALL = /__vite__mapDeps\(\[([\d,]*)\]\)/g;

const ascending = (list: string): string =>
  list === ''
    ? list
    : list
        .split(',')
        .map(Number)
        .sort((left, right) => left - right)
        .join(',');

export const sortedPreloadIndexLists = (code: string): string =>
  code.replace(MAP_DEPS_CALL, (_call, list: string) => `__vite__mapDeps([${ascending(list)}])`);
