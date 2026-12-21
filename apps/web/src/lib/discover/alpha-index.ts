/**
 * **L'INDEX ALPHABÉTIQUE D'UNE LISTE D'AMIS** (#22495, C1–C5) — lois pures, sans DOM ni horloge : la lettre d'un
 * nom, les groupes par lettre, la lettre qu'atteint un toucher, et quand le rail se montre.
 *
 * - **La lettre** : la première lettre du nom affiché, accents repliés (É → E, Œ → O) ; ce qui ne commence pas par une
 *   lettre latine (chiffre, émoji, autre écriture) se range sous « # », en dernier.
 * - **L'ordre** : celui de la langue du lecteur (`Intl.Collator`, accents et casse ignorés, nombres naturels), puis
 *   l'identifiant pour départager deux homonymes.
 * - **Une lettre sans entrée** reste touchable : elle mène à la lettre SUIVANTE qui en a, sinon à la dernière.
 * - **Le rail ne se montre pas** pendant une recherche, ni quand la liste est trop courte pour défiler :
 *   `ALPHA_INDEX_MIN_ROWS` lignes au moins (une ligne d'ami fait 64 px ; sous l'en-tête, la recherche et les puces,
 *   un téléphone de 844 px en montre dix), et deux lettres au moins.
 */

export const ALPHA_INDEX_OTHERS = '#';

export const ALPHA_INDEX_LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ALPHA_INDEX_OTHERS] as const;

export type AlphaLetter = (typeof ALPHA_INDEX_LETTERS)[number];

export const ALPHA_INDEX_MIN_ROWS = 12;

const LATIN = /^[A-Z]$/;

/** La lettre d'un nom : sa première lettre, accents repliés, en capitale ; « # » sinon. */
export function alphaLetterOf(name: string | null, locale: string): AlphaLetter {
  const first = (name ?? '').trim().normalize('NFKD').replace(/\p{M}/gu, '').replace(/^Œ|^œ/u, 'O').replace(/^Æ|^æ/u, 'A').slice(0, 1).toLocaleUpperCase(locale);
  return LATIN.test(first) ? (first as AlphaLetter) : ALPHA_INDEX_OTHERS;
}

export type AlphaGroup<T> = { readonly letter: AlphaLetter; readonly items: readonly T[] };

/** La liste rangée par lettre, A…Z puis « # », chaque groupe trié dans la langue du lecteur. */
export function alphaGroupsOf<T>(items: readonly T[], params: { readonly nameOf: (item: T) => string | null; readonly idOf: (item: T) => string; readonly locale: string }): readonly AlphaGroup<T>[] {
  const collator = new Intl.Collator(params.locale, { sensitivity: 'base', numeric: true });
  const sorted = [...items].sort((a, b) => collator.compare(params.nameOf(a) ?? '', params.nameOf(b) ?? '') || (params.idOf(a) < params.idOf(b) ? -1 : params.idOf(a) > params.idOf(b) ? 1 : 0));
  return ALPHA_INDEX_LETTERS.flatMap((letter) => {
    const members = sorted.filter((item) => alphaLetterOf(params.nameOf(item), params.locale) === letter);
    return members.length === 0 ? [] : [{ letter, items: members }];
  });
}

/** La lettre où mène un toucher sur `letter` : elle-même si elle a des entrées, sinon la suivante qui en a, sinon la dernière. */
export function alphaTarget(letter: AlphaLetter, filled: readonly AlphaLetter[]): AlphaLetter | null {
  if (filled.length === 0) return null;
  const from = ALPHA_INDEX_LETTERS.indexOf(letter);
  const next = ALPHA_INDEX_LETTERS.slice(from).find((candidate) => filled.includes(candidate));
  return next ?? filled.at(-1) ?? null;
}

/** La lettre du rail sous le doigt, à `offset` px du haut d'un rail de `height` px : la plus proche, bornée au rail. */
export function alphaLetterAt(offset: number, height: number): AlphaLetter {
  const count = ALPHA_INDEX_LETTERS.length;
  const index = height <= 0 ? 0 : Math.min(count - 1, Math.max(0, Math.floor((offset / height) * count)));
  return ALPHA_INDEX_LETTERS[index] ?? ALPHA_INDEX_OTHERS;
}

/** L'élément ajustable : la lettre remplie suivante (`+1`) ou précédente (`-1`) ; au bord, elle reste. */
export function alphaStep(current: AlphaLetter | null, filled: readonly AlphaLetter[], direction: 1 | -1): AlphaLetter | null {
  if (filled.length === 0) return null;
  if (current === null || !filled.includes(current)) return direction === 1 ? (filled[0] ?? null) : (filled.at(-1) ?? null);
  const index = filled.indexOf(current);
  return filled[Math.min(filled.length - 1, Math.max(0, index + direction))] ?? current;
}

/** Le rail se montre : pas de recherche, une liste qui défile, au moins deux lettres. */
export const showsAlphaIndex = (params: { readonly rows: number; readonly letters: number; readonly searching: boolean }): boolean =>
  !params.searching && params.rows >= ALPHA_INDEX_MIN_ROWS && params.letters >= 2;
