// Les vecteurs du sticker scellé dans le contenu chiffré (#23431, chantier #23141) :
// `fixtures/e2ee-content/sticker.vectors.json`.
//
// Un fichier À PART de `content.vectors.json`, qui reste identique à l'octet : le banc
// Android réencode chaque cas de ce dernier et ne connaît pas encore la clé `sticker`
// (#23222, #23223). Les `canonicalJson` sont ÉCRITS À LA MAIN d'après les règles de
// `JSONEncoder` (`.sortedKeys` + `.withoutEscapingSlashes`), RÉCURSIVEMENT : les clés de
// `sticker` et de `slots` se trient aussi. Les noms choisis trient pareil sous le tri par
// point de code et sous celui de Swift (sans casse, numérique) : minuscules, sans chiffre.
// Ce script n'importe pas l'encodeur TS qu'il mesure ; il dérive le base64 et le clair
// rempli, et vérifie que chaque JSON écrit à la main décrit bien son objet.
//
// Usage : node packages/shared/scripts/generate-e2ee-sticker-vectors.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));

const ALICE = '64f0c0ffee0000000000aaaa';
const CONV = '64f0c0ffee00000000000c01';
const CID = 'cid_6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const T = 1790000000000;
const FROM_ALICE = { conversationId: CONV, senderUserId: ALICE, senderDeviceId: 3 };
const AUTHOR = `"authorDeviceId":3,"authorUserId":"${ALICE}"`;
const HEAD = `${AUTHOR},"conversationId":"${CONV}"`;
/** L'empreinte sha256 (hexadécimal minuscule) du manifeste de la version citée. */
const REVISION = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const USER_ID = '0123456789abcdef0123456789abcdef';

const TIERS = [256, 1024, 4096, 16384];
const STEP = 16384;
const ceiling = (n) => Math.min(65536, Math.floor(524288 / Math.max(n, 1))) - 2048;
const paddedLength = (length, n) => {
  const c = ceiling(n);
  if (length > c) return length;
  const bucket = TIERS.find((t) => t >= length) ?? Math.ceil(length / STEP) * STEP;
  return Math.min(bucket, c);
};

const b64 = (buffer) => Buffer.from(buffer).toString('base64');
const utf8 = (text) => Buffer.from(text, 'utf8');
const pad = (bytes, n) => Buffer.concat([bytes, Buffer.alloc(paddedLength(bytes.length, n) - bytes.length, 0x20)]);

const base = { v: 1, conversationId: CONV, sentAt: T, authorUserId: ALICE, authorDeviceId: 3 };
const withoutSticker = ({ sticker: _sticker, stickerRevision: _revision, ...rest }) => rest;

const PACK_ZONES = { kind: 'pack', pack: 'mee', rev: 3, key: 'instant-soleil', alt: '👋', lang: 'fr', slots: { ville: 'Dakar', temp: '31°' } };
const PACK_ZONES_JSON = '{"alt":"👋","key":"instant-soleil","kind":"pack","lang":"fr","pack":"mee","rev":3,"slots":{"temp":"31°","ville":"Dakar"}}';
const PACK_PLAIN = { kind: 'pack', pack: 'mee', rev: 3, key: 'mee-coucou', alt: '👋' };
const PACK_PLAIN_JSON = '{"alt":"👋","key":"mee-coucou","kind":"pack","pack":"mee","rev":3}';
const EMOJI = { kind: 'emoji', key: '1f600' };
const EMOJI_JSON = '{"key":"1f600","kind":"emoji"}';
const PROVIDER = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-dance-4Xa', title: 'Happy Dance', width: 480, height: 270 };
const PROVIDER_JSON = '{"height":270,"kind":"provider","media":"gif","provider":"klipy","slug":"happy-dance-4Xa","title":"Happy Dance","width":480}';

