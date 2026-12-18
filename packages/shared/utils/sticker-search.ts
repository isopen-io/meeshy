/**
 * LA RECHERCHE ET LA SUGGESTION DE STICKERS PAR LE SENS (#22809) — pures,
 * sur l'appareil : aucun texte ne part au serveur, que la conversation soit
 * chiffrée ou non.
 *
 * L'index se construit UNE fois par jeu de langues (celles du prisme du
 * lecteur, dans leur ordre) depuis `core.json` et les fichiers de langue
 * chargés. Il répond à deux questions :
 * - `searchStickers` — le champ « Chercher un sticker » : chaque mot tapé est
 *   un PRÉFIXE (« amou » trouve « amoureux ») ;
 * - `suggestStickers` — le message en cours d'écriture : un mot-clé présent
 *   dans le message, le DERNIER mot tapé, et les mots qui trahissent une
 *   humeur (« je suis trop énervé » ⇒ rage), avec au plus quelques stickers
 *   par catégorie pour que la proposition reste variée.
 *
 * Les poids reprennent ceux du prototype validé sur le canvas du projet :
 * mot-clé +4, dernier mot +4, humeur +3, titre +2.
 */
import type {
  StickerCatalogueCore,
  StickerCatalogueEntry,
  StickerCatalogueLanguage,
  StickerCatalogueLanguageDoc,
  StickerMood,
} from '../types/sticker-catalogue.js';

export type StickerMatchReason = 'mot' | 'dernier-mot' | 'humeur' | 'titre';

export type StickerMatch = {
  readonly entry: StickerCatalogueEntry;
  readonly score: number;
  readonly reasons: readonly StickerMatchReason[];
  /** Le mot ou la phrase du texte qui a fait sortir ce sticker. */
  readonly matched: string;
};

export type StickerSemanticsView = {
  readonly title: string;
  readonly mood: StickerMood;
  readonly moodLabel: string;
  readonly category: string;
  readonly categoryLabel: string;
  readonly keywords: readonly string[];
};

export type StickerSearchIndex = {
  readonly entries: readonly StickerCatalogueEntry[];
  readonly languages: readonly StickerCatalogueLanguage[];
  readonly docs: readonly StickerCatalogueLanguageDoc[];
  /** Terme normalisé → indices des stickers qui le portent en mot-clé. */
  readonly keywords: ReadonlyMap<string, readonly number[]>;
  /** Terme normalisé → indices des stickers dont le TITRE le contient. */
  readonly titleWords: ReadonlyMap<string, readonly number[]>;
  /** Mot normalisé → humeurs qu'il trahit. */
  readonly moodWords: ReadonlyMap<string, readonly StickerMood[]>;
  readonly byMood: ReadonlyMap<StickerMood, readonly number[]>;
  readonly byId: ReadonlyMap<string, number>;
};

const ARABIC_MARKS = /[ً-ٰٟـ]/g;
const ALEF = /[آأإ]/g;

/** Minuscules, sans accents ni ligatures, apostrophes et tirets en espaces : « T’inquiète » et « t inquiete » se rencontrent. */
export function normalizeStickerText(text: string): string {
  return text
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(ARABIC_MARKS, '')
    .replace(ALEF, 'ا')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}]+/gu, ' ')
    .trim();
}

const words = (text: string): readonly string[] => {
  const normalized = normalizeStickerText(text);
  return normalized === '' ? [] : normalized.split(' ');
};

const pushTo = <K,>(map: Map<K, number[]>, key: K, value: number): void => {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else if (list[list.length - 1] !== value) list.push(value);
};

/** Les mots-clés d'un sticker dans une langue : la clé française, ou ses traductions. */
const keywordsIn = (entry: StickerCatalogueEntry, doc: StickerCatalogueLanguageDoc): readonly string[] =>
  doc.lang === 'fr' ? (entry.k ?? []) : (entry.k ?? []).flatMap((key) => doc.keywords[key] ?? []);

const titleIn = (entry: StickerCatalogueEntry, doc: StickerCatalogueLanguageDoc | undefined): string =>
  doc === undefined || doc.lang === 'fr' ? entry.t : (doc.titles[entry.id] ?? entry.t);

/**
 * Un mot-clé porté par au moins trois stickers dont une large part partage
 * une humeur TRAHIT cette humeur : le lexique écrit à la main s'en trouve
 * complété par le catalogue lui-même (« énervé » ⇒ rage ET agacement, deux
 * humeurs qui se le partagent presque à parts égales).
 */
const MOOD_EVIDENCE_MIN = 3;
const MOOD_EVIDENCE_SHARE = 0.4;

