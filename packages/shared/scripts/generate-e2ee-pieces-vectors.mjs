// Les vecteurs des pièces jointes (#10789) et du lieu fixe (#12526) scellés dans le contenu chiffré :
// `fixtures/e2ee-content/attachments.vectors.json` et `location.vectors.json`.
//
// Des fichiers À PART de `content.vectors.json`, qui reste identique à l'octet : le banc Android réencode
// chacun de ses cas et ne connaît pas encore ces clés. Les `canonicalJson` sont ÉCRITS À LA MAIN d'après les
// règles de `JSONEncoder` (`.sortedKeys` + `.withoutEscapingSlashes`), RÉCURSIVEMENT. Ce script n'importe pas
// l'encodeur TS qu'il mesure ; il dérive le base64 et le clair rempli, et vérifie que chaque JSON écrit à la
// main décrit bien son objet. Les clés et condensats sont des octets de TEST, jamais ceux d'un message.
//
// Usage : node packages/shared/scripts/generate-e2ee-pieces-vectors.mjs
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

const BLOB = '64f0c0ffee00000000000a01';
const THUMB = '64f0c0ffee00000000000a02';
const KEY = b64(Buffer.from(Array.from({ length: 64 }, (_, i) => i)));
const DIGEST = b64(Buffer.alloc(32, 0xff));
const THUMB_KEY = b64(Buffer.alloc(64, 0x2a));
const THUMB_DIGEST = b64(Buffer.alloc(32, 0xfb));

const base = { v: 1, conversationId: CONV, sentAt: T, authorUserId: ALICE, authorDeviceId: 3 };
const TAIL = `"sentAt":${T}`;
const NOTICE = 'Pièce jointe chiffrée : mettez Meeshy à jour pour l’ouvrir.';

const FILE = { id: BLOB, scheme: 'client-v1', key: KEY, digest: DIGEST, size: 0, contentType: 'application/pdf', kind: 'file' };
const FILE_JSON = `{"contentType":"application/pdf","digest":"${DIGEST}","id":"${BLOB}","key":"${KEY}","kind":"file","scheme":"client-v1","size":0}`;
const VIDEO = {
  id: BLOB, scheme: 'client-v1', key: KEY, digest: DIGEST, size: 5242880, contentType: 'video/mp4', fileName: 'été/mer.mp4', kind: 'video',
  width: 1080, height: 1920, durationMs: 12500, thumbHash: 'k0oGLQaSVsN0BVhn2oq2Z5SQUQcZ',
  thumbnail: { id: THUMB, key: THUMB_KEY, digest: THUMB_DIGEST, size: 20480, contentType: 'image/jpeg' },
};
const VIDEO_JSON = `{"contentType":"video/mp4","digest":"${DIGEST}","durationMs":12500,"fileName":"été/mer.mp4","height":1920,"id":"${BLOB}","key":"${KEY}","kind":"video","scheme":"client-v1","size":5242880,"thumbHash":"k0oGLQaSVsN0BVhn2oq2Z5SQUQcZ","thumbnail":{"contentType":"image/jpeg","digest":"${THUMB_DIGEST}","id":"${THUMB}","key":"${THUMB_KEY}","size":20480},"width":1080}`;
const VOICE = {
  id: BLOB, scheme: 'client-v1', key: KEY, digest: DIGEST, size: 48000, contentType: 'audio/mp4', kind: 'audio', durationMs: 3000,
  transcript: { text: 'On se voit à 18 h ?', language: 'fr' },
};
const VOICE_JSON = `{"contentType":"audio/mp4","digest":"${DIGEST}","durationMs":3000,"id":"${BLOB}","key":"${KEY}","kind":"audio","scheme":"client-v1","size":48000,"transcript":{"language":"fr","text":"On se voit à 18 h ?"}}`;
const OPEN = { isViewOnce: false, isBlurred: false, effectFlags: 0 };
const OPEN_JSON = '{"effectFlags":0,"isBlurred":false,"isViewOnce":false}';
const TWICE = { isViewOnce: true, maxViewOnceCount: 2, isBlurred: true, effectFlags: 6 };
const TWICE_JSON = '{"effectFlags":6,"isBlurred":true,"isViewOnce":true,"maxViewOnceCount":2}';
const withProtection = (json, protection) => json.replace(/"kind":"(\w+)",/, `"kind":"$1","protection":${protection},`);
const FUTURE_SCHEME = { ...FILE, scheme: 'client-v9' };

