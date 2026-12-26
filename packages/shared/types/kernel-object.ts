/**
 * DEUX ÉLÉMENTS DU KERNEL SONT-ILS LE MÊME OBJET ? (#26485) — la loi des trois
 * plateformes. Un objet, une copie :
 * - `message:<messageId>`, `post:<postId>` (story, réel et humeur compris),
 *   `community:<communityId>` : lus dans le corps scellé ;
 * - `media:<empreinte>` : le contenu à l'octet près, jamais le nom.
 *
 * LA MARQUE est le champ facultatif `object`, au premier niveau du manifeste
 * scellé. Elle dit « ajouté par une version qui reconnaît les doublons ». Elle
 * ne donne jamais l'identité d'un élément gardé, et ne sort jamais du manifeste.
 *
 * LES LIGNES SONT DÉJÀ OUVERTES. `withCode` n'est vrai que si la clé s'est
 * ouverte sous l'AAD `dek:` : l'origine que sert la passerelle ne le prouve pas,
 * et un dépôt converti (`dek-deposited:`) reste un ajout sans code.
 *
 * LA LOI DÉSIGNE, ELLE N'AUTORISE PAS. Avant un retrait, #26487 :
 * - rappelle la loi pour CHAQUE ligne, et relit en entier celle qui reste et
 *   celle qui part, parts comprises ;
 * - exige que celle qui reste s'ouvre et se lise avec l'app qui retire ;
 * - exige, TOUJOURS, les mêmes octets pour chaque pièce d'origine et pour un
 *   média : la loi n'en compare que le type et la taille. Une ligne dont les
 *   octets démentent sa marque sort de la liste, et la loi se rejoue ;
 * - si celle qui reste est SANS CODE, ne retire rien dès qu'elle contredit ou
 *   ajoute quoi que ce soit, champ inconnu compris, sauf `keptAt`, `addedAt`,
 *   `pad` et `object`. Elle peut seulement avoir moins. Le déposant n'est pas
 *   authentifié : un faux passerait sinon pour l'original.
 *
 * Tout texte se compare exactement. Swift doit comparer les octets UTF-8 : son
 * `==` de String tient « é » composé et « é » décomposé pour égaux.
 *
 * Miroirs : Swift et Kotlin rejouent `fixtures/kernel-object.vectors.json`.
 *
 * @see packages/shared/decisions/2026-12-25-un-objet-du-kernel-se-reconnait-a-sa-marque-scellee-26485.md
 */
import {
  KERNEL_KEPT_FOLDER,
  KERNEL_LIMITS,
  kernelPartCount,
  readKernelKept,
  type KernelFolder,
  type KernelKeptMessageBody,
  type KernelKeptReading,
} from './kernel-kept.js';

// ── Empreinte d'un média ───────────────────────────────────────────────

const DIGEST_BYTES = 32;

const sha256 = async (bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));

const base64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Le SHA-256 d'une part EN CLAIR. Toutes font 7 Mio juste, sauf la dernière ; un fichier vide a une part vide. */
export async function kernelPartDigest(part: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (part.length > KERNEL_LIMITS.plainPartBytes) throw new TypeError('kernel object: part too large');
  return sha256(part);
}

/** L'empreinte d'un contenu : le SHA-256 des empreintes de ses parts, bout à bout dans l'ordre, en base64url sans remplissage. */
export async function kernelContentDigest(partDigests: readonly Uint8Array[]): Promise<string> {
  if (partDigests.length === 0 || partDigests.some((digest) => digest.length !== DIGEST_BYTES)) {
    throw new TypeError('kernel object: malformed part digests');
  }
  const joined = new Uint8Array(partDigests.length * DIGEST_BYTES);
  partDigests.forEach((digest, index) => joined.set(digest, index * DIGEST_BYTES));
  return base64Url(await sha256(joined));
}

// ── Identité et marque ─────────────────────────────────────────────────

/**
 * - `absent` : la clé `object` manque ou est nulle. Ancien ou récent, tout lecteur le voit pareil ;
 * - `held` : elle est égale à l'identité retenue. Seule une telle ligne peut céder ;
 * - `doubtful` : présente, mais mal typée, mal formée, de genre inconnu ou contredite.
 */
export type KernelObjectMark = 'absent' | 'held' | 'doubtful';

export type KernelObjectReading = {
  readonly object: string;
  readonly mark: KernelObjectMark;
  /**
   * Ce lecteur a tout compris. Sinon la ligne porte un champ plus récent, que la retirer perdrait : elle ne cède jamais.
   * Le corps se compare tel qu'écrit à ce que rend le lecteur, sans rien normaliser : un sticker aux `slots: {}` reste aussi.
   */
  readonly whole: boolean;
  /** Le message gardé ; `null` pour un lien ou un média, qui n'ont qu'une version. */
  readonly version: KernelKeptMessageBody | null;
};

