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

/**
 * LA TABLE SE RANGE PAR CO-OCCURRENCE (#21663). La table des noms (`m.f=[…]`) suit l'ordre de découverte de Vite :
 * deux fichiers que les mêmes routes préchargent y sont loin l'un de l'autre, et leurs indices aussi. On la range en
 * CHAÎNE : elle part du nom que le plus de listes citent, puis prend chaque fois le nom qui partage le plus de listes
 * avec le précédent (à égalité : la plus grande part de listes communes, puis l'ordre des signatures — les rangs des
 * listes qui le citent, de la plus longue à la plus courte). Les fichiers que les mêmes routes préchargent deviennent
 * des indices voisins, et chaque liste une suite que gzip reconnaît d'une route à l'autre. Mesuré sur l'entrée : voir
 * `budgets.json › first_paint`. Chaque appel précharge exactement les mêmes fichiers ; seuls la place des noms et les
 * indices qui les désignent changent.
 */
const TABLE = /(m\.f=\[)((?:"[^"]*",)*"[^"]*")(\])/;
const QUOTED = /"([^"]*)"/g;

const listOf = (list: string): readonly number[] => (list === '' ? [] : list.split(',').map(Number));

const byRanks = (left: readonly number[], right: readonly number[]): number => {
  const shared = Math.min(left.length, right.length);
  const differing = Array.from({ length: shared }, (_, at) => (left[at] ?? 0) - (right[at] ?? 0)).find((delta) => delta !== 0);
  return differing ?? left.length - right.length;
};

const byName = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

const signatureOrder = (names: readonly string[], ranksOf: readonly (readonly number[])[]): readonly number[] =>
  names
    .map((_, index) => index)
    .sort((left, right) => {
      const leftRanks = ranksOf[left] ?? [];
      const rightRanks = ranksOf[right] ?? [];
      const leftUnlisted = leftRanks.length === 0;
      if (leftUnlisted !== (rightRanks.length === 0)) return leftUnlisted ? 1 : -1;
      return byRanks(leftRanks, rightRanks) || byName(names[left] ?? '', names[right] ?? '');
    });

type Closeness = { readonly shared: number; readonly jaccard: number };

const closeness = (left: ReadonlySet<number>, right: ReadonlySet<number>): Closeness => {
  const shared = [...left].filter((list) => right.has(list)).length;
  const union = left.size + right.size - shared;
  return { shared, jaccard: union === 0 ? 0 : shared / union };
};

const chainOrder = (signature: readonly number[], listsOf: readonly ReadonlySet<number>[]): readonly number[] => {
  const place = new Map(signature.map((index, at) => [index, at] as const));
  const placeOf = (index: number): number => place.get(index) ?? 0;
  const sizeOf = (index: number): number => listsOf[index]?.size ?? 0;
  const first = signature.reduce((best, index) => (sizeOf(index) > sizeOf(best) ? index : best), signature[0] ?? 0);
  const closer = (from: ReadonlySet<number>, left: number, right: number): boolean => {
    const a = closeness(from, listsOf[left] ?? new Set());
    const b = closeness(from, listsOf[right] ?? new Set());
    if (a.shared !== b.shared) return a.shared > b.shared;
    if (a.jaccard !== b.jaccard) return a.jaccard > b.jaccard;
    return placeOf(left) < placeOf(right);
  };
  const remaining = new Set(signature.filter((index) => index !== first));
  const chain = [first];
  while (remaining.size > 0) {
    const from = listsOf[chain[chain.length - 1] ?? first] ?? new Set<number>();
    const next = [...remaining].reduce((best, index) => (closer(from, index, best) ? index : best));
    chain.push(next);
    remaining.delete(next);
  }
  return chain;
};

export const preloadTableByCoOccurrence = (code: string): string => {
  const table = TABLE.exec(code);
  if (table === null) return code;
  const calls = [...code.matchAll(MAP_DEPS_CALL)];
  if (calls.length !== code.split('__vite__mapDeps(').length - 1) {
    throw new Error('preloadTableByCoOccurrence : un appel de __vite__mapDeps ne porte pas une liste littérale');
  }
  const names = [...(table[2] ?? '').matchAll(QUOTED)].map((match) => match[1] ?? '');
  const lists = calls.map((call) => listOf(call[1] ?? ''));
  const rankOf = new Map(
    lists
      .map((list, at) => ({ list, at }))
      .sort((left, right) => right.list.length - left.list.length || left.at - right.at)
      .map(({ at }, rank) => [at, rank] as const),
  );
  const listsOf = names.map((_, index) => new Set(lists.flatMap((list, at) => (list.includes(index) ? [rankOf.get(at) ?? 0] : []))));
  const order = chainOrder(
    signatureOrder(
      names,
      listsOf.map((ranks) => [...ranks].sort((left, right) => left - right)),
    ),
    listsOf,
  );
  const newIndexOf = new Map(order.map((old, index) => [old, index] as const));
  const renumbered = code.replace(
    MAP_DEPS_CALL,
    (_call, list: string) =>
      `__vite__mapDeps([${listOf(list)
        .map((index) => newIndexOf.get(index) ?? index)
        .sort((left, right) => left - right)
        .join(',')}])`,
  );
  return renumbered.replace(TABLE, (_whole, open: string, _names: string, close: string) => `${open}${order.map((index) => `"${names[index]}"`).join(',')}${close}`);
};