const PLACE = { latitude: 48.85837, longitude: 2.294481, name: 'Tour Eiffel', address: '5 Av. Anatole France, Paris', category: 'MKPOICategoryLandmark' };
const PLACE_JSON = '{"address":"5 Av. Anatole France, Paris","category":"MKPOICategoryLandmark","latitude":48.85837,"longitude":2.294481,"name":"Tour Eiffel"}';
const PLACE_TEXT = '📍 Tour Eiffel, 5 Av. Anatole France, Paris (48.85837, 2.29448)';
const PIN = { latitude: -12, longitude: 0.5 };
const PIN_JSON = '{"latitude":-12,"longitude":0.5}';
const PIN_TEXT = '📍 -12.00000, 0.50000';

const roundTrip = (name, description, fields, canonicalJson, recipients) => ({
  name, description, object: { ...base, ...fields }, canonicalJson, envelope: FROM_ALICE, recipients,
});

const attachmentCases = [
  roundTrip(
    'file-without-caption',
    'Une pièce seule : `text` dit à un lecteur antérieur ce qu’il ne montre pas, et aucune légende ne s’écrit.',
    { text: NOTICE, attachments: [FILE] },
    `{"attachments":[${FILE_JSON}],${AUTHOR},"conversationId":"${CONV}",${TAIL},"text":"${NOTICE}","v":1}`,
    1,
  ),
  roundTrip(
    'video-with-poster-and-caption',
    'Une vidéo, son affiche chiffrée à part sous sa propre clé, et la légende de l’auteur dans `caption`.',
    { clientMessageId: CID, language: 'fr', text: `La mer\n${NOTICE}`, caption: 'La mer', attachments: [VIDEO] },
    `{"attachments":[${VIDEO_JSON}],${AUTHOR},"caption":"La mer","clientMessageId":"${CID}","conversationId":"${CONV}","language":"fr",${TAIL},"text":"La mer\\n${NOTICE}","v":1}`,
    2,
  ),
  roundTrip(
    'voice-with-transcript',
    'Un vocal : sa transcription, faite sur l’appareil, voyage dans son pointeur.',
    { text: NOTICE, attachments: [VOICE] },
    `{"attachments":[${VOICE_JSON}],${AUTHOR},"conversationId":"${CONV}",${TAIL},"text":"${NOTICE}","v":1}`,
    3,
  ),
  roundTrip(
    'two-pieces-in-order',
    'L’ordre des pièces est celui de l’auteur ; un format inconnu reste dans la liste, illisible, jamais deviné.',
    { text: NOTICE, attachments: [VOICE, FUTURE_SCHEME] },
    `{"attachments":[${VOICE_JSON},${FILE_JSON.replace('client-v1', 'client-v9')}],${AUTHOR},"conversationId":"${CONV}",${TAIL},"text":"${NOTICE}","v":1}`,
    1,
  ),
  roundTrip(
    'protection-said-open',
    'L’auteur DIT que rien ne protège la pièce (#26446) : une protection connue, au contraire d’une protection absente.',
    { text: NOTICE, attachments: [{ ...FILE, protection: OPEN }] },
    `{"attachments":[${withProtection(FILE_JSON, OPEN_JSON)}],${AUTHOR},"conversationId":"${CONV}",${TAIL},"text":"${NOTICE}","v":1}`,
    1,
  ),
  roundTrip(
    'protection-view-once-twice-and-blurred',
    'Vue unique ouvrable deux fois, et flou : la protection voyage scellée avec la pièce (#26446).',
    { text: NOTICE, attachments: [{ ...VIDEO, protection: TWICE }] },
    `{"attachments":[${withProtection(VIDEO_JSON, TWICE_JSON)}],${AUTHOR},"conversationId":"${CONV}",${TAIL},"text":"${NOTICE}","v":1}`,
    2,
  ),
];