export function buildStickerSearchIndex(
  core: StickerCatalogueCore,
  docs: readonly StickerCatalogueLanguageDoc[],
): StickerSearchIndex {
  const keywords = new Map<string, number[]>();
  const titleWords = new Map<string, number[]>();
  const moodWords = new Map<string, StickerMood[]>();
  const byMood = new Map<StickerMood, number[]>();
  core.stickers.forEach((entry, index) => {
    pushTo(byMood, entry.m, index);
    docs.forEach((doc) => {
      keywordsIn(entry, doc).forEach((keyword) => {
        const term = normalizeStickerText(keyword);
        if (term !== '') pushTo(keywords, term, index);
      });
      words(titleIn(entry, doc)).forEach((word) => {
        if (word.length > 1) pushTo(titleWords, word, index);
      });
    });
  });
  docs.forEach((doc) => {
    Object.entries(doc.moods).forEach(([mood, { label, words: triggers }]) => {
      [label, ...triggers].forEach((trigger) => {
        const term = normalizeStickerText(trigger);
        if (term === '') return;
        const list = moodWords.get(term) ?? [];
        if (!list.includes(mood as StickerMood)) moodWords.set(term, [...list, mood as StickerMood]);
      });
    });
  });
  keywords.forEach((stickers, term) => {
    if (stickers.length < MOOD_EVIDENCE_MIN) return;
    const counts = new Map<StickerMood, number>();
    stickers.forEach((i) => counts.set(core.stickers[i]!.m, (counts.get(core.stickers[i]!.m) ?? 0) + 1));
    const evident = [...counts.entries()].filter(([, count]) => count / stickers.length >= MOOD_EVIDENCE_SHARE).map(([mood]) => mood);
    const list = moodWords.get(term) ?? [];
    const added = evident.filter((mood) => !list.includes(mood));
    if (added.length > 0) moodWords.set(term, [...list, ...added]);
  });
  return {
    entries: core.stickers,
    languages: docs.map((doc) => doc.lang),
    docs,
    keywords,
    titleWords,
    moodWords,
    byMood,
    byId: new Map(core.stickers.map((entry, index) => [entry.id, index])),
  };
}

type Tally = { score: number; reasons: Set<StickerMatchReason>; matched: string };

const credit = (tallies: Map<number, Tally>, index: number, points: number, reason: StickerMatchReason, matched: string): void => {
  const tally = tallies.get(index);
  if (tally === undefined) {
    tallies.set(index, { score: points, reasons: new Set([reason]), matched });
    return;
  }
  if (tally.reasons.has(reason) && reason !== 'mot') return;
  tally.score += points;
  tally.reasons.add(reason);
};

/** Une phrase est PRÉSENTE dans un texte si elle y figure mot pour mot, bornée par des espaces. */
const contains = (haystack: string, phrase: string): boolean => ` ${haystack} `.includes(` ${phrase} `);

export type StickerQueryOptions = {
  readonly limit?: number;
  /** Les packs que le lecteur a installés ; absent ⇒ tous. */
  readonly packs?: ReadonlySet<string>;
  /** Au plus N stickers par catégorie dans le résultat — la variété avant la redite. */
  readonly perCategory?: number;
};

function rank(index: StickerSearchIndex, tallies: Map<number, Tally>, options: StickerQueryOptions): readonly StickerMatch[] {
  const limit = options.limit ?? 24;
  const perCategory = options.perCategory ?? Number.POSITIVE_INFINITY;
  const seen = new Map<string, number>();
  return [...tallies.entries()]
    .filter(([i]) => options.packs === undefined || options.packs.has(index.entries[i]!.f))
    .sort(([a, x], [b, y]) => y.score - x.score || a - b)
    .flatMap(([i, tally]) => {
      const entry = index.entries[i]!;
      const count = seen.get(entry.c) ?? 0;
      if (count >= perCategory) return [];
      seen.set(entry.c, count + 1);
      return [{ entry, score: tally.score, reasons: [...tally.reasons], matched: tally.matched }];
    })
    .slice(0, limit);
}

const moodsOf = (index: StickerSearchIndex, text: string): readonly (readonly [StickerMood, string])[] => {
  const normalized = normalizeStickerText(text);
  return [...index.moodWords.entries()].flatMap(([term, moods]) => (contains(normalized, term) ? moods.map((mood) => [mood, term] as const) : []));
};

/** Ce que le MESSAGE en cours appelle — `[]` quand rien ne s'y rapporte : on ne propose pas au hasard. */
export function suggestStickers(index: StickerSearchIndex, message: string, options: StickerQueryOptions = {}): readonly StickerMatch[] {
  const normalized = normalizeStickerText(message);
  if (normalized === '') return [];
  const tokens = normalized.split(' ');
  const last = tokens[tokens.length - 1]!;
  const tallies = new Map<number, Tally>();
  index.keywords.forEach((stickers, term) => {
    if (!contains(normalized, term)) return;
    const bonus = term.split(' ').length - 1;
    stickers.forEach((i) => credit(tallies, i, 4 + bonus, 'mot', term));
    if (term === last || term.endsWith(` ${last}`)) stickers.forEach((i) => credit(tallies, i, 4, 'dernier-mot', term));
  });
  moodsOf(index, message).forEach(([mood, term]) => index.byMood.get(mood)?.forEach((i) => credit(tallies, i, 3, 'humeur', term)));
  tokens.forEach((token) => index.titleWords.get(token)?.forEach((i) => credit(tallies, i, 2, 'titre', token)));
  return rank(index, tallies, { perCategory: 2, limit: 12, ...options });
}