const cases = [
  {
    name: 'pack-with-zones',
    description:
      "Un sticker de pack à zones : la référence (variante vue, textes des zones) et l'empreinte du manifeste cité voyagent DANS le chiffré ; `text` est le repli d'un ancien lecteur. Les clés de `sticker` et de `slots` se trient aussi.",
    object: { ...base, clientMessageId: CID, language: 'fr', text: '👋 31° Dakar', sticker: PACK_ZONES, stickerRevision: REVISION },
    canonicalJson: `{${AUTHOR},"clientMessageId":"${CID}","conversationId":"${CONV}","language":"fr","sentAt":${T},"sticker":${PACK_ZONES_JSON},"stickerRevision":"${REVISION}","text":"👋 31° Dakar","v":1}`,
    envelope: FROM_ALICE,
    recipients: 2,
  },
  {
    name: 'pack-without-variant',
    description: 'Un Mee sans variante ni zone : ni `lang` ni `slots` ne s’écrivent.',
    object: { ...base, text: '👋', sticker: PACK_PLAIN, stickerRevision: REVISION },
    canonicalJson: `{${HEAD},"sentAt":${T},"sticker":${PACK_PLAIN_JSON},"stickerRevision":"${REVISION}","text":"👋","v":1}`,
    envelope: FROM_ALICE,
    recipients: 1,
  },
  {
    name: 'emoji',
    description: 'Un emoji dessiné par le système : sa clé de points de code, sans empreinte (aucun manifeste).',
    object: { ...base, text: '😀', sticker: EMOJI },
    canonicalJson: `{${HEAD},"sentAt":${T},"sticker":${EMOJI_JSON},"text":"😀","v":1}`,
    envelope: FROM_ALICE,
    recipients: 1,
  },
  {
    name: 'provider',
    description: 'Un GIF KLIPY par référence : slug, titre et dimensions, jamais une URL ; `text` porte le titre pour un ancien lecteur.',
    object: { ...base, text: 'Happy Dance', sticker: PROVIDER },
    canonicalJson: `{${HEAD},"sentAt":${T},"sticker":${PROVIDER_JSON},"text":"Happy Dance","v":1}`,
    envelope: FROM_ALICE,
    recipients: 3,
  },
];

const plaintextOf = (keys) => `{${HEAD},"sentAt":${T}${keys},"text":"x","v":1}`;
const expectedOf = (extra = {}) => ({ ...base, text: 'x', ...extra });

/** Lecture TOLÉRANTE : un sticker qu'on ne sait pas lire tombe, le message reste (verdict `admitted`, `text` affiché). */
const readings = [
  {
    name: 'user-kind-is-dropped',
    description: 'Un sticker de bibliothèque ne voyage pas scellé (#10789) : lu, il tombe, sans quoi il contournerait la règle d’accès de la passerelle.',
    json: plaintextOf(`,"sticker":{"alt":"x","id":"${USER_ID}","kind":"user"}`),
    expected: expectedOf(),
  },
  {
    name: 'unknown-kind-is-dropped',
    description: 'Un genre d’une version ultérieure : le sticker tombe, le message se lit par son texte — jamais illisible, jamais perdu.',
    json: plaintextOf(`,"sticker":{"key":"x","kind":"hologram"}`),
    expected: expectedOf(),
  },
  {
    name: 'sticker-not-an-object-is-dropped',
    description: 'Une chaîne n’est pas une référence.',
    json: plaintextOf(`,"sticker":"mee/mee-coucou"`),
    expected: expectedOf(),
  },
  {
    name: 'sticker-array-is-dropped',
    description: 'Un tableau n’est pas une référence.',
    json: plaintextOf(`,"sticker":[${PACK_PLAIN_JSON}],"stickerRevision":"${REVISION}"`),
    expected: expectedOf(),
  },
  {
    name: 'sticker-null-is-absent',
    description: 'Une clé à null se lit absente.',
    json: plaintextOf(`,"sticker":null,"stickerRevision":null`),
    expected: expectedOf(),
  },
  {
    name: 'pack-without-revision-is-dropped',
    description: 'Sans empreinte du manifeste, une référence de pack ne se vérifie contre rien : elle tombe (fail-closed), le texte reste.',
    json: plaintextOf(`,"sticker":${PACK_PLAIN_JSON}`),
    expected: expectedOf(),
  },
  {
    name: 'pack-with-malformed-revision-is-dropped',
    description: 'Une empreinte qui n’est pas 64 chiffres hexadécimaux MINUSCULES n’ancre rien.',
    json: plaintextOf(`,"sticker":${PACK_PLAIN_JSON},"stickerRevision":"${REVISION.toUpperCase()}"`),
    expected: expectedOf(),
  },
  {
    name: 'invalid-pack-is-dropped',
    description: 'Une référence de pack hors de ses bornes (version 0) tombe.',
    json: plaintextOf(`,"sticker":{"alt":"👋","key":"mee-coucou","kind":"pack","pack":"mee","rev":0},"stickerRevision":"${REVISION}"`),
    expected: expectedOf(),
  },
  {
    name: 'foreign-keys-are-copied-out',
    description: 'La lecture COPIE la référence champ par champ : une URL, une empreinte d’actif ou toute autre clé reste dehors.',
    json: plaintextOf(
      `,"sticker":{"alt":"👋","key":"mee-coucou","kind":"pack","pack":"mee","rev":3,"sha256":"${REVISION}","url":"https://evil.example/x.png"},"stickerRevision":"${REVISION}"`,
    ),
    expected: expectedOf({ sticker: PACK_PLAIN, stickerRevision: REVISION }),
  },
  {
    name: 'integral-double-revision-number-is-an-integer',
    description: 'Un entier écrit `1.0` reste un entier JSON (comme JSONDecoder pour un `Int`) : la référence se lit, et sa copie l’écrit `3`.',
    json: plaintextOf(`,"sticker":{"alt":"👋","key":"mee-coucou","kind":"pack","pack":"mee","rev":3.0},"stickerRevision":"${REVISION}"`),
    expected: expectedOf({ sticker: PACK_PLAIN, stickerRevision: REVISION }),
  },
  {
    name: 'sticker-without-fallback-text-is-read',
    description:
      'Un pair qui scelle un sticker SANS texte de repli enfreint l’envoi, pas la lecture : le message se lit et se range, sticker gardé — jamais en suspens puis perdu. L’encodeur, lui, le refuse.',
    json: `{${HEAD},"sentAt":${T},"sticker":${EMOJI_JSON},"v":1}`,
    expected: { ...base, sticker: EMOJI },
  },
  {
    name: 'revision-without-sticker-is-dropped',
    description: 'Une empreinte seule n’ancre rien.',
    json: plaintextOf(`,"stickerRevision":"${REVISION}"`),
    expected: expectedOf(),
  },
  {
    name: 'revision-on-emoji-is-dropped',
    description: 'Seul un pack a un manifeste : l’empreinte d’un emoji tombe, l’emoji reste.',
    json: plaintextOf(`,"sticker":${EMOJI_JSON},"stickerRevision":"${REVISION}"`),
    expected: expectedOf({ sticker: EMOJI }),
  },
];

