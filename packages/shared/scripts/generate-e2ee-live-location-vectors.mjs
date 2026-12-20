// Les vecteurs de la position en direct chiffrée (#24660, lots 1 et 3a) :
//   fixtures/e2ee-signal/live-location.vectors.json       — les signaux point, arrêt et clé d'époque,
//                                                           et le clair d'un point au palier de 512 octets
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

// Un SenderKeyDistributionMessage RÉEL, produit une fois par la libsignal de la passerelle (0.106.2) pour l'adresse
// d'Alice (appareil 3) et la distribution DIST, à l'itération 0 : 96 octets. Sa clé de chaîne ne sert qu'à ce vecteur.
// Mesuré sur 2 000 distributions neuves : 94 à 96 octets ; 96 à 97 octets jusqu'à l'itération 3 700.
const DIST = '7d1f5a2c-3b4e-4c6d-9e8f-0a1b2c3d4e5f';
const SKDM =
  'MwoQfR9aLDtOTG2ejwobLD1OXxDhs5rdARgAIiD6KUiK1HYEfVW0VM0dUDIGrWGnRs2utVRQe9qBclKmciohBfYDzWTuPGHC7rovO94bveR/Y/F33ZI4vtVGCM7MJ0VR';
const DISTRIBUTION_BYTES = { min: 92, max: 160 };
const KEY = { ...header, kind: 'live-location-key', ...window, distributionId: DIST, epoch: 0, distribution: SKDM };

/** Un corps de `bytes` octets qui a la FORME d'une distribution (octet de tête 0x33) : la forme, jamais la validité. */
const wireShaped = (bytes) => b64(Buffer.from(Array.from({ length: bytes }, (_, index) => (index === 0 ? 0x33 : (index * 37) % 256))));
const CANONICAL_95 = wireShaped(95);
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const NON_CANONICAL_95 = `${CANONICAL_95.slice(0, -2)}${BASE64_ALPHABET[BASE64_ALPHABET.indexOf(CANONICAL_95.at(-2)) + 1]}=`;
const CANONICAL_94 = wireShaped(94);
// Le bit de remplissage posé est celui de rang 2 (+4) : un lecteur qui ne masquerait que les deux bits bas (le masque
// d'un `=` simple) le laisserait passer.
const NON_CANONICAL_94 = `${CANONICAL_94.slice(0, -3)}${BASE64_ALPHABET[BASE64_ALPHABET.indexOf(CANONICAL_94.at(-3)) + 4]}==`;
if (!CANONICAL_94.endsWith('==') || NON_CANONICAL_94 === CANONICAL_94) throw new Error('le vecteur de remplissage double ne porte pas `==`');

