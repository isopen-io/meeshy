// Les vecteurs de la position en direct chiffrée (#24660, lot 1) :
//   fixtures/e2ee-signal/live-location.vectors.json       — les signaux point et arrêt
//   fixtures/e2ee-content/live-location-card.vectors.json — la carte du fil, scellée dans le contenu
//
// Deux fichiers À PART : `signal.vectors.json` et `content.vectors.json` restent identiques à l'octet, car
// les bancs Swift, Android et web réencodent chacun de leurs cas et ne connaissent pas encore ces genres.
// Chaque client adopte ces fichiers dans son propre lot (#24660, lots 3 et 5).
//
// Ce script n'importe pas l'encodeur TS qu'il mesure : il écrit le JSON canonique par son propre tri
// récursif (clés par point de code, qui coïncide ici avec le tri de Swift : minuscules, sans chiffre),
// puis dérive le base64 et le clair rempli.
//
// Usage : node packages/shared/scripts/generate-e2ee-live-location-vectors.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));

const ALICE = '64f0c0ffee0000000000aaaa';
const BOB = '64f0c0ffee0000000000bbbb';
const CONV = '64f0c0ffee00000000000c01';
const OTHER_CONV = '64f0c0ffee00000000000c02';
const T = 1790000000000;
const HOUR = 3_600_000;
const SHARE = 'q1w2e3r4t5y6u7i8o9p0AQ';
const TOLERANCE = 60_000;
const FROM_ALICE = { conversationId: CONV, senderUserId: ALICE, senderDeviceId: 3 };

const TIERS = [256, 1024, 4096, 16384];
const STEP = 16384;
const ceiling = (n) => Math.min(65536, Math.floor(524288 / Math.max(n, 1))) - 2048;
const paddedLength = (length, n) => {
  const c = ceiling(n);
  if (length > c) return length;
  const bucket = TIERS.find((t) => t >= length) ?? Math.ceil(length / STEP) * STEP;
  return Math.min(bucket, c);
};

const utf8 = (text) => Buffer.from(text, 'utf8');
const b64 = (buffer) => Buffer.from(buffer).toString('base64');
const pad = (bytes, n) => Buffer.concat([bytes, Buffer.alloc(paddedLength(bytes.length, n) - bytes.length, 0x20)]);

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};

const header = { s: 1, conversationId: CONV, sentAt: T, authorUserId: ALICE, authorDeviceId: 3 };
const window = { shareId: SHARE, startedAt: T, expiresAt: T + HOUR };

const POINT_FULL = {
  ...header,
  kind: 'live-location-point',
  ...window,
  seq: 7,
  latitude: 48.8566,
  longitude: 2.3522,
  accuracy: 12.5,
  altitude: 35,
  speed: 1.4,
  heading: 270,
  device: { battery: 55, charging: false, network: 'cellular' },
};
const POINT_MINIMAL = { ...header, kind: 'live-location-point', ...window, seq: 0, latitude: -33.8688, longitude: 151.2093 };
const STOP = { ...header, kind: 'live-location-stop', shareId: SHARE };

/** Ce qu'un lecteur ANTÉRIEUR garde d'un signal de genre inconnu : son en-tête, jamais une coordonnée. */
const legacyHeaderOf = ({ s, kind, conversationId, sentAt, authorUserId, authorDeviceId }) => ({
  s,
  kind,
  conversationId,
  sentAt,
  authorUserId,
  authorDeviceId,
});

const signalCase = (name, description, object, recipients) => {
  const json = canonical(object);
  const bytes = utf8(json);
  const padded = pad(bytes, recipients);
  return {
    name,
    description,
    object,
    canonicalJson: json,
    canonicalBase64: b64(bytes),
    canonicalLength: bytes.length,
    envelope: FROM_ALICE,
    padded: { recipients, length: padded.length, base64: b64(padded) },
    legacy: { verdict: 'admitted-unknown-kind', header: legacyHeaderOf(object) },
  };
};

const signalCases = [
  signalCase('point-full', 'Un point complet : position, précision, altitude, vitesse, cap et état du téléphone.', POINT_FULL, 2),
  signalCase('point-minimal', 'Un point sans aucun champ facultatif.', POINT_MINIMAL, 1),
  signalCase('stop', "L'arrêt d'un partage : son identifiant, rien d'autre.", STOP, 31),
];