export type KernelObjectInput = {
  readonly folder: KernelFolder;
  /**
   * Le manifeste déchiffré, décodé STRICTEMENT : `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })`. Un octet UTF-8 invalide ou une
   * marque d'ordre des octets (BOM) en tête : aucun objet. Android refuse le BOM, et sans `ignoreBOM` le décodeur le retire en silence.
   * Remplacé par « \ufffd », il donnerait un objet à une ligne que l'iPhone n'ouvre pas.
   */
  readonly json: string;
  readonly partCount: number;
  /** L'empreinte RECALCULÉE d'un média (`kernelContentDigest`), quand l'appelant l'a. Elle l'emporte sur la marque. */
  readonly contentDigest?: string;
};

type JsonObject = Readonly<Record<string, unknown>>;

const MEDIA_DIGEST = /^[A-Za-z0-9_-]{43}$/;
const MEDIA_PREFIX = 'media:';
const SHARED_FIELDS = ['name', 'mimeType', 'plainSize', 'addedAt', 'object'];
const KEPT_MANIFEST_FIELDS = new Set([...SHARED_FIELDS, 'kept', 'pad']);
const KEPT_FIELDS = new Set(['v', 'kind', 'body']);
const MEDIA_MANIFEST_FIELDS = new Set([...SHARED_FIELDS, 'width', 'height', 'durationMs', 'thumbnail', 'source']);

const isJsonObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string';

const JSON_TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?|[{}[\]]|-?\d[\d.eE+-]*/g;
/** Un manifeste en a moins de dix. Au-delà de 512, l'iPhone le refuse : la borne passe loin en dessous. */
const MAX_LEVELS = 64;
const WRITTEN_NOT_ZERO = /^-?[0.]*[1-9]/;
const MEDIA_WHOLE_NUMBERS = new Set(['plainSize', 'width', 'height', 'durationMs']);

/** Un nombre trop grand, ou si petit que JavaScript et Kotlin lisent zéro là où Swift le refuse. */
const overflows = (token: string): boolean => !Number.isFinite(Number(token)) || (Number(token) === 0 && WRITTEN_NOT_ZERO.test(token));

/**
 * Ce que deux lecteurs JSON ne lisent pas pareil, et que `JSON.parse` ne laisse plus voir : une clé écrite deux fois dans un même objet
 * (échappements compris), plus de `MAX_LEVELS` niveaux, un nombre hors de portée, un entier de média qui ne s'écrit pas en chiffres seuls (Android refuse « 10.0 »).
 * Suppose un JSON bien formé.
 */
const readsDifferently = (json: string, folder: KernelFolder): boolean => {
  const open: Set<string>[] = [];
  let lastKey = '';
  for (const [token, colon] of json.matchAll(JSON_TOKEN)) {
    if (token === '{' || token === '[') {
      open.push(new Set());
      if (open.length > MAX_LEVELS) return true;
    } else if (token === '}' || token === ']') open.pop();
    else if (colon !== undefined) {
      const key: unknown = JSON.parse(token.slice(0, -colon.length));
      const keys = open.at(-1);
      if (typeof key !== 'string' || keys?.has(key)) return true;
      keys?.add(key);
      lastKey = key;
    } else if (!token.startsWith('"')) {
      if (overflows(token)) return true;
      if (folder !== KERNEL_KEPT_FOLDER && open.length === 1 && MEDIA_WHOLE_NUMBERS.has(lastKey) && /[.eE]/.test(token)) return true;
    }
  }
  return false;
};

/** Une moitié d'emoji isolée (demi-paire UTF-16), reste d'un texte coupé. */
const LONE_SURROGATE = /\p{Surrogate}/u;

const readField = (key: string, field: unknown): unknown => {
  if (LONE_SURROGATE.test(key) || (typeof field === 'string' && LONE_SURROGATE.test(field))) throw new TypeError('kernel object: lone surrogate');
  return field === null ? undefined : field;
};

/**
 * Le manifeste brut, sans ses nuls : un nul vaut absent, comme dans `readKernelKept`.
 * Une clé répétée ne se juge pas : un lecteur garde la première, un autre la dernière. Un nombre hors de portée non plus.
 * Une demi-paire non plus : elle n'a pas d'octets UTF-8, et Swift refuse le manifeste qui la porte.
 */
const parseManifest = ({ json, folder }: KernelObjectInput): JsonObject | null => {
  try {
    const value: unknown = JSON.parse(json, readField);
    return isJsonObject(value) && !readsDifferently(json, folder) ? value : null;
  } catch {
    return null;
  }
};