const signalCases = [
  signalCase('point-full', 'Un point complet : position, précision, altitude, vitesse, cap et état du téléphone.', POINT_FULL, 2),
  signalCase('point-minimal', 'Un point sans aucun champ facultatif.', POINT_MINIMAL, 1),
  signalCase('stop', "L'arrêt d'un partage : son identifiant, rien d'autre.", STOP, 31),
  signalCase(
    'key',
    "La clé d'une époque : un SenderKeyDistributionMessage libsignal réel, rangé par paire, lié au partage, à sa distribution et à son époque.",
    KEY,
    2,
  ),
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
  ...[
    ['key-distribution-id-uppercase', 'Un identifiant de distribution en MAJUSCULES : seule la forme minuscule de libsignal est canonique.', { distributionId: DIST.toUpperCase() }],
    ['key-distribution-id-not-v4', "Un UUID qui n'est pas une version 4 (aléatoire).", { distributionId: '7d1f5a2c-3b4e-1c6d-9e8f-0a1b2c3d4e5f' }],
    ['key-epoch-negative', 'Une époque négative.', { epoch: -1 }],
    ['key-epoch-over-uint32', 'Une époque au-delà de 2^32 - 1.', { epoch: 2 ** 32 }],
    ['key-epoch-not-integer', 'Une époque fractionnaire.', { epoch: 1.5 }],
    ['key-distribution-not-sender-key', "Un corps dont l'octet de tête n'est pas 0x33 : ce n'est pas une distribution libsignal v3.", { distribution: b64(Buffer.from([0x22, ...Buffer.from(SKDM, 'base64').subarray(1)])) }],
    ['key-distribution-too-short', 'Un corps de 91 octets : sous le minimum structurel (92).', { distribution: wireShaped(DISTRIBUTION_BYTES.min - 1) }],
    ['key-distribution-too-long', 'Un corps de 161 octets : au-delà de la borne (160).', { distribution: wireShaped(DISTRIBUTION_BYTES.max + 1) }],
    ['key-distribution-not-canonical', 'Un base64 dont le dernier caractère porte des bits de remplissage non nuls.', { distribution: NON_CANONICAL_95 }],
    ['key-distribution-not-canonical-double-pad', 'Un corps de 94 octets (longueur réelle d’une distribution) dont le caractère avant `==` porte des bits de remplissage non nuls.', { distribution: NON_CANONICAL_94 }],
    ['key-distribution-version-0x32', "Un corps dont l'octet de tête est 0x32 : même quartet haut que 0x33, mais pas une distribution libsignal v3.", { distribution: b64(Buffer.from([0x32, ...Buffer.from(SKDM, 'base64').subarray(1)])) }],
    ['key-distribution-id-variant-not-rfc', "Un identifiant dont la variante (premier caractère du quatrième groupe) n'est pas RFC 4122 : `c`.", { distributionId: '7d1f5a2c-3b4e-4c6d-ce8f-0a1b2c3d4e5f' }],
    ['key-distribution-unpadded', 'Un base64 sans son `=` final.', { distribution: CANONICAL_95.slice(0, -1) }],
    ['key-distribution-url-alphabet', "Un base64url (`_` pour `/`) : la distribution s'écrit en base64 standard.", { distribution: SKDM.replaceAll('/', '_') }],
    ['key-share-id-not-canonical', 'Un identifiant de partage non canonique.', { shareId: 'q1w2e3r4t5y6u7i8o9p0Aa' }],
    ['key-window-over-eight-hours', 'Une fenêtre de plus de 480 minutes.', { expiresAt: T + 8 * HOUR + 1 }],
    ['key-sent-after-its-window', 'Une clé envoyée plus d’une minute après la fin du partage.', { startedAt: T - HOUR, expiresAt: T - TOLERANCE - 1 }],
  ].map(([name, description, patch]) => reading(name, description, { ...KEY, ...patch }, FROM_ALICE, invalid)),
  ...['distribution', 'distributionId', 'epoch', 'shareId', 'startedAt'].map((key) =>
    reading(`key-without-${key}`, `Une clé sans \`${key}\` : refusée entière.`, without(KEY, key), FROM_ALICE, invalid),
  ),
  ...[
    ['key-epoch-max', 'La plus grande époque : 2^32 - 1.', { epoch: 2 ** 32 - 1 }],
    ['key-distribution-shortest', 'Un corps de 92 octets : le minimum structurel est admis (la forme, pas la validité, que libsignal juge).', { distribution: wireShaped(DISTRIBUTION_BYTES.min) }],
    ['key-distribution-longest', 'Un corps de 160 octets : la borne est admise.', { distribution: wireShaped(DISTRIBUTION_BYTES.max) }],
    ['key-distribution-padded-canonical', 'Un corps de 95 octets, base64 canonique avec son `=`.', { distribution: CANONICAL_95 }],
    ['key-window-exactly-eight-hours', 'Une fenêtre d’exactement 480 minutes.', { expiresAt: T + 8 * HOUR }],
    ['key-sent-one-minute-before-its-window', 'Une clé envoyée une minute pile avant le début du partage : dans la tolérance.', { startedAt: T + TOLERANCE, expiresAt: T + HOUR }],
  ].map(([name, description, patch]) => reading(name, description, { ...KEY, ...patch }, FROM_ALICE, { verdict: 'admitted', signal: { ...KEY, ...patch } })),
  reading(
    'key-foreign-keys-are-copied-out',
    'La clé se copie champ par champ : une clé étrangère (ici une clé de chaîne en clair) reste dehors.',
    { ...KEY, chainKey: 'AAAA', note: 'x' },
    FROM_ALICE,
    { verdict: 'admitted', signal: KEY },
  ),
  ...[
    ['stop-carrying-a-foreign-seq', "Un arrêt qui porte un `seq` et un `startedAt` mal typés : ce sont des champs d'un autre genre, donc des clés étrangères, et l'arrêt reste admis.", STOP, { seq: 'x', startedAt: 'y' }],
    ['point-carrying-a-foreign-epoch', "Un point qui porte une `epoch` négative et une `distribution` numérique : des champs de la clé, étrangers au point.", POINT_MINIMAL, { epoch: -1, distribution: 5 }],
    ['key-carrying-a-foreign-seq', "Une clé qui porte un `seq` et une `latitude` mal typés : des champs du point, étrangers à la clé.", KEY, { seq: 'x', latitude: 'nord' }],
  ].map(([name, description, signal, patch]) => reading(name, description, { ...signal, ...patch }, FROM_ALICE, { verdict: 'admitted', signal })),
  reading('key-foreign-author', "Une clé signée d'un autre compte que l'enveloppe par paire : l'ouverture ordinaire la refuse.", { ...KEY, authorUserId: BOB }, FROM_ALICE, {
    verdict: 'other',
    opening: { payload: 'signal', verdict: 'misattributed-author' },
  }),
  reading('foreign-conversation', "Un point écrit pour une autre conversation : l'ouverture ordinaire le refuse.", { ...POINT_MINIMAL, conversationId: OTHER_CONV }, FROM_ALICE, {
    verdict: 'other',
    opening: { payload: 'signal', verdict: 'misattributed-conversation' },
  }),
  reading('foreign-author', "Un point signé d'un autre compte que l'enveloppe.", { ...POINT_MINIMAL, authorUserId: BOB }, FROM_ALICE, {
    verdict: 'other',
    opening: { payload: 'signal', verdict: 'misattributed-author' },
  }),
];