const reading = (name, description, object, envelope, expected) => {
  const json = typeof object === 'string' ? object : canonical(object);
  return { name, description, plaintextJson: json, plaintextBase64: b64(utf8(json)), envelope, expected };
};
const invalid = { verdict: 'invalid-fields' };
const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([entry]) => entry !== key));

const signalReadings = [
  reading('latitude-out-of-range', 'Une latitude au-delà de 90 : le point est refusé entier.', { ...POINT_MINIMAL, latitude: 90.5 }, FROM_ALICE, invalid),
  reading('longitude-out-of-range', 'Une longitude au-delà de 180.', { ...POINT_MINIMAL, longitude: -180.5 }, FROM_ALICE, invalid),
  reading('window-over-eight-hours', 'Une fenêtre de plus de 480 minutes.', { ...POINT_MINIMAL, expiresAt: T + 8 * HOUR + 1 }, FROM_ALICE, invalid),
  reading('window-ends-before-it-starts', 'Une fin avant le début.', { ...POINT_MINIMAL, expiresAt: T }, FROM_ALICE, invalid),
  reading('share-id-malformed', "Un identifiant de partage qui n'est pas 22 caractères base64url.", { ...POINT_MINIMAL, shareId: 'q1w2e3r4t5y6u7i8o9p0A=' }, FROM_ALICE, invalid),
  reading(
    'share-id-not-canonical',
    'Un 22e caractère qui porte des bits de remplissage (…Aa se décode comme …AQ) : seule la forme canonique est un identifiant.',
    { ...POINT_MINIMAL, shareId: 'q1w2e3r4t5y6u7i8o9p0Aa' },
    FROM_ALICE,
    invalid,
  ),
  reading('sent-before-its-window', 'Un point envoyé plus d’une minute avant le début de sa fenêtre.', { ...POINT_MINIMAL, startedAt: T + TOLERANCE + 1, expiresAt: T + HOUR }, FROM_ALICE, invalid),
  reading('sent-after-its-window', 'Un point envoyé plus d’une minute après la fin de sa fenêtre.', { ...POINT_MINIMAL, startedAt: T - HOUR, expiresAt: T - TOLERANCE - 1 }, FROM_ALICE, invalid),
  reading('heading-full-turn', 'Un cap de 360 se lit 0 : 360 est hors bornes.', { ...POINT_MINIMAL, heading: 360 }, FROM_ALICE, invalid),
  reading('negative-sequence', 'Une séquence négative.', { ...POINT_MINIMAL, seq: -1 }, FROM_ALICE, invalid),
  reading('stop-without-share-id', 'Un arrêt sans identifiant de partage.', without(STOP, 'shareId'), FROM_ALICE, invalid),
  ...[
    ['north-pole-antimeridian-west', 'Les bornes sont INCLUSES : latitude 90, longitude -180.', { latitude: 90, longitude: -180 }],
    ['south-pole-antimeridian-east', 'Latitude -90, longitude 180.', { latitude: -90, longitude: 180 }],
    ['window-exactly-eight-hours', 'Une fenêtre d’exactement 480 minutes.', { expiresAt: T + 8 * HOUR }],
    ['window-one-millisecond', 'La plus courte fenêtre : une milliseconde.', { expiresAt: T + 1 }],
    ['sent-one-minute-before-its-window', 'Envoyé une minute pile avant le début : dans la tolérance.', { startedAt: T + TOLERANCE, expiresAt: T + HOUR }],
    ['sent-one-minute-after-its-window', 'Envoyé une minute pile après la fin : dans la tolérance.', { startedAt: T - HOUR, expiresAt: T - TOLERANCE }],
    ['heading-north-empty-battery', 'Cap 0 et batterie à 0 %.', { heading: 0, device: { battery: 0 } }],
    ['full-battery', 'Batterie à 100 %.', { device: { battery: 100, charging: true } }],
  ].map(([name, description, patch]) =>
    reading(name, description, { ...POINT_MINIMAL, ...patch }, FROM_ALICE, { verdict: 'admitted', signal: { ...POINT_MINIMAL, ...patch } }),
  ),
  reading(
    'device-field-off-step-is-dropped-alone',
    'Une batterie au pourcent tombe SEULE, comme en clair (#23812) : la charge reste, et la position aussi.',
    { ...POINT_MINIMAL, device: { battery: 57, charging: true } },
    FROM_ALICE,
    { verdict: 'admitted', signal: { ...POINT_MINIMAL, device: { charging: true } } },
  ),
  reading(
    'device-field-from-a-later-version-is-dropped-alone',
    'Un réseau qu’une version ultérieure ajoutera tombe seul ; sans autre champ, `device` est absent.',
    { ...POINT_MINIMAL, device: { network: 'ethernet' } },
    FROM_ALICE,
    { verdict: 'admitted', signal: POINT_MINIMAL },
  ),
  reading(
    'null-optionals-are-absent',
    'Une clé à null se lit absente, à chaque niveau.',
    { ...POINT_MINIMAL, accuracy: null, device: { battery: 60, network: null } },
    FROM_ALICE,
    { verdict: 'admitted', signal: { ...POINT_MINIMAL, device: { battery: 60 } } },
  ),
  reading(
    'foreign-keys-are-copied-out',
    'Le point se copie champ par champ : une clé étrangère reste dehors.',
    { ...POINT_MINIMAL, address: '5 rue de Rivoli', device: { battery: 60, ssid: 'maison' } },
    FROM_ALICE,
    { verdict: 'admitted', signal: { ...POINT_MINIMAL, device: { battery: 60 } } },
  ),
  reading('foreign-conversation', "Un point écrit pour une autre conversation : l'ouverture ordinaire le refuse.", { ...POINT_MINIMAL, conversationId: OTHER_CONV }, FROM_ALICE, {
    verdict: 'other',
    opening: { payload: 'signal', verdict: 'misattributed-conversation' },
  }),
  reading('foreign-author', "Un point signé d'un autre compte que l'enveloppe.", { ...POINT_MINIMAL, authorUserId: BOB }, FROM_ALICE, {
    verdict: 'other',
    opening: { payload: 'signal', verdict: 'misattributed-author' },
  }),
];