const knowsAll = (value: unknown, fields: ReadonlySet<string>): boolean => isJsonObject(value) && Object.keys(value).every((key) => fields.has(key));

/** Le champ écrit, jamais celui que JavaScript donne à tout objet (`__proto__`). */
const ownField = (value: JsonObject, key: string): unknown => (Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined);

/** Égalité de valeurs JSON : ni l'ordre des clés ni une clé indéfinie ne comptent. */
const sameJson = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  if (!isJsonObject(a) || !isJsonObject(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => sameJson(ownField(a, key), ownField(b, key)));
};

const markOf = (raw: unknown, object: string): KernelObjectMark => {
  if (raw === undefined) return 'absent';
  return raw === object ? 'held' : 'doubtful';
};

const keptObject = (reading: Extract<KernelKeptReading, { state: 'ok' }>): string | null => {
  switch (reading.kind) {
    case 'message': return reading.body.ref.messageId === '' ? null : `message:${reading.body.ref.messageId}`;
    case 'post': return `post:${reading.body.ref.postId}`;
    case 'community': return `community:${reading.body.ref.communityId}`;
  }
};

const readKeptObject = (manifest: JsonObject, { json, partCount }: KernelObjectInput): KernelObjectReading | null => {
  // Le retrait ne compare pas `pad` : mal typé, il cacherait ce qui rend le manifeste illisible sur un iPhone.
  if (manifest.pad !== undefined && !isText(manifest.pad)) return null;
  const reading = readKernelKept(json, partCount);
  if (reading.state !== 'ok') return null;
  const object = keptObject(reading);
  if (object === null) return null;
  const { kept } = manifest;
  // Le lecteur jette ce qu'il ne connaît pas : un corps qui en ressort différent en portait.
  const whole = knowsAll(manifest, KEPT_MANIFEST_FIELDS) && knowsAll(kept, KEPT_FIELDS) && isJsonObject(kept) && sameJson(kept.body, reading.body);
  return { object, mark: markOf(manifest.object, object), whole, version: reading.kind === 'message' ? reading.body : null };
};

const mediaDigest = (mark: unknown, contentDigest: string | undefined): string | null => {
  const digest = contentDigest ?? (typeof mark === 'string' && mark.startsWith(MEDIA_PREFIX) ? mark.slice(MEDIA_PREFIX.length) : '');
  return MEDIA_DIGEST.test(digest) ? digest : null;
};

const LARGEST_MEASURE = 2 ** 31 - 1;
const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;

const isWithin = (value: unknown, largest: number): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= largest;
const isMeasure = (value: unknown): boolean => value === undefined || isWithin(value, LARGEST_MEASURE);

/** Ce que les apps exigent pour ouvrir un média. Une bonne copie ne cède pas à une ligne que personne ne sait lire. Un fichier vide est lisible. */
const isReadableMedia = ({ name, mimeType, plainSize, addedAt, width, height, durationMs, thumbnail, source }: JsonObject, partCount: number): boolean =>
  isText(name) && isText(mimeType) && Number.isFinite(addedAt)
  && isWithin(plainSize, KERNEL_LIMITS.maxPlainSize) && partCount === kernelPartCount(plainSize)
  && [width, height, durationMs].every(isMeasure)
  && (thumbnail === undefined || (isText(thumbnail) && thumbnail.length % 4 === 0 && BASE64_BODY.test(thumbnail)))
  && (source === undefined || isText(source));

/** L'objet d'une ligne ouverte ; `null` si rien ne le dit : contenu illisible ou plus récent, bourrage mal typé, clé répétée, imbrication de plus de 64 niveaux, nombre hors de portée, demi-paire Unicode, identifiant vide, média sans marque ni empreinte. Ne lève jamais. */
export function kernelObjectOf(input: KernelObjectInput): KernelObjectReading | null {
  const manifest = parseManifest(input);
  if (manifest === null) return null;
  if (input.folder === KERNEL_KEPT_FOLDER) return readKeptObject(manifest, input);
  if (!isReadableMedia(manifest, input.partCount)) return null;

  const digest = mediaDigest(manifest.object, input.contentDigest);
  if (digest === null) return null;
  const object = `${MEDIA_PREFIX}${digest}`;
  return { object, mark: markOf(manifest.object, object), whole: knowsAll(manifest, MEDIA_MANIFEST_FIELDS), version: null };
}

// ── Version d'un message ───────────────────────────────────────────────

/**
 * Ce que l'auteur a envoyé. Un texte absent vaut un texte vide. Laissés de côté,
 * car ils changent sans que le message change : traductions, pistes traduites,
 * transcriptions, votes et fermeture du sondage, langues, date de garde, nom
 * affiché, pseudo et portrait d'un compte, titre, genre et chiffrement de la
 * conversation, nom, dimensions, durée et vignette d'une pièce.
 */