// LE CLAIR D'UN POINT AU PALIER (#24660, lot 3a) : exactement 512 octets, le JSON canonique suivi d'espaces, scellé
// ensuite par la Sender Key. Un point ne tient au palier qu'une fois QUANTIFIÉ : à la précision d'un double, un point
// réaliste fait 524 octets.
const PADDED = 512;
const padPoint = (object) => {
  const bytes = utf8(canonical(object));
  return Buffer.concat([bytes, Buffer.alloc(PADDED - bytes.length, 0x20)]);
};
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const LATEST = MAX_SAFE - 8 * HOUR;
const RAW = {
  ...POINT_FULL,
  authorDeviceId: 4294967295,
  seq: 9007199254740991,
  latitude: -89.12345678901234,
  longitude: -179.12345678901234,
  accuracy: 12345.678901234567,
  altitude: -12345.678901234567,
  speed: 123.45678901234567,
  heading: 359.99999999999994,
};
const RAW_QUANTIZED = { ...RAW, latitude: -89.1234568, longitude: -179.1234568, accuracy: 12345.7, altitude: -12345.7, speed: 123.5, heading: 0 };
const LONGEST = {
  ...RAW,
  sentAt: LATEST,
  startedAt: LATEST,
  expiresAt: MAX_SAFE,
  latitude: -89.1234567,
  longitude: -179.1234567,
  accuracy: 999999999.9,
  altitude: -999999999.9,
  speed: 999999999.9,
  heading: 359.9,
  device: { battery: 100, charging: false, network: 'cellular' },
};

const quantization = (name, description, input, output) => ({ name, description, input, output });
const quantizationCases = [
  quantization('full-precision', 'Un point réaliste à la précision du double : coordonnées à 7 décimales, mesures à 1, cap 359,99… ramené à 0.', RAW, RAW_QUANTIZED),
  quantization('already-quantized', 'Un point déjà au palier est inchangé.', POINT_FULL, POINT_FULL),
  quantization('ties-away-from-zero', 'Les égalités s’arrondissent LOIN de zéro, dans les deux signes.', { ...POINT_MINIMAL, altitude: -0.25, accuracy: 0.25 }, { ...POINT_MINIMAL, altitude: -0.3, accuracy: 0.3 }),
  quantization('negative-zero-is-zero', 'Un arrondi à -0 s’écrit 0.', { ...POINT_MINIMAL, latitude: -0.00000001, altitude: -0.04 }, { ...POINT_MINIMAL, latitude: 0, altitude: 0 }),
  quantization(
    'implausible-measures-are-dropped',
    'Une mesure de magnitude au moins 1e9 tombe seule (ni une précision, ni une altitude, ni une vitesse physiques) ; la position reste.',
    { ...POINT_MINIMAL, accuracy: 1e9, altitude: -1e12, speed: 1.7976931348623157e308 },
    POINT_MINIMAL,
  ),
  quantization(
    'platform-sentinels-are-dropped',
    "Une mesure négative là où le schéma n'en admet pas tombe seule : -1 est la sentinelle « invalide » de CLLocation (vitesse, cap, précision). L'altitude, elle, peut être négative. Une mesure non finie (NaN, ±Infinity) tombe de même ; JSON ne sait pas l'écrire, chaque banc le rejoue dans sa langue.",
    { ...POINT_MINIMAL, accuracy: -1, speed: -1, heading: -1, altitude: -12.34 },
    { ...POINT_MINIMAL, altitude: -12.3 },
  ),
  quantization('heading-one-decimal', 'Le cap se publie au dixième de degré, comme les autres mesures : 123,456 donne 123,5.', { ...POINT_MINIMAL, heading: 123.456, speed: 0.04 }, { ...POINT_MINIMAL, heading: 123.5, speed: 0 }),
  quantization('heading-past-a-full-turn', 'Un cap au-delà d’un tour se ramène dans [0, 360) : 360 donne 0, 450,04 donne 90.', { ...POINT_MINIMAL, heading: 450.04 }, { ...POINT_MINIMAL, heading: 90 }),
  quantization('poles-and-antimeridian', 'Arrondir garde les bornes : 89,99999996 donne 90 et -179,99999996 donne -180.', { ...POINT_MINIMAL, latitude: 89.99999996, longitude: -179.99999996 }, { ...POINT_MINIMAL, latitude: 90, longitude: -180 }),
];