const signalVectors = {
  _doc: 'La position en direct chiffrée : deux signaux E2EESignal v1, hors de signal.vectors.json tant que les trois clients ne les lisent pas (#24660). Voir README.md.',
  contract: 'meeshy-e2ee-live-location',
  version: 1,
  kinds: ['live-location-point', 'live-location-stop'],
  shareIdPattern: '^[A-Za-z0-9_-]{21}[AQgw]$',
  clockToleranceMs: TOLERANCE,
  maxWindowMs: 8 * HOUR,
  batteryStep: 5,
  cases: signalCases,
  readings: signalReadings,
};

const content = { v: 1, conversationId: CONV, sentAt: T, authorUserId: ALICE, authorDeviceId: 3 };
const CARD = { shareId: SHARE, durationMinutes: 60, expiresAt: T + HOUR };
const TEXT = '📍 Position en direct · 1 h';

const contentCase = (name, description, object, recipients) => {
  const json = canonical(object);
  const bytes = utf8(json);
  const padded = pad(bytes, recipients);
  return {
    name,
    description,
    object,
    canonicalJson: json,
    canonicalBase64: b64(bytes),
    envelope: FROM_ALICE,
    padded: { recipients, length: padded.length, base64: b64(padded) },
    legacyExpected: without(object, 'liveLocation'),
  };
};

const cardCases = [
  contentCase('card-one-hour', 'La carte d’un partage d’une heure : identifiant, durée, fin — aucune coordonnée ; `text` est le repli d’un ancien lecteur.', { ...content, text: TEXT, liveLocation: CARD }, 2),
  contentCase('card-eight-hours', 'Le plafond : 480 minutes.', { ...content, text: '📍 Position en direct · 8 h', liveLocation: { ...CARD, durationMinutes: 480, expiresAt: T + 8 * HOUR } }, 1),
];

const cardReading = (name, description, object, expected) => ({ ...reading(name, description, object, FROM_ALICE, undefined), expected });
const plain = { ...content, text: TEXT };