/**
 * UNE SUITE D'INDICES VOISINS S'ÉCRIT PAR SES DEUX BOUTS (#25658). Rangée par co-occurrence (ci-dessus), la table fait
 * de chaque liste quelques suites d'indices consécutifs — `12,13,14,…,40` — que gzip compresse mal : chaque nombre
 * diffère du précédent. Écrite « 12-40 », la suite ne coûte plus que ses deux bouts, et un module découpé en deux,
 * dont les moitiés sont préchargées par les mêmes routes, ne fait qu'allonger les suites où il était. Mesuré sur
 * l'entrée : voir `budgets.json › first_paint`. La table et les fichiers préchargés ne changent pas ; `__vite__mapDeps`
 * relit la chaîne (`ranged`), et refuse un chunk dont il ne reconnaît pas la définition plutôt que de laisser passer
 * des indices là où le préchargeur attend des noms.
 */
const WRITTEN_MAP_DEPS_BODY = '=>i.map(i=>d[i])';
const RANGED_MAP_DEPS_BODY = '=>i?i.split(",").flatMap(r=>{let[a,b=a]=r.split("-").map(Number),o=[];for(;a<=b;)o.push(d[a++]);return o}):[]';

const runsOf = (list: string): string => {
  const indices = listOf(list);
  const starts = indices.filter((index, at) => at === 0 || indices[at - 1] !== index - 1);
  return starts
    .map((start) => {
      const end = indices.slice(indices.indexOf(start)).find((index, at, rest) => rest[at + 1] !== index + 1) ?? start;
      return end - start >= 2 ? `${start}-${end}` : Array.from({ length: end - start + 1 }, (_, at) => start + at).join(',');
    })
    .join(',');
};

export const rangedPreloadIndexLists = (code: string): string => {
  if (!code.includes('__vite__mapDeps([')) return code;
  if (!code.includes(WRITTEN_MAP_DEPS_BODY)) throw new Error('rangedPreloadIndexLists : la définition de __vite__mapDeps n’est pas celle que Vite écrit');
  return code.replace(WRITTEN_MAP_DEPS_BODY, RANGED_MAP_DEPS_BODY).replace(MAP_DEPS_CALL, (_call, list: string) => `__vite__mapDeps("${runsOf(list)}")`);
};

/**
 * LE DOSSIER COMMUN DES NOMS S'ÉCRIT UNE FOIS (#25668). Chaque nom de la table commence par `assets/` : sur l'entrée,
 * ~1 000 fois sept octets que gzip réduit mal, parce que chaque occurrence s'intercale entre deux empreintes qu'il ne
 * comprime pas. La table perd ce dossier, et le rend à chaque nom à sa première lecture (`.map(f=>"assets/"+f)`) :
 * `__vite__mapDeps`, ses deux formes de liste et le préchargeur lisent les mêmes chaînes qu'avant. Mesuré sur l'entrée :
 * voir `budgets.json › first_paint`. Une table dont les noms ne partagent pas un dossier reste telle quelle.
 */
const directoryOf = (name: string): string => name.slice(0, name.lastIndexOf('/') + 1);

export const factoredPreloadDirectory = (code: string): string => {
  const table = TABLE.exec(code);
  if (table === null) return code;
  const names = [...(table[2] ?? '').matchAll(QUOTED)].map((match) => match[1] ?? '');
  const directory = directoryOf(names[0] ?? '');
  if (directory === '' || !names.every((name) => name.startsWith(directory) && !name.slice(directory.length).includes('/'))) return code;
  const bare = names.map((name) => `"${name.slice(directory.length)}"`).join(',');
  return code.replace(TABLE, () => `m.f=[${bare}].map(f=>${JSON.stringify(directory)}+f)`);
};

/**
 * Le décodeur coûte quelques dizaines d'octets à chaque chunk qui porte des `import()` : un chunk aux listes courtes y
 * perdrait (`call-grid`, `call-transcript-panel`), comme une table courte perdrait au dossier factorisé. On garde la
 * forme la plus légère, mesurée par `sizeOf` (gzip -9 à la construction).
 */
export const lighterPreloadIndexLists = (code: string, sizeOf: (code: string) => number): string => {
  const ranged = rangedPreloadIndexLists(code);
  return [ranged, factoredPreloadDirectory(code), factoredPreloadDirectory(ranged)].reduce(
    (lightest, candidate) => (sizeOf(candidate) < sizeOf(lightest) ? candidate : lightest),
    code,
  );
};
