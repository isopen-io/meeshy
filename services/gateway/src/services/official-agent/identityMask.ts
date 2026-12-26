/**
 * LE MASQUE DES IDENTITÉS (#24284) — ce qui part chez le fournisseur d'IA ne nomme personne.
 *
 * E-mails `[E1]`, liens `[L1]`, numéros `[T1]`, pseudos et noms `[P1]` : le texte part avec des
 * jetons, la réponse revient avec les mêmes, et la passerelle les remet. La table vit le temps
 * d'une réponse, en mémoire ; elle ne s'écrit nulle part.
 *
 * C'est de la PSEUDONYMISATION : un nom inconnu du carnet peut passer, comme un prénom qui est
 * aussi un mot courant (« Mia », « Li ») écrit sans majuscule. Dans le doute, on masque.
 *
 * Un message vient de n'importe qui : chaque motif est BORNÉ ou LINÉAIRE, aucun ne relit le texte à l'infini.
 */
type TokenKind = 'P' | 'T' | 'E' | 'L';

type Segment = { readonly text: string; readonly hidden: boolean };
type Span = { readonly start: number; readonly end: number };

export type IdentityMask = {
  hide(text: string): string;
  /** Un jeton que personne n'a posé (inventé par le modèle) devient « … ». */
  restore(text: string): string;
};