const reading = (name, description, json, expected) => ({ name, description, json, expected: { ...base, ...expected } });
const withPieces = (attachments, rest = '') => `{"attachments":${attachments},${AUTHOR},"conversationId":"${CONV}"${rest},${TAIL},"text":"${NOTICE}","v":1}`;

const attachmentReadings = [
  reading('unknown-kind-is-a-file', 'Une nature d’une version ultérieure se lit `file`.', withPieces(`[${FILE_JSON.replace('"kind":"file"', '"kind":"hologram"')}]`), { text: NOTICE, attachments: [FILE] }),
  reading('null-is-absent', 'Une clé facultative à null se lit absente.', withPieces(`[${FILE_JSON.replace('"kind":"file"', '"fileName":null,"kind":"file","thumbnail":null')}]`), { text: NOTICE, attachments: [FILE] }),
  reading('foreign-key-is-not-copied', 'Une clé étrangère d’un pointeur (une URL) n’est jamais recopiée.', withPieces(`[${FILE_JSON.replace('}', ',"url":"https://evil.example/x"}')}]`), { text: NOTICE, attachments: [FILE] }),
  reading('malformed-pointer-drops-them-all', 'Un pointeur sans clé : aucune pièce, jamais une liste amputée en silence ; le repli s’affiche, et la légende tombe avec elles.', withPieces(`[${FILE_JSON},{"id":"${THUMB}"}]`, ',"caption":"La mer"'), { text: NOTICE }),
  ...[
    ['protection-null-is-unknown', 'Une protection à null est inconnue ; la pièce se lit.', 'null'],
    ['protection-not-an-object', 'Une protection qui n’est pas un objet est inconnue ; la pièce se lit.', '"none"'],
    ['protection-missing-field-is-unknown', 'Une protection amputée est inconnue, jamais complétée par « rien ».', '{"isBlurred":false,"isViewOnce":false}'],
    ['protection-no-coercion', 'Aucune coercition : un drapeau en nombre rend la protection inconnue.', '{"effectFlags":0,"isBlurred":0,"isViewOnce":false}'],
    ['protection-flags-out-of-range', 'Des effets hors de 32 bits non signés rendent la protection inconnue.', '{"effectFlags":4294967296,"isBlurred":false,"isViewOnce":false}'],
    ['protection-zero-openings', 'Un plafond d’ouvertures nul rend la protection inconnue.', '{"effectFlags":4,"isBlurred":false,"isViewOnce":true,"maxViewOnceCount":0}'],
  ].map(([name, description, protection]) => reading(name, description, withPieces(`[${withProtection(FILE_JSON, protection)}]`), { text: NOTICE, attachments: [FILE] })),
  reading('protection-foreign-key-is-not-copied', 'Une clé étrangère ou à null dans la protection s’ignore ; la protection reste connue.', withPieces(`[${withProtection(FILE_JSON, OPEN_JSON.replace('}', ',"maxViewOnceCount":null,"note":"x"}'))}]`), { text: NOTICE, attachments: [{ ...FILE, protection: OPEN }] }),
  reading('empty-list-is-absent', 'Une liste vide est une absence.', withPieces('[]'), { text: NOTICE }),
  reading('not-a-list', 'Pas une liste : le message reste lisible.', withPieces('"x"'), { text: NOTICE }),
];

const attachmentRefusals = [
  { name: 'without-fallback-text', object: { ...base, attachments: [FILE] } },
  { name: 'with-blank-fallback-text', object: { ...base, text: ' ', attachments: [FILE] } },
  { name: 'empty-list', object: { ...base, text: 'x', attachments: [] } },
  { name: 'foreign-key-in-pointer', object: { ...base, text: 'x', attachments: [{ ...FILE, url: 'https://evil.example/x' }] } },
  { name: 'foreign-key-in-protection', object: { ...base, text: 'x', attachments: [{ ...FILE, protection: { ...OPEN, note: 'x' } }] } },
  { name: 'protection-flags-negative', object: { ...base, text: 'x', attachments: [{ ...FILE, protection: { ...OPEN, effectFlags: -1 } }] } },
  { name: 'protection-zero-openings', object: { ...base, text: 'x', attachments: [{ ...FILE, protection: { ...TWICE, maxViewOnceCount: 0 } }] } },
  { name: 'caption-alone', object: { ...base, text: 'x', caption: 'x' } },
];