const originalOf = (body: KernelKeptMessageBody): JsonObject => ({
  sentAt: body.sentAt,
  editedAt: body.editedAt,
  messageType: body.messageType,
  conversationId: body.ref.conversationId,
  text: body.text?.content ?? '',
  // Sans compte, seul le nom distingue deux personnes.
  author: { userId: body.author.userId, isGuest: body.author.isGuest ?? false, name: body.author.userId === undefined ? body.author.displayName : undefined },
  pieces: body.pieces
    .filter(({ role }) => role === 'original')
    .map(({ mimeType, size, title, alt, caption }) => ({ mimeType, size, title: title ?? '', alt: alt?.text ?? '', caption: caption?.text ?? '' })),
  sticker: body.sticker && { ref: body.sticker.ref, emoji: body.sticker.emoji ?? '', alt: body.sticker.alt ?? '' },
  place: body.place && { ...body.place, name: body.place.name ?? '', address: body.place.address ?? '', category: body.place.category ?? '' },
  poll: body.poll && { question: body.poll.question, options: body.poll.options.map(({ text }) => text) },
  quote: body.quote && {
    ...body.quote, author: body.quote.author ?? '', text: body.quote.text ?? '', emoji: body.quote.emoji ?? '', withheld: body.quote.withheld ?? false,
  },
  forward: body.forward && { author: body.forward.author ?? '' },
});

const knowsEveryPiece = ({ pieces }: KernelKeptMessageBody): boolean => pieces.every(({ role }) => role === 'original' || role === 'translatedAudio');

/** Deux gardes du même objet portent-elles le même original ? Une pièce de rôle inconnu ne se juge pas : non. */
export function sameVersion(a: KernelKeptMessageBody | null, b: KernelKeptMessageBody | null): boolean {
  if (a === null || b === null) return a === b;
  return knowsEveryPiece(a) && knowsEveryPiece(b) && sameJson(originalOf(a), originalOf(b));
}

// ── Quelle ligne cède ──────────────────────────────────────────────────

export type KernelObjectLine = {
  /** L'`_id` servi par la passerelle. */
  readonly id: string;
  readonly clientItemId: string;
  readonly folder: KernelFolder;
  /** Vrai seulement si la clé s'est ouverte sous l'AAD `dek:`. Inconnu : la ligne peut rester, au rang d'un ajout sans code, mais ne cède jamais. */
  readonly withCode?: boolean | undefined;
  readonly reading: KernelObjectReading | null;
};

const ITEM_ID = /^[a-f0-9]{24}$/;

/** Avec code, puis sans marque, puis le plus petit `_id`. Rien n'y dépend de ce que ce lecteur comprend d'une marque. */
const rankOf = ({ id, withCode, reading }: KernelObjectLine): string =>
  `${withCode === true ? 0 : 1}${reading?.mark === 'absent' ? 0 : 1}${id.toLowerCase()}`;

const canSurvive = (candidate: KernelObjectLine, line: KernelObjectLine, reading: KernelObjectReading): boolean => {
  const other = candidate.reading;
  if (other === null || other.object !== reading.object || candidate.folder !== line.folder) return false;
  const id = candidate.id.toLowerCase();
  if (!ITEM_ID.test(id) || id === line.id.toLowerCase() || candidate.clientItemId === line.clientItemId) return false;
  // Une marque douteuse ne fait céder personne, sauf un ajout sans code devant un ajout avec code.
  if (other.mark === 'doubtful' && (candidate.withCode !== true || line.withCode === true)) return false;
  return rankOf(candidate) < rankOf(line) && sameVersion(other.version, reading.version);
};

/**
 * La ligne devant laquelle `line` cède : la PREMIÈRE du même objet, du même dossier et de la même version. `null` : elle reste.
 * Ce qu'un appareil ignore ne fait que retirer des cessions : deux appareils qui en savent plus ou moins ne retirent jamais tout.
 * Parcourt toute la liste : pour juger un Kernel entier, l'appelant groupe d'abord les lignes par `reading.object`, sinon le coût est quadratique.
 */
export function supersededBy(line: KernelObjectLine, lines: readonly KernelObjectLine[]): KernelObjectLine | null {
  const { reading } = line;
  if (line.withCode === undefined || reading === null || reading.mark !== 'held' || !reading.whole || !ITEM_ID.test(line.id.toLowerCase())) return null;
  return lines
    .filter((candidate) => canSurvive(candidate, line, reading))
    .reduce<KernelObjectLine | null>((first, candidate) => (first === null || rankOf(candidate) < rankOf(first) ? candidate : first), null);
}