const paddedPoint = (name, description, object) => {
  const canonicalLength = utf8(canonical(object)).length;
  const envelope = { conversationId: object.conversationId, senderUserId: object.authorUserId, senderDeviceId: object.authorDeviceId };
  return { name, description, object, canonicalLength, envelope, padded: { length: PADDED, base64: b64(padPoint(object)) } };
};

const pointPadding = {
  paddedBytes: PADDED,
  quantization: {
    coordinateDecimals: 7,
    measureDecimals: 1,
    measureMagnitudeMax: 1e9,
    rounding: 'half-away-from-zero',
    cases: quantizationCases,
  },
  cases: [
    paddedPoint('point-full', 'Le point complet, rempli à 512 octets.', POINT_FULL),
    paddedPoint('point-minimal', 'Le point minimal, rempli à 512 octets : même taille que le complet.', POINT_MINIMAL),
    paddedPoint('point-raw-quantized', 'Le point réaliste une fois quantifié.', RAW_QUANTIZED),
    paddedPoint(
      'point-longest',
      'Le plus long point QUANTIFIÉ : identifiants ObjectId, instants et séquence à 16 chiffres, appareil 2^32 - 1, chaque mesure à sa plus longue écriture, état du téléphone complet.',
      LONGEST,
    ),
  ],
  prepared: [
    {
      name: 'point-raw-is-quantized-then-padded',
      description: "L'entrée UNIQUE de l'émetteur : le point brut est quantifié puis rempli ; c'est le clair à sceller.",
      object: RAW,
      padded: { length: PADDED, base64: b64(padPoint(RAW_QUANTIZED)) },
    },
    {
      name: 'point-identifiers-too-long-is-skipped',
      description:
        "Un point que le schéma admet mais dont les identifiants d'en-tête sont plus longs qu'un ObjectId : quantifié, il dépasse encore le palier. L'entrée rend `null` : l'émetteur SAUTE ce point, il n'arrête jamais le partage.",
      object: { ...RAW, conversationId: CONV.repeat(3), authorUserId: ALICE.repeat(3) },
      padded: null,
    },
  ],
  refusals: [
    {
      name: 'point-raw-over-the-tier',
      description: `Le même point à la précision du double : ${utf8(canonical(RAW)).length} octets, au-delà du palier ; le remplissage LÈVE, rien ne part.`,
      object: RAW,
      canonicalLength: utf8(canonical(RAW)).length,
    },
  ],
};

// LE CANAL décide du genre admis (#24660, lot 2) : un point ne voyage QUE par la Sender Key, sur le canal des points ;
// arrivé par une enveloppe par paire, il est refusé (`wrong-channel`) — sinon la passerelle le rangerait, hors palier.
// L'arrêt et la clé voyagent par paire, et le canal des points les refuse (`not-a-point`, ci-dessus).
const channelReading = (name, description, object, expected) => ({
  name,
  description,
  canonicalBase64: b64(utf8(canonical(object))),
  envelope: FROM_ALICE,
  expected,
});
const pairwiseReadings = [
  channelReading('point-by-pairwise-envelope', 'Un point reçu par une enveloppe par paire : refusé, il ne voyage que par la Sender Key.', POINT_MINIMAL, {
    verdict: 'refused',
    reason: 'wrong-channel',
  }),
  channelReading('stop-by-pairwise-envelope', "L'arrêt voyage par paire : admis.", STOP, { verdict: 'admitted', signal: STOP }),
  channelReading('key-by-pairwise-envelope', 'La clé voyage par paire : admise.', KEY, { verdict: 'admitted', signal: KEY }),
];

const signalVectors = {
  _doc: 'La position en direct chiffrée : trois signaux E2EESignal v1, hors de signal.vectors.json tant que les trois clients ne les lisent pas (#24660). Voir README.md.',
  contract: 'meeshy-e2ee-live-location',
  version: 1,
  kinds: ['live-location-point', 'live-location-stop', 'live-location-key'],
  shareIdPattern: '^[A-Za-z0-9_-]{21}[AQgw]$',
  distributionIdPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  distributionBytes: DISTRIBUTION_BYTES,
  distributionVersionByte: 0x33,
  epochMax: 2 ** 32 - 1,
  clockToleranceMs: TOLERANCE,
  maxWindowMs: 8 * HOUR,
  batteryStep: 5,
  cases: signalCases,
  readings: signalReadings,
  pairwiseReadings,
  pointPadding,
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