const locationCases = [
  roundTrip(
    'named-place',
    'Un lieu nommé : le repli dit son nom, son adresse et ses coordonnées, jamais une adresse web.',
    { text: PLACE_TEXT, location: PLACE },
    `{${AUTHOR},"conversationId":"${CONV}","location":${PLACE_JSON},${TAIL},"text":"${PLACE_TEXT}","v":1}`,
    2,
  ),
  roundTrip(
    'bare-pin-with-caption',
    'Un point posé à la main, avec un message : un nombre entier s’écrit sans décimale.',
    { text: `Ici\n${PIN_TEXT}`, caption: 'Ici', location: PIN },
    `{${AUTHOR},"caption":"Ici","conversationId":"${CONV}","location":${PIN_JSON},${TAIL},"text":"Ici\\n${PIN_TEXT}","v":1}`,
    1,
  ),
];

const withPlace = (location, rest = '') => `{${AUTHOR}${rest},"conversationId":"${CONV}","location":${location},${TAIL},"text":"📍 x","v":1}`;

const locationReadings = [
  reading('latitude-out-of-range', 'Une latitude hors bornes : le lieu tombe, sa légende avec lui, le repli s’affiche.', withPlace('{"latitude":91,"longitude":0}', ',"caption":"Ici"'), { text: '📍 x' }),
  reading('missing-longitude', 'Un lieu sans longitude n’est pas un lieu.', withPlace('{"latitude":1}'), { text: '📍 x' }),
  reading('coordinates-as-strings', 'Aucune coercition.', withPlace('{"latitude":"1","longitude":"2"}'), { text: '📍 x' }),
  reading('name-too-long', 'Un nom de plus de 200 unités UTF-16 est hors contrat.', withPlace(`{"latitude":1,"longitude":2,"name":"${'x'.repeat(201)}"}`), { text: '📍 x' }),
  reading('foreign-key-is-not-copied', 'Une URL ou une fenêtre en direct glissée dans le lieu n’est jamais recopiée.', withPlace('{"latitude":1,"live":{"durationMinutes":60},"longitude":2,"name":null,"url":"https://evil.example"}'), { text: '📍 x', location: { latitude: 1, longitude: 2 } }),
];

const locationRefusals = [
  { name: 'without-fallback-text', object: { ...base, location: PIN } },
  { name: 'longitude-out-of-range', object: { ...base, text: 'x', location: { latitude: 0, longitude: 180.5 } } },
  { name: 'foreign-key-in-place', object: { ...base, text: 'x', location: { ...PIN, live: { durationMinutes: 60 } } } },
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

const legacy = ({ attachments: _attachments, location: _location, caption: _caption, ...rest }) => rest;

const derive = (c) => {
  assert.deepEqual(sortedDeep(JSON.parse(c.canonicalJson)), sortedDeep(c.object), c.name);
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
    legacyExpected: legacy(c.object),
  };
};

const deriveReading = (r) => {
  assert.doesNotThrow(() => JSON.parse(r.json), r.name);
  return {
    name: r.name,
    description: r.description,
    plaintextBase64: b64(pad(utf8(r.json), 1)),
    plaintextJson: r.json,
    envelope: FROM_ALICE,
    payload: 'message',
    verdict: 'admitted',
    expected: r.expected,
  };
};

const contentDir = join(root, 'fixtures', 'e2ee-content');
mkdirSync(contentDir, { recursive: true });

const write = (file, doc, contract, cases, readings, refusals) =>
  writeFileSync(
    join(contentDir, file),
    `${JSON.stringify({ _doc: doc, contract, version: 1, cases: cases.map(derive), readings: readings.map(deriveReading), refusals }, null, 2)}\n`,
  );