/** Ce que l'encodeur REFUSE d'écrire : un contenu qu'un lecteur ferait tomber. */
const refusals = [
  { name: 'user-kind', object: { ...base, text: 'x', sticker: { kind: 'user', id: USER_ID, alt: 'x' } } },
  { name: 'unknown-kind', object: { ...base, text: 'x', sticker: { kind: 'hologram', key: 'x' } } },
  { name: 'pack-without-revision', object: { ...base, text: 'x', sticker: PACK_PLAIN } },
  { name: 'pack-with-malformed-revision', object: { ...base, text: 'x', sticker: PACK_PLAIN, stickerRevision: REVISION.toUpperCase() } },
  { name: 'invalid-pack', object: { ...base, text: 'x', sticker: { ...PACK_PLAIN, rev: 0 }, stickerRevision: REVISION } },
  { name: 'revision-without-sticker', object: { ...base, text: 'x', stickerRevision: REVISION } },
  { name: 'revision-on-emoji', object: { ...base, text: 'x', sticker: EMOJI, stickerRevision: REVISION } },
  { name: 'sticker-without-fallback-text', object: { ...base, sticker: EMOJI } },
  { name: 'sticker-with-blank-fallback-text', object: { ...base, text: '  ', sticker: EMOJI } },
  { name: 'foreign-key-in-sticker', object: { ...base, text: 'x', sticker: { ...PACK_PLAIN, url: 'https://evil.example/x.png' }, stickerRevision: REVISION } },
];

const sortedDeep = (value) => {
  if (Array.isArray(value)) return value.map(sortedDeep);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedDeep(value[key])]),
  );
};

for (const c of cases) assert.deepEqual(sortedDeep(JSON.parse(c.canonicalJson)), sortedDeep(c.object), c.name);
for (const r of readings) assert.doesNotThrow(() => JSON.parse(r.json), r.name);

const derive = (c) => {
  const bytes = utf8(c.canonicalJson);
  const padded = pad(bytes, c.recipients);
  return {
    name: c.name,
    description: c.description,
    object: c.object,
    canonicalJson: c.canonicalJson,
    canonicalBase64: b64(bytes),
    canonicalLength: bytes.length,
    envelope: c.envelope,
    padded: { recipients: c.recipients, length: padded.length, base64: b64(padded) },
    legacyExpected: withoutSticker(c.object),
  };
};

const deriveReading = (r) => ({
  name: r.name,
  description: r.description,
  plaintextBase64: b64(pad(utf8(r.json), 1)),
  plaintextJson: r.json,
  envelope: FROM_ALICE,
  payload: 'message',
  verdict: 'admitted',
  expected: r.expected,
});

const contentDir = join(root, 'fixtures', 'e2ee-content');
mkdirSync(contentDir, { recursive: true });

writeFileSync(
  join(contentDir, 'sticker.vectors.json'),
  `${JSON.stringify(
    {
      _doc: 'Le sticker scellé dans le contenu chiffré, E2EEContent v1 + `sticker` / `stickerRevision` (#23431). Voir README.md § « Le sticker scellé ».',
      contract: 'meeshy-e2ee-content-sticker',
      version: 1,
      revisionPattern: '^[0-9a-f]{64}$',
      sealableKinds: ['pack', 'emoji', 'provider'],
      cases: cases.map(derive),
      readings: readings.map(deriveReading),
      refusals,
    },
    null,
    2,
  )}\n`,
);

console.log(cases.map((c) => `${c.name}: ${utf8(c.canonicalJson).length} o -> ${paddedLength(utf8(c.canonicalJson).length, c.recipients)} (n=${c.recipients})`).join('\n'));