const cardReadings = [
  cardReading('zero-duration-is-dropped', 'Une durée nulle : la carte tombe, le message se lit par son texte.', { ...plain, liveLocation: { ...CARD, durationMinutes: 0 } }, plain),
  cardReading('over-eight-hours-is-dropped', 'Plus de 480 minutes.', { ...plain, liveLocation: { ...CARD, durationMinutes: 481 } }, plain),
  cardReading('malformed-share-id-is-dropped', 'Un identifiant de partage malformé.', { ...plain, liveLocation: { ...CARD, shareId: 'x' } }, plain),
  cardReading(
    'card-outlasting-its-duration-is-dropped',
    'Une fin plus d’une minute au-delà de la durée annoncée : une carte « 1 h » ne reste pas en direct pour toujours.',
    { ...plain, liveLocation: { ...CARD, expiresAt: T + HOUR + TOLERANCE + 1 } },
    plain,
  ),
  cardReading('card-ending-before-it-is-sent-is-dropped', 'Une fin qui ne suit pas l’envoi.', { ...plain, liveLocation: { ...CARD, expiresAt: T } }, plain),
  cardReading(
    'card-one-minute',
    'Les bornes sont INCLUSES : une minute, finissant une minute après l’envoi.',
    { ...plain, liveLocation: { ...CARD, durationMinutes: 1, expiresAt: T + 60_000 } },
    { ...plain, liveLocation: { ...CARD, durationMinutes: 1, expiresAt: T + 60_000 } },
  ),
  cardReading(
    'card-ending-within-tolerance',
    'Une fin une minute pile au-delà de la durée : la tolérance d’horloge.',
    { ...plain, liveLocation: { ...CARD, expiresAt: T + HOUR + TOLERANCE } },
    { ...plain, liveLocation: { ...CARD, expiresAt: T + HOUR + TOLERANCE } },
  ),
  cardReading(
    'card-sent-after-the-share-started',
    'Une carte postée après le début du partage : sa fin est plus proche que sa durée.',
    { ...plain, liveLocation: { ...CARD, expiresAt: T + 1 } },
    { ...plain, liveLocation: { ...CARD, expiresAt: T + 1 } },
  ),
  cardReading('not-an-object-is-dropped', 'Une chaîne n’est pas une carte.', { ...plain, liveLocation: 'live' }, plain),
  cardReading('null-is-absent', 'Une clé à null se lit absente.', { ...plain, liveLocation: null }, plain),
  cardReading(
    'coordinates-are-copied-out',
    'La carte se copie champ par champ : une coordonnée glissée dedans reste dehors.',
    { ...plain, liveLocation: { ...CARD, latitude: 48.8566, longitude: 2.3522 } },
    { ...plain, liveLocation: CARD },
  ),
  cardReading(
    'card-without-fallback-text-is-read',
    'Une carte sans texte de repli enfreint l’envoi, pas la lecture : le message se lit, carte gardée. L’encodeur, lui, la refuse.',
    { ...content, liveLocation: CARD },
    { ...content, liveLocation: CARD },
  ),
];

const cardRefusals = [
  { name: 'card-without-fallback-text', object: { ...content, liveLocation: CARD } },
  { name: 'card-with-blank-fallback-text', object: { ...content, text: '  ', liveLocation: CARD } },
  { name: 'coordinates-in-card', object: { ...plain, liveLocation: { ...CARD, latitude: 48.8566 } } },
  { name: 'zero-duration', object: { ...plain, liveLocation: { ...CARD, durationMinutes: 0 } } },
  { name: 'malformed-share-id', object: { ...plain, liveLocation: { ...CARD, shareId: 'x' } } },
  { name: 'non-canonical-share-id', object: { ...plain, liveLocation: { ...CARD, shareId: 'q1w2e3r4t5y6u7i8o9p0Aa' } } },
  { name: 'card-outlasting-its-duration', object: { ...plain, liveLocation: { ...CARD, expiresAt: T + HOUR + TOLERANCE + 1 } } },
  { name: 'card-ending-before-it-is-sent', object: { ...plain, liveLocation: { ...CARD, expiresAt: T } } },
];

const cardVectors = {
  _doc: 'La carte d’une position en direct chiffrée, scellée dans le contenu (#24660). Hors de content.vectors.json, qui reste identique à l’octet.',
  contract: 'meeshy-e2ee-content-live-location',
  clockToleranceMs: TOLERANCE,
  cases: cardCases,
  readings: cardReadings,
  refusals: cardRefusals,
};

const write = (relative, data) => {
  const path = join(root, relative);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
};

write('fixtures/e2ee-signal/live-location.vectors.json', signalVectors);
write('fixtures/e2ee-content/live-location-card.vectors.json', cardVectors);