write('attachments.vectors.json', 'Les pièces jointes scellées dans le contenu chiffré, E2EEContent v1 + `attachments` / `caption` (#10789). Voir README.md.', 'meeshy-e2ee-content-attachments', attachmentCases, attachmentReadings, attachmentRefusals);
write('location.vectors.json', 'Le lieu fixe scellé dans le contenu chiffré, E2EEContent v1 + `location` / `caption` (#12526). Voir README.md.', 'meeshy-e2ee-content-location', locationCases, locationReadings, locationRefusals);

// L'UNION de la protection scellée et de la ligne servie (#26446). `known` : l'auteur l'a dite dans le chiffré ;
// sinon la pièce s'affiche, mais ne se garde ni ne sort. Écrit à la main, jamais dérivé d'une implémentation.
const effective = (isViewOnce, isBlurred, effectFlags, maxViewOnceCount, known) => ({ known, isViewOnce, isBlurred, effectFlags, ...(maxViewOnceCount === null ? {} : { maxViewOnceCount }) });
const VIEW_ONCE = { isViewOnce: true, isBlurred: false, effectFlags: 4 };
const unions = [
  { name: 'both-open', sealed: OPEN, served: OPEN, expected: effective(false, false, 0, null, true) },
  { name: 'nothing-served', sealed: OPEN, served: {}, expected: effective(false, false, 0, null, true) },
  { name: 'server-hides-view-once', sealed: VIEW_ONCE, served: OPEN, expected: effective(true, false, 4, 1, true) },
  { name: 'server-hides-blur', sealed: { ...OPEN, isBlurred: true }, served: {}, expected: effective(false, true, 2, null, true) },
  { name: 'server-hides-after-read-flame', sealed: { ...OPEN, effectFlags: 9 }, served: OPEN, expected: effective(false, false, 9, null, true) },
  { name: 'server-adds-blur', sealed: OPEN, served: { isBlurred: true }, expected: effective(false, true, 2, null, true) },
  { name: 'server-adds-view-once', sealed: OPEN, served: { isViewOnce: true, maxViewOnceCount: 3 }, expected: effective(true, false, 4, 3, true) },
  { name: 'server-raises-the-openings', sealed: VIEW_ONCE, served: { isViewOnce: true, maxViewOnceCount: 50 }, expected: effective(true, false, 4, 1, true) },
  { name: 'server-lowers-the-openings', sealed: TWICE, served: { isViewOnce: true, maxViewOnceCount: 1 }, expected: effective(true, true, 6, 1, true) },
  { name: 'served-openings-below-one', sealed: OPEN, served: { isViewOnce: true, maxViewOnceCount: 0 }, expected: effective(true, false, 4, 1, true) },
  { name: 'served-openings-negative', sealed: TWICE, served: { isViewOnce: true, maxViewOnceCount: -5 }, expected: effective(true, true, 6, 1, true) },
  { name: 'served-openings-at-the-ceiling', sealed: OPEN, served: { isViewOnce: true, maxViewOnceCount: 2147483647 }, expected: effective(true, false, 4, 2147483647, true) },
  { name: 'bit-without-boolean', sealed: { ...OPEN, effectFlags: 6 }, served: OPEN, expected: effective(true, true, 6, 1, true) },
  { name: 'high-bit-stays-unsigned', sealed: { ...OPEN, effectFlags: 2147483648 }, served: { effectFlags: 1 }, expected: effective(false, false, 2147483649, null, true) },
  { name: 'older-sender-served-open', sealed: null, served: OPEN, expected: effective(false, false, 0, null, false) },
  { name: 'older-sender-served-view-once', sealed: null, served: { isViewOnce: true, effectFlags: 4 }, expected: effective(true, false, 4, null, false) },
  { name: 'older-sender-nothing-served', sealed: null, served: {}, expected: effective(false, false, 0, null, false) },
];
writeFileSync(
  join(contentDir, 'attachment-protection.vectors.json'),
  `${JSON.stringify({ _doc: 'L’union de la protection scellée d’une pièce et de la ligne servie (#26446). Voir README.md.', contract: 'meeshy-e2ee-attachment-protection', version: 1, unions }, null, 2)}\n`,
);