const TOKEN = /\[([PTEL])(\d{1,4})\]/g;
const EMAIL = /[^\s@<>()[\],;:"]{1,64}@(?:[^\s@<>()[\],;:".]{1,63}\.){1,8}[^\s@<>()[\],;:".]{0,62}[\p{L}\p{N}]/gu;
/** `https://` se reconnaît partout ; seule une lettre LATINE collée devant change un schéma : « 访问www.… » est une adresse. */
const SCHEME_LINK = /(?:https?:\/\/|(?<![a-z0-9])[a-z][a-z0-9+.-]{1,20}:\/\/|(?<![a-z0-9.])www\.)[^\s<>"]+/giu;
const DOMAIN_LABELS = String.raw`(?<![\p{L}\p{N}@])(?:[\p{L}\p{N}][\p{L}\p{N}_-]{0,62}\.){1,5}`;
const BARE_LINK = new RegExp(
  String.raw`${DOMAIN_LABELS}(?:com|net|org|info|fr|me|io|app|co|cm|ci|ga|cd|sn|ma|be|ch|ca|uk|de|es|it|pt|eu|us|br|cn|jp|dev|ai|tv|gg|ly|link|site|shop|online|xyz)(?![\p{L}\p{N}-])(?:\/[^\s<>"]*)?`,
  'giu',
);
/**
 * Sans longueur maximale : deux numéros côte à côte, ou une carte et son échéance, ne font qu'un jeton. Entre
 * virgules ou deux-points, il faut un début de numéro et quatre groupes : une liste de notes ou d'heures reste lisible.
 */
const PHONE = new RegExp(
  [
    String.raw`(?:(?<![\p{L}\p{N}])\(?\+?\(?|(?<!\p{N})(?=0))\p{Nd}[\p{Nd}\s()./\u00B7\u2010-\u2015\u2022\u2212\uFF0D-]{5,}\p{Nd}`,
    String.raw`(?<!\p{Nd})(?:\+\p{Nd}{1,3}|0\p{Nd}{1,2})([,;:_]\s?)\p{Nd}{2,3}(?:\1\p{Nd}{2,3}){2,}\p{Nd}*`,
    String.raw`\p{Nd}{8,}`,
  ].join('|'),
  'gu',
);
const HANDLE = /(?<![\p{L}\p{N}_])@[\p{L}\p{N}_][\p{L}\p{N}_.-]{1,40}/gu;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const BETWEEN_WORDS = /^[\s_'’.-]{1,3}$/u;
const TRAILING_PUNCTUATION = /[.,;:!?…)\]}»"'’]+$/u;
/** Une date RÉELLE, d'un seul séparateur, jamais l'espace : « 0475 12 34 56 » est un numéro. L'heure peut suivre. */
const [YEAR, MONTH, DAY, HOUR] = [String.raw`(?:19|20)\d{2}`, '(?:0?[1-9]|1[0-2])', '(?:0?[1-9]|[12]\\d|3[01])', '(?:[01]?\\d|2[0-3])'];
const WRITTEN_DATE = ['\\.', '-', '/'].flatMap((by) => [`${YEAR}${by}${MONTH}${by}${DAY}`, `${DAY}${by}${MONTH}${by}${YEAR}`, `${MONTH}${by}${DAY}${by}${YEAR}`]).join('|');
const ONE_DATE = `(?:${WRITTEN_DATE})(?:\\s${HOUR})?`;
const DATES = new RegExp(`^${ONE_DATE}(?:\\s?[-–/]\\s?${ONE_DATE})?$`);
const YEARS = /^(?:19|20)\d{2}\s?[-–/]\s?(?:19|20)\d{2}$/;
/** Invisibles : elles coupent un nom sans que personne le voie. Celle qui assemble un émoji reste. */
const INVISIBLE = /[\u00AD\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|(?<=[\p{L}\p{Nd}])\u200D|\u200D(?=[\p{L}\p{Nd}])/gu;
/** « et », « à », « avec », « comme », « donc » s'écrivent collés au nom arabe qui suit. */
const ARABIC_PARTICLE = /^[وفبلك]\p{M}*(?=\p{Script=Arabic}{3})/u;
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/u;

const ABOUT_SOMEONE =
  /(?<![\p{L}\p{N}])(?:qui\s+(?:est|sont|était)|c['’]est\s+qui|who\s+(?:is|are|was)|who['’]s|qui[ée]n(?:es)?\s+(?:es|son|era)|quem\s+(?:é|são|era)|chi\s+(?:è|sono|era)|wer\s+(?:ist|sind|war)|من\s+(?:هو|هي))\s+/giu;
const LOOK_FOR =
  /(?<![\p{L}\p{N}])(?:(?:re)?cherche[rz]?|(?:re)?trouve[rz]?|find|search(?:\s+for)?|look(?:ing)?\s+for|buscar?|encuentra|procurar?|encontr[ae]r?|cerca(?:re)?|trova(?:re)?|suchen?|finden?|finde|ابحث\s+عن)\s+/giu;
const ASKED_WORDS_MAX = 4;

const PHONE_DIGITS_MIN = 8;
const NAME_WORDS_MAX = 6;

/** Des mots qu'un nom peut contenir et qu'une phrase emploie sans nommer personne. */
const COMMON_WORDS = new Set(
  (
    'le la les un une des du de d l au aux et ou où en dans sur sous avec sans pour par ce cet cette ces mon ma mes ton ta tes son sa ses notre votre nos vos leur leurs ' +
    'je tu il elle on nous vous ils elles moi toi lui qui que quoi dont est sont été être ai as avons avez ont bon bonne bien mal ami amie amis mama maman papa merci bonjour salut oui non ' +
    'the a an of in on at to from with without for by and or this that these those my your his her its our their i you he she we they me him us them is are was be been good bad friend mom dad hello hi thanks yes no not ' +
    'el los las una uno unos unas del al y o con sin para por este esta mi tu su yo ella nosotros ser es son bueno buena amigo amiga hola gracias si ' +
    'os um uma uns umas do da dos das no na com sem meu minha seu sua eu ele ela bom boa amigo olá obrigado sim não ' +
    'il lo gli i uno di dal nel con senza per mio mia tuo tua suo sua io lui lei noi voi loro buono buona amico amica ciao grazie sì ' +
    'der die das den dem ein eine einen einem und oder in im am mit ohne für von zu mein meine dein deine sein seine ihr ihre ich du er sie es wir gut freund freundin hallo danke ja nein nicht'
  ).split(' ').map((word) => folded(word)),
);

/** Des mots d'un carnet qui, seuls, ne nomment personne, même avec une majuscule : « Le Boucher », « Tonton Paul ». */
const NEVER_ALONE = new Set(
  (
    'le la les un une des du de au aux et ou en mon ma mes ton ta tes sa ses notre votre nos vos leur leurs the an of and my your his her our their el los las mi tu su il lo gli der die mein meine os as meu minha ' +
    'mama maman mamie papa papi papy tonton tata tantie tante oncle frere soeur pere mere cousin cousine mom mum dad daddy uncle aunt aunty brother sister ' +
    'bonjour salut merci oui non hello hi thanks yes no hola gracias ola obrigado ciao grazie hallo danke dr pr mr mrs ms mme mlle st'
  ).split(' '),
);

function folded(word: string): string {
  return word.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

const wordsOf = (text: string): readonly (Span & { readonly folded: string; readonly written: string })[] =>
  [...text.matchAll(WORD)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    folded: folded(match[0]),
    written: match[0],
  }));

/** Un nom se lit mot à mot dans cet arbre : cinq mille « Marie » ne coûtent pas plus qu'une. */
type NameNode = { readonly next: Map<string, NameNode>; ends: 'always' | 'capitalised' | null };
type NameIndex = { readonly root: NameNode; readonly unspaced: Set<string> };

const emptyNode = (): NameNode => ({ next: new Map(), ends: null });

const startsLikeAName = (written: string): boolean => /^[\p{Lu}\p{Lt}\p{Lo}]/u.test(written);

function learnSequence({ root }: NameIndex, sequence: readonly string[], ends: 'always' | 'capitalised'): void {
  const last = sequence.reduce<NameNode>((node, word) => {
    const known = node.next.get(word) ?? emptyNode();
    node.next.set(word, known);
    return known;
  }, root);
  if (last !== root) last.ends = last.ends === 'always' ? 'always' : ends;
}

/**
 * Le nom entier, puis chacun de ses mots : on dit « Zoé » de Zoé Mbarga. Un mot qui se lit aussi
 * dans une phrase ordinaire (« Mia », « Li ») ne nomme quelqu'un qu'avec sa majuscule. Un pseudo
 * à souligné se retient entier.
 */
function learnName(index: NameIndex, name: string): void {
  const trimmed = name.trim();
  if (UNSPACED_SCRIPT.test(trimmed) && [...trimmed].length >= 2) index.unspaced.add(trimmed);
  const words = wordsOf(trimmed).map((word) => word.folded).slice(0, NAME_WORDS_MAX);
  if (words.length > 1) learnSequence(index, words, 'always');
  if (words.length > 1 && trimmed.includes('_') && !/\s/u.test(trimmed)) return;
  for (const word of words) {
    if (word.length < 2 || NEVER_ALONE.has(word) || /^\p{Nd}+$/u.test(word)) continue;
    const ordinary = COMMON_WORDS.has(word) || (words.length > 1 && word.length < 3);
    learnSequence(index, [word], ordinary ? 'capitalised' : 'always');
  }
}

type WrittenWord = ReturnType<typeof wordsOf>[number];

/** Le plus long nom connu qui commence au mot `from` : son dernier rang, ou `null`. */
function longestNameFrom({ root }: NameIndex, text: string, words: readonly WrittenWord[], from: number, first: string): number | null {
  let node = root.next.get(first);
  let last: number | null = null;
  for (let at = from; node; at += 1) {
    if (node.ends === 'always' || (node.ends === 'capitalised' && startsLikeAName(words[at]!.written))) last = at;
    const following = words[at + 1];
    if (!following || !BETWEEN_WORDS.test(text.slice(words[at]!.end, following.start))) break;
    node = node.next.get(following.folded);
  }
  return last;
}

const knownNameSpans = (index: NameIndex) => (text: string): readonly Span[] => {
  const words = wordsOf(text);
  const spans: Span[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const particle = ARABIC_PARTICLE.exec(word.written)?.[0].length ?? 0;
    const whole = longestNameFrom(index, text, words, i, word.folded);
    const last = whole ?? (particle > 0 ? longestNameFrom(index, text, words, i, folded(word.written.slice(particle))) : null);
    if (last === null) continue;
    spans.push({ start: word.start + (whole === null ? particle : 0), end: words[last]!.end });
    i = last;
  }
  return spans;
};

const unspacedNameSpans = (index: NameIndex) => (text: string): readonly Span[] => {
  if (!UNSPACED_SCRIPT.test(text)) return [];
  const found = [...index.unspaced]
    .filter((name) => text.includes(name))
    .sort((a, b) => b.length - a.length)
    .flatMap((name) => text.split(name).slice(0, -1).reduce<Span[]>((spans, before) => {
      const start = (spans.at(-1)?.end ?? 0) + before.length;
      return [...spans, { start, end: start + name.length }];
    }, []));
  return found
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .reduce<Span[]>((kept, span) => (span.start < (kept.at(-1)?.end ?? 0) ? kept : [...kept, span]), []);
};

/** Ce qui suit « qui est » ou « cherche » : une personne, même absente du carnet. */
const askedSpans = (trigger: RegExp, admits: (written: string) => boolean) => (text: string): readonly Span[] =>
  [...text.matchAll(trigger)].flatMap((match) => {
    const from = match.index + match[0].length;
    const following = wordsOf(text.slice(from, from + 200));
    const taken = following.slice(0, ASKED_WORDS_MAX).reduce<Span[]>((spans, word, i) => {
      const adjacent = i === 0 ? word.start === 0 : spans.length === i && BETWEEN_WORDS.test(text.slice(from + spans[i - 1]!.end, from + word.start));
      return adjacent && !COMMON_WORDS.has(word.folded) && admits(word.written) ? [...spans, word] : spans;
    }, []);
    return taken.length > 0 ? [{ start: from + taken[0]!.start, end: from + taken.at(-1)!.end }] : [];
  });

const patternSpans = (pattern: RegExp, trimEnd: RegExp | null = null, keeps: (written: string) => boolean = () => true) =>
  (text: string): readonly Span[] =>
    [...text.matchAll(pattern)].flatMap((match) => {
      const written = trimEnd ? match[0].replace(trimEnd, '') : match[0];
      return written.length > 0 && keeps(written) ? [{ start: match.index, end: match.index + written.length }] : [];
    });

/**
 * Un domaine écrit sans `https://`. Nu, il se reconnaît quand son suffixe ne se confond avec aucun mot. Un suffixe
 * qui est aussi un mot du code (`window.top`) demande un nom à trait d'union (`paypal-secure.top`). Tout autre se
 * reconnaît au chemin qui le suit, sauf après une extension de fichier (`Node.js/Express`) ou devant un simple
 * nombre (`self.width/2`). Limite assumée : un `piege.top` nu passe.
 */
const FILE = 'js|jsx|ts|tsx|mjs|cjs|md|mdx|py|html?|s?css|json|ya?ml|xml|txt|csv|java|cpp|php|swift|kts?|go|sql|vue|png|jpe?g|gif|svg|webp|heic|pdf|docx?|xlsx?|pptx?';
const WRITTEN_DOMAIN = new RegExp(
  [
    String.raw`${DOMAIN_LABELS}(?!(?:${FILE})\/)\p{L}[\p{L}\p{N}-]{1,23}\/(?=[^\s<>"]*\p{L})[^\s<>"]+`,
    String.raw`${DOMAIN_LABELS}(?:ru|su|tk|ml|gq|cf|ws|biz|tech|vip|icu|online|site|website|bid|loan|nl|ng|gh|ke|za|tr|ae|sa|dz|tn|kr|hk|sg|vn|nz|mx|ar|xn--[a-z0-9-]{1,40})(?![\p{L}\p{N}-])`,
    String.raw`(?<![\p{L}\p{N}@])(?:[\p{L}\p{N}-]{1,63}\.){0,4}[\p{L}\p{N}]{1,40}-[\p{L}\p{N}-]{1,22}\.(?:top|store|click|live|space|club|win|work)(?![\p{L}\p{N}-])`,
  ].join('|'),
  'giu',
);
const MARKDOWN_LINK = /\[([^[\]]{0,300})\]\([^()\s]{1,2000}\)/g;
/** « fin.Me voilà » est une phrase sans espace ; « PIEGE.COM », « piege.com » et « Piege.Com/x » sont des adresses. */
const isAnAddress = (link: string): boolean => {
  const [host, path] = link.split('/', 2);
  const suffix = host!.split('.').at(-1)!;
  return Boolean(path) || suffix === suffix.toLowerCase() || suffix === suffix.toUpperCase();
};
const hiddenWhenAnAddress = (link: string): string => (isAnAddress(link) ? '…' : link);
const TOKEN_NAME = /^[PTEL]\d{1,4}$/;

/**
 * Les adresses que le MODÈLE écrit : on ne les a pas lues, on ne les montre pas. À retirer
 * AVANT `restore`, qui remet celles que la personne a tapées elle-même.
 */
export const withoutLinks = (text: string): string =>
  text
    .replace(MARKDOWN_LINK, (_link, label: string) => (TOKEN_NAME.test(label) ? `[${label}]` : label))
    .replace(SCHEME_LINK, '…')
    .replace(EMAIL, '…')
    .replace(BARE_LINK, hiddenWhenAnAddress)
    .replace(WRITTEN_DOMAIN, hiddenWhenAnAddress);

const isPhone = (written: string): boolean => {
  const digits = written.match(/\p{Nd}/gu)?.length ?? 0;
  return digits >= PHONE_DIGITS_MIN && !DATES.test(written.trim()) && !YEARS.test(written.trim());
};

export function identityMask(names: readonly string[]): IdentityMask {
  const index: NameIndex = { root: emptyNode(), unspaced: new Set() };
  names.forEach((name) => learnName(index, name));

  const tokenByWritten = new Map<string, string>();
  const writtenByToken = new Map<string, string>();
  const counts = new Map<TokenKind, number>();

  const tokenOf = (kind: TokenKind, written: string): string => {
    const key = `${kind}:${written}`;
    const known = tokenByWritten.get(key);
    if (known) return known;
    const rank = (counts.get(kind) ?? 0) + 1;
    const token = `[${kind}${rank}]`;
    counts.set(kind, rank);
    tokenByWritten.set(key, token);
    writtenByToken.set(token, written);
    return token;
  };

  const pass = (segments: readonly Segment[], kind: TokenKind, find: (text: string) => readonly Span[], learn = false): readonly Segment[] =>
    segments.flatMap((segment) => {
      if (segment.hidden) return [segment];
      const spans = find(segment.text);
      const pieces = spans.flatMap((span, i) => {
        const written = segment.text.slice(span.start, span.end);
        if (learn) learnName(index, written);
        return [
          { text: segment.text.slice(spans[i - 1]?.end ?? 0, span.start), hidden: false },
          { text: tokenOf(kind, written), hidden: true },
        ];
      });
      return [...pieces, { text: segment.text.slice(spans.at(-1)?.end ?? 0), hidden: false }];
    });

  return {
    hide: (text) => {
      const typedTokens = pass([{ text: text.replace(INVISIBLE, ''), hidden: false }], 'P', patternSpans(TOKEN));
      const emails = pass(typedTokens, 'E', patternSpans(EMAIL));
      const schemes = pass(emails, 'L', patternSpans(SCHEME_LINK, TRAILING_PUNCTUATION));
      const links = [BARE_LINK, WRITTEN_DOMAIN].reduce((segments, pattern) => pass(segments, 'L', patternSpans(pattern, TRAILING_PUNCTUATION, isAnAddress)), schemes);
      const phones = pass(links, 'T', patternSpans(PHONE, null, isPhone));
      const handles = pass(phones, 'P', patternSpans(HANDLE, /[.-]+$/));
      const asked = pass(pass(handles, 'P', askedSpans(ABOUT_SOMEONE, () => true), true), 'P', askedSpans(LOOK_FOR, startsLikeAName), true);
      const unspaced = pass(asked, 'P', unspacedNameSpans(index));
      return pass(unspaced, 'P', knownNameSpans(index)).map((segment) => segment.text).join('');
    },
    restore: (text) => text.replace(TOKEN, (token) => writtenByToken.get(token) ?? '…'),
  };
}