/** Le champ de recherche : chaque mot tapé est un PRÉFIXE, et un sticker qui répond à TOUS les mots passe devant. */
export function searchStickers(index: StickerSearchIndex, query: string, options: StickerQueryOptions = {}): readonly StickerMatch[] {
  const tokens = words(query).filter((token) => token.length > 0);
  if (tokens.length === 0) return [];
  const normalized = tokens.join(' ');
  const tallies = new Map<number, Tally>();
  const hitsPerToken = new Map<number, Set<string>>();
  const hit = (i: number, token: string) => hitsPerToken.set(i, (hitsPerToken.get(i) ?? new Set()).add(token));
  index.keywords.forEach((stickers, term) => {
    const termWords = term.split(' ');
    const exact = term === normalized;
    tokens.forEach((token) => {
      if (!termWords.some((word) => word.startsWith(token))) return;
      stickers.forEach((i) => {
        credit(tallies, i, exact ? 8 : termWords.includes(token) ? 4 : 2, 'mot', term);
        hit(i, token);
      });
    });
  });
  index.titleWords.forEach((stickers, word) => {
    tokens.forEach((token) => {
      if (!word.startsWith(token)) return;
      stickers.forEach((i) => {
        credit(tallies, i, 2, 'titre', word);
        hit(i, token);
      });
    });
  });
  moodsOf(index, normalized).forEach(([mood, term]) => index.byMood.get(mood)?.forEach((i) => credit(tallies, i, 3, 'humeur', term)));
  hitsPerToken.forEach((hits, i) => {
    if (tokens.length > 1 && hits.size === tokens.length) credit(tallies, i, 4 * tokens.length, 'mot', normalized);
  });
  return rank(index, tallies, options);
}

/** Un résultat de recherche, et si son pack est déjà installé : sinon, l'utiliser installera le pack. */
export type StickerSearchHit = StickerMatch & { readonly installed: boolean };

export type StickerInstalledFirstOptions = {
  /** Les packs que le lecteur a installés : leurs stickers passent d'abord. */
  readonly installed: ReadonlySet<string>;
  /** Les packs masqués de la boutique : jamais offerts à qui ne les a pas installés. */
  readonly hidden?: ReadonlySet<string>;
  /** La borne du résultat ENTIER, installés compris. */
  readonly limit?: number;
  readonly perCategory?: number;
};

/**
 * La recherche de la feuille de stickers (#23736, directive du porteur du 2026-12-13) : les stickers des
 * packs INSTALLÉS d'abord, puis le contenu des autres packs, que l'usage d'un sticker installera. Sur
 * l'appareil, comme `searchStickers` : aucun texte tapé ne part au serveur.
 */
export function searchStickersInstalledFirst(index: StickerSearchIndex, query: string, options: StickerInstalledFirstOptions): readonly StickerSearchHit[] {
  const limit = options.limit ?? 24;
  const hidden = options.hidden ?? new Set<string>();
  const perCategory = options.perCategory === undefined ? {} : { perCategory: options.perCategory };
  const mine = searchStickers(index, query, { ...perCategory, limit, packs: options.installed }).map((match) => ({ ...match, installed: true }));
  const room = limit - mine.length;
  if (room <= 0) return mine;
  const others = new Set(index.entries.map((entry) => entry.f).filter((pack) => !options.installed.has(pack) && !hidden.has(pack)));
  const theirs = searchStickers(index, query, { ...perCategory, limit: room, packs: others }).map((match) => ({ ...match, installed: false }));
  return [...mine, ...theirs];
}

/** Ce qu'un sticker VEUT DIRE dans une langue — titre, humeur, catégorie et mots-clés, pour la fiche et pour la copie. */
export function stickerSemanticsIn(
  index: StickerSearchIndex,
  id: string,
  language: StickerCatalogueLanguage,
): StickerSemanticsView | null {
  const position = index.byId.get(id);
  if (position === undefined) return null;
  const entry = index.entries[position]!;
  const doc = index.docs.find((d) => d.lang === language) ?? index.docs[0];
  return {
    title: titleIn(entry, doc),
    mood: entry.m,
    moodLabel: doc?.moods[entry.m]?.label ?? entry.m,
    category: entry.c,
    categoryLabel: doc?.categories[entry.c] ?? entry.c,
    keywords: doc === undefined ? (entry.k ?? []) : keywordsIn(entry, doc),
  };
}
