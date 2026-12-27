#!/usr/bin/env node
// Vecteurs communs de « deux éléments du Kernel sont le même objet » (#26485) : ce que TypeScript, Swift et
// Kotlin doivent tous rendre. Chaque verdict est écrit à la main ici, jamais calculé par la loi ; les
// empreintes viennent de node:crypto. Les manifestes sont en ASCII : un « é » composé et un « é » décomposé
// restent des échappements \u qu'aucun éditeur ne normalise.
//
//   node packages/shared/scripts/generate-kernel-object-vectors.mjs          # écrit le fichier
//   node packages/shared/scripts/generate-kernel-object-vectors.mjs --check  # échoue s'il a changé
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../fixtures/kernel-object.vectors.json', import.meta.url));
const MIB = 1024 * 1024;
const PART = 7 * MIB;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest();
const filled = ({ octet, longueur }) => Buffer.alloc(longueur, octet);
const digestOf = (parts) => sha256(Buffer.concat(parts.map((part) => sha256(filled(part))))).toString('base64url');
const ascii = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);

// ── Empreintes ─────────────────────────────────────────────────────────
const digest = (label, parts) => ({ label, parts, partDigestsHex: parts.map((part) => sha256(filled(part)).toString('hex')), digest: digestOf(parts) });
const SMALL = [{ octet: 0xa1, longueur: 10 }];
const digests = [
  digest('une petite part', SMALL),
  digest('la même, un octet de plus', [{ octet: 0xa1, longueur: 11 }]),
  digest('la même, un autre octet', [{ octet: 0xa2, longueur: 10 }]),
  digest('un fichier vide : une part vide', [{ octet: 0, longueur: 0 }]),
  digest('7 Mio moins un octet : une part', [{ octet: 7, longueur: PART - 1 }]),
  digest('7 Mio juste : une part', [{ octet: 7, longueur: PART }]),
  digest('7 Mio plus un octet : deux parts', [{ octet: 7, longueur: PART }, { octet: 7, longueur: 1 }]),
  digest('deux parts dont la dernière diffère', [{ octet: 7, longueur: PART }, { octet: 8, longueur: 1 }]),
  digest('trois parts', [{ octet: 1, longueur: PART }, { octet: 2, longueur: PART }, { octet: 3, longueur: 5 }]),
  digest('les mêmes, deux parts échangées', [{ octet: 2, longueur: PART }, { octet: 1, longueur: PART }, { octet: 3, longueur: 5 }]),
];
const refusedDigests = [
  { label: 'aucune part', partDigestsHex: [] },
  { label: 'une empreinte de 31 octets', partDigestsHex: ['11'.repeat(31)] },
  { label: 'une empreinte de 33 octets après une bonne', partDigestsHex: ['11'.repeat(32), '11'.repeat(33)] },
];

// ── Manifestes ─────────────────────────────────────────────────────────
const M1 = '64f0c0ffee0000000000a001';
const M2 = '64f0c0ffee0000000000a002';
const P1 = '64f0c0ffee0000000000b001';
const G1 = '64f0c0ffee0000000000d001';
const C1 = '64f0c0ffee0000000000c001';
const KEPT_AT = '2026-12-25T10:00:00.000Z';
const D1 = digestOf(SMALL);
const D2 = digestOf([{ octet: 0xa2, longueur: 10 }]);

const kept = (kind, body, more = {}) => ({ name: 'kept', mimeType: 'application/vnd.meeshy.kept', plainSize: 4096, addedAt: 788000000.5, kept: { v: 1, kind, body }, pad: '', ...more });
const withFiles = { plainSize: 65536 };
const message = {
  keptAt: KEPT_AT,
  sentAt: '2026-12-20T08:30:00.000Z',
  messageType: 'text',
  text: { content: 'Hello', language: 'en', translations: [] },
  author: { displayName: 'Awa', userId: '64f0c0ffee0000000000e001', username: 'awa' },
  pieces: [],
  ref: { conversationId: C1, messageId: M1, wasE2EE: false },
};
const post = (postId, type = 'STORY') => ({ keptAt: KEPT_AT, ref: { postId, type } });
const community = (communityId) => ({ keptAt: KEPT_AT, ref: { communityId } });
const media = (more = {}) => ({ name: 'plage.jpg', mimeType: 'image/jpeg', plainSize: 10, width: 4032, height: 3024, addedAt: 788000000.5, source: 'gallery', ...more });
const marked = (manifest, object) => ({ ...manifest, object });
const nestedObjects = (levels) => (levels === 0 ? {} : { a: nestedObjects(levels - 1) });
const nested = (levels) => JSON.parse('['.repeat(levels) + ']'.repeat(levels));
// Le même texte pour l'œil et pour le `==` de Swift ; deux textes pour la loi.
const COMPOSED = 'caf\u00e9';
const DECOMPOSED = 'cafe\u0301';

// ── Identité et marque ─────────────────────────────────────────────────
const objects = [];
const read = (label, folder, manifest, expected, { partCount = 1, contentDigest } = {}) =>
  objects.push({ label, folder, json: typeof manifest === 'string' ? manifest : ascii(manifest), partCount, ...(contentDigest === undefined ? {} : { contentDigest }), expected });
const is = (object, mark, whole = true) => ({ object, mark, whole });

read('un message, manifeste d’avant', 'KEPT', kept('message', message), is(`message:${M1}`, 'absent'));
read('un message marqué', 'KEPT', marked(kept('message', message), `message:${M1}`), is(`message:${M1}`, 'held'));
read('une story', 'KEPT', marked(kept('post', post(P1, 'STORY')), `post:${P1}`), is(`post:${P1}`, 'held'));
read('un réel de même postId : le même objet', 'KEPT', marked(kept('post', post(P1, 'REEL')), `post:${P1}`), is(`post:${P1}`, 'held'));
read('une communauté', 'KEPT', marked(kept('community', community(G1)), `community:${G1}`), is(`community:${G1}`, 'held'));
read('un message qui contient la photo : c’est le message', 'KEPT',
  kept('message', { ...message, messageType: 'image', pieces: [{ role: 'original', offset: 0, size: 10, mimeType: 'image/jpeg' }] }, withFiles), is(`message:${M1}`, 'absent'), { contentDigest: D1 });
read('un messageId vide', 'KEPT', kept('message', { ...message, ref: { ...message.ref, messageId: '' } }), null);
read('un messageId vide, marqué', 'KEPT', marked(kept('message', { ...message, ref: { ...message.ref, messageId: '' } }), 'message:'), null);
read('un messageId qui contient « : »', 'KEPT', marked(kept('message', { ...message, ref: { ...message.ref, messageId: 'a:b' } }), 'message:a:b'), is('message:a:b', 'held'));

read('un média, empreinte recalculée, sans marque', 'IMAGE', media(), is(`media:${D1}`, 'absent'), { contentDigest: D1 });
read('un média marqué, sans empreinte recalculée', 'IMAGE', marked(media(), `media:${D1}`), is(`media:${D1}`, 'held'));
read('un média marqué, empreinte recalculée égale', 'VIDEO', marked(media(), `media:${D1}`), is(`media:${D1}`, 'held'), { contentDigest: D1 });
read('un média marqué, empreinte recalculée différente : le contenu gagne', 'IMAGE', marked(media(), `media:${D2}`), is(`media:${D1}`, 'doubtful'), { contentDigest: D1 });
read('un média sans marque ni empreinte', 'IMAGE', media(), null);
read('le nom et la source ne changent pas l’objet', 'IMAGE', marked(media({ name: 'autre.jpg', source: 'files' }), `media:${D1}`), is(`media:${D1}`, 'held'), { contentDigest: D1 });
read('une empreinte recalculée mal formée : aucun objet, la marque ne la remplace pas', 'IMAGE', marked(media(), `media:${D1}`), null, { contentDigest: 'abc' });
read('64 niveaux, manifeste compris : la borne', 'IMAGE', marked(media({ futur: nested(63) }), `media:${D1}`), is(`media:${D1}`, 'held', false));
read('65 niveaux : aucun objet', 'IMAGE', marked(media({ futur: nested(64) }), `media:${D1}`), null);
read('65 niveaux dans un gardé : aucun objet', 'KEPT', { ...marked(kept('message', message), `message:${M1}`), futur: nested(64) }, null);
read('64 niveaux d’objets, manifeste compris : la borne', 'IMAGE', marked(media({ futur: nestedObjects(62) }), `media:${D1}`), is(`media:${D1}`, 'held', false));
read('65 niveaux d’objets : aucun objet', 'IMAGE', marked(media({ futur: nestedObjects(63) }), `media:${D1}`), null);
read('des crochets dans un texte ne sont pas des niveaux', 'IMAGE', marked(media({ name: `${'['.repeat(70)}${'{'.repeat(70)}.jpg` }), `media:${D1}`), is(`media:${D1}`, 'held'));
read('une marque d’ordre des octets (BOM) en tête, qu’Android refuse : aucun objet', 'IMAGE', `\ufeff${ascii(marked(media(), `media:${D1}`))}`, null);
read('mille listes côte à côte ne sont pas imbriquées', 'IMAGE', marked(media({ futur: Array.from({ length: 1000 }, () => []) }), `media:${D1}`), is(`media:${D1}`, 'held', false));

const FORMS = [
  ['un nombre', 42], ['un texte vide', ''], ['un objet', { kind: 'message', id: M1 }], ['un tableau', [`message:${M1}`]], ['un booléen', true],
  ['un genre inconnu', 'hologram:x'], ['sans deux-points', 'message'], ['un identifiant vide', 'message:'], ['un autre message', `message:${M2}`],
  ['un autre genre', `post:${M1}`], ['une majuscule de trop', `Message:${M1}`], ['une espace de trop', `message:${M1} `], ['un média dans KEPT', `media:${D1}`],
];
for (const [name, object] of FORMS) read(`message, marque douteuse : ${name}`, 'KEPT', marked(kept('message', message), object), is(`message:${M1}`, 'doubtful'));
read('message, marque nulle : absente', 'KEPT', marked(kept('message', message), null), is(`message:${M1}`, 'absent'));
const MEDIA_FORMS = [
  ['un nombre', 42], ['un texte vide', ''], ['un genre inconnu', 'hologram:x'], ['un autre genre devant une bonne empreinte', `video:${D1}`], ['un message', `message:${M1}`], ['une empreinte vide', 'media:'],
  ['une empreinte trop courte', `media:${D1.slice(1)}`], ['une empreinte trop longue', `media:${D1}A`], ['une empreinte en base64 standard', `media:${'+'.repeat(43)}`], ['un saut de ligne après', `media:${D1}\n`],
];
for (const [name, object] of MEDIA_FORMS) {
  read(`média, marque douteuse : ${name}`, 'DOCUMENT', marked(media(), object), null);
  read(`média, marque douteuse : ${name}, empreinte recalculée`, 'DOCUMENT', marked(media(), object), is(`media:${D1}`, 'doubtful'), { contentDigest: D1 });
}
read('média, marque nulle : absente', 'IMAGE', marked(media(), null), is(`media:${D1}`, 'absent'), { contentDigest: D1 });
// Une clé répétée : un lecteur garderait la première, un autre la dernière, et deux appareils rangeraient les lignes autrement. Aucun objet.
const repeated = (from, to) => ascii(marked(kept('message', message), `message:${M1}`)).replace(from, to);
read('la clé `object` répétée', 'KEPT', repeated('{', '{"object":null,'), null);
read('la clé `object` répétée, écrite avec un échappement', 'KEPT', repeated('{', '{"\\u006fbject":null,'), null);
read('une clé répétée dans le corps', 'KEPT', repeated('"messageId":', '"messageId":"x","messageId":'), null);
read('une clé répétée dans un média', 'IMAGE', ascii(marked(media(), `media:${D1}`)).replace('{', '{"object":null,'), null, { contentDigest: D1 });
read('la clé `object` répétée, une espace avant les deux-points', 'KEPT', repeated('{', '{"object" :null,'), null);
read('une clé répétée dans le corps, un saut de ligne avant les deux-points', 'KEPT', repeated('"messageId":', '"messageId"\n:"x","messageId":'), null);
read('des blancs autour des deux-points, sans clé répétée', 'KEPT', repeated('"messageId":', '"messageId" \n:\t'), is(`message:${M1}`, 'held'));
read('la même clé dans deux objets voisins, et un texte qui imite une clé', 'KEPT',
  marked(kept('message', { ...message, text: { content: '{"a":1,"a":2} \\" "object":', language: 'en', translations: [{ language: 'fr', text: 'a' }, { language: 'es', text: 'a' }] } }), `message:${M1}`), is(`message:${M1}`, 'held'));
for (const [genre, linkTo] of [['message', (value) => kept('message', { ...message, ref: { ...message.ref, messageId: value } })], ['post', (value) => kept('post', post(value))], ['community', (value) => kept('community', community(value))]]) {
  read(`${genre}, identifiant composé et marque décomposée`, 'KEPT', marked(linkTo(COMPOSED), `${genre}:${DECOMPOSED}`), is(`${genre}:${COMPOSED}`, 'doubtful'));
}
// Une moitié d'emoji isolée, reste d'un texte coupé : JavaScript la lit, l'iPhone refuse tout le manifeste. Aucun objet, sinon la copie que l'iPhone lit céderait à celle qu'il ne lit pas.
const HALVES = [['une première moitié d’emoji seule', '\ud83d'], ['une seconde moitié d’emoji seule', '\ude00'], ['les deux moitiés à l’envers', '\ude00\ud83d']];
for (const [name, half] of HALVES) {
  read(`${name}, dans le nom d’un média`, 'IMAGE', marked(media({ name: `plage${half}.jpg` }), `media:${D1}`), null, { contentDigest: D1 });
  read(`${name}, dans le texte d’un message`, 'KEPT', marked(kept('message', { ...message, text: { ...message.text, content: `Hello ${half}` } }), `message:${M1}`), null);
}
read('une moitié d’emoji dans une clé', 'IMAGE', marked(media({ 'x\ud83d': 1 }), `media:${D1}`), null, { contentDigest: D1 });
read('un emoji entier dans le nom d’un média', 'IMAGE', marked(media({ name: 'plage\ud83d\ude00.jpg' }), `media:${D1}`), is(`media:${D1}`, 'held'), { contentDigest: D1 });
read('un texte qui écrit « \\ud83d » en toutes lettres', 'KEPT', marked(kept('message', { ...message, text: { ...message.text, content: '\\ud83d' } }), `message:${M1}`), is(`message:${M1}`, 'held'));

read('kept.v: 2', 'KEPT', marked({ ...kept('message', message), kept: { v: 2, kind: 'message', body: message } }, `message:${M1}`), null);
read('kind inconnu', 'KEPT', marked(kept('hologram', message), `message:${M1}`), null);
read('corps illisible', 'KEPT', marked(kept('message', { ...message, sentAt: 'hier' }), `message:${M1}`), null);
read('partCount qui contredit plainSize', 'KEPT', marked(kept('message', message), `message:${M1}`), null, { partCount: 2 });
read('KEPT, pas du JSON', 'KEPT', '{"name":"kept"', null);
read('un manifeste de média rangé dans KEPT', 'KEPT', marked(media(), `media:${D1}`), null, { contentDigest: D1 });
// Le retrait ne compare ni `pad` ni `addedAt`. Mal écrits, l'iPhone peut refuser tout le manifeste : aucun objet.
for (const [name, pad] of [['en listes', [[]]], ['en objet', {}], ['en nombre', 0], ['en booléen', false]]) {
  read(`bourrage ${name}`, 'KEPT', marked(kept('message', message, { pad }), `message:${M1}`), null);
}
read('bourrage nul : absent', 'KEPT', marked(kept('message', message, { pad: null }), `message:${M1}`), is(`message:${M1}`, 'held'));
read('média, pas du JSON', 'IMAGE', '{"name":', null, { contentDigest: D1 });
read('média, un tableau', 'IMAGE', '[]', null, { contentDigest: D1 });

// Un média que les apps n'ouvrent pas n'a pas d'objet, même si son contenu est le bon : une bonne copie lui céderait.
const D1_MARK = `media:${D1}`;
const unreadableMedia = (label, change, partCount = 1) => read(`média illisible : ${label}`, 'IMAGE', marked(media(change), D1_MARK), null, { contentDigest: D1, partCount });
read('média illisible : un objet vide', 'IMAGE', {}, null, { contentDigest: D1 });
read('média illisible : la marque seule', 'IMAGE', { object: D1_MARK }, null, { contentDigest: D1 });
for (const field of ['name', 'mimeType', 'plainSize', 'addedAt']) {
  unreadableMedia(`${field} absent`, { [field]: undefined });
  unreadableMedia(`${field} nul`, { [field]: null });
  unreadableMedia(`${field} mal typé`, { [field]: [] });
}
unreadableMedia('name en nombre', { name: 42 });
unreadableMedia('plainSize en texte', { plainSize: '10' });
unreadableMedia('plainSize négatif', { plainSize: -1 });
unreadableMedia('plainSize à virgule', { plainSize: 10.5 });
unreadableMedia('plainSize au-delà de 512 parts', { plainSize: 512 * PART + 1 }, 513);
unreadableMedia('partCount trop grand', {}, 2);
unreadableMedia('partCount trop petit', { plainSize: PART + 1 });
read('média illisible : une date infinie', 'IMAGE', ascii(marked(media(), D1_MARK)).replace('788000000.5', '1e400'), null, { contentDigest: D1 });
// Un nombre trop petit : JavaScript et Kotlin lisent zéro, Swift le refuse. Aucun objet, où qu'il soit ; de même pour un nombre trop grand.
const rewritten = (manifest, from, to) => ascii(manifest).replace(from, to);
const located = kept('message', { ...message, place: { latitude: 0, longitude: 2.5 }, pieces: [{ role: 'original', offset: 0, size: 3, mimeType: 'image/png' }] }, withFiles);
read('média illisible : une date trop petite pour un nombre', 'IMAGE', rewritten(marked(media(), D1_MARK), '788000000.5', '1e-400'), null, { contentDigest: D1 });
read('gardé, une date trop petite pour un nombre', 'KEPT', rewritten(marked(kept('message', message), `message:${M1}`), '788000000.5', '1e-400'), null);
read('gardé, une latitude trop petite pour un nombre', 'KEPT', rewritten(marked(located, `message:${M1}`), '"latitude":0', '"latitude":0.01E-400'), null);
read('gardé, le rang d’une pièce trop petit pour un nombre', 'KEPT', rewritten(marked(located, `message:${M1}`), '"offset":0', '"offset":1e-400'), null);
for (const [name, number] of [['trop petit', '-1e-400'], ['trop grand', '-1e400']]) {
  read(`gardé, un nombre ${name} dans un champ inconnu`, 'KEPT', rewritten(marked(kept('message', message, { mystere: [0] }), `message:${M1}`), '[0]', `[${number}]`), null);
  read(`média, un nombre ${name} dans un champ inconnu`, 'IMAGE', rewritten(marked(media({ mystere: [0] }), D1_MARK), '[0]', `[${number}]`), null, { contentDigest: D1 });
}
read('un zéro, de toutes ses écritures', 'KEPT', rewritten(marked(located, `message:${M1}`), '"latitude":0', '"latitude":0.00e-400').replace('788000000.5', '-0.0'), is(`message:${M1}`, 'held'));
read('un texte qui écrit un nombre trop petit', 'IMAGE', marked(media({ name: '1e-400' }), D1_MARK), is(D1_MARK, 'held'));
// Android lit les entiers d'un média chiffre à chiffre et refuse « 10.0 » ; ceux d'un gardé passent par un nombre à virgule.
for (const [name, from, to] of [
  ['plainSize écrit 10.0', '"plainSize":10', '"plainSize":10.0'], ['plainSize écrit 1e1', '"plainSize":10', '"plainSize":1E1'], ['une clé échappée, 10.0', '"plainSize":10', '"\\u0070lainSize" : 10.0'],
  ['width écrit 4032.0', '4032', '4032.0'], ['height écrit 3024.0', '3024', '3024.0'], ['durationMs écrit 0.0', '{', '{"durationMs":0.0,'],
]) read(`média illisible : ${name}`, 'IMAGE', rewritten(marked(media(), D1_MARK), from, to), null, { contentDigest: D1 });
read('gardé, plainSize écrit 4096.0', 'KEPT', rewritten(marked(kept('message', message), `message:${M1}`), '4096', '4096.0'), is(`message:${M1}`, 'held'));
read('un entier à virgule dans un champ inconnu d’un média, et dans son nom', 'IMAGE', marked(media({ name: '"width":1.5', mystere: { width: 1.5 } }), D1_MARK), is(D1_MARK, 'held', false));
for (const field of ['width', 'height', 'durationMs']) {
  unreadableMedia(`${field} en objet`, { [field]: { secret: 1 } });
  unreadableMedia(`${field} négatif`, { [field]: -1 });
  unreadableMedia(`${field} à virgule`, { [field]: 1.5 });
  unreadableMedia(`${field} au-delà de 32 bits`, { [field]: 2 ** 31 });
}
unreadableMedia('vignette en nombre', { thumbnail: 42 });
unreadableMedia('vignette qui n’est pas du base64', { thumbnail: '/9j_' });
unreadableMedia('vignette en base64 sans remplissage', { thumbnail: '/9j/4A' });
unreadableMedia('vignette à trois signes de remplissage', { thumbnail: 'A===' });
unreadableMedia('vignette faite de seul remplissage', { thumbnail: '====' });
unreadableMedia('vignette au remplissage en plein milieu', { thumbnail: 'AA=A' });
unreadableMedia('source en nombre', { source: 7 });
read('média de deux parts', 'VIDEO', marked(media({ plainSize: PART + 1 }), D1_MARK), is(D1_MARK, 'held'), { partCount: 2 });
read('média de 512 parts juste', 'VIDEO', marked(media({ plainSize: 512 * PART }), D1_MARK), is(D1_MARK, 'held'), { partCount: 512 });
read('un fichier vide est lisible', 'DOCUMENT', marked(media({ plainSize: 0 }), D1_MARK), is(D1_MARK, 'held'));
read('nom vide, mesures à zéro et au plus grand, vignette vide : lisible', 'IMAGE', marked(media({ name: '', width: 0, height: 0, durationMs: 2 ** 31 - 1, thumbnail: '' }), D1_MARK), is(D1_MARK, 'held'));
read('les champs facultatifs nuls d’un média : absents', 'IMAGE', marked(media({ width: null, height: null, durationMs: null, thumbnail: null, source: null }), D1_MARK), is(D1_MARK, 'held'));

// `whole` : ce lecteur a tout compris. Sinon la ligne porte un champ d'une version plus récente, et elle ne cède jamais.
const M = `message:${M1}`;
const unknown = { mystere: { a: 1 } };
read('champ inconnu au premier niveau', 'KEPT', marked(kept('message', message, unknown), M), is(M, 'held', false));
read('champ inconnu sous kept', 'KEPT', marked({ ...kept('message', message), kept: { v: 1, kind: 'message', body: message, ...unknown } }, M), is(M, 'held', false));
read('champ inconnu dans le corps', 'KEPT', marked(kept('message', { ...message, ...unknown }), M), is(M, 'held', false));
// Un nom que JavaScript donne à tout objet : lu sans précaution, il paraît connu.
read('champ inconnu nommé `__proto__`, objet vide, dans le corps', 'KEPT', ascii(marked(kept('message', message), M)).replace('"keptAt":', '"__proto__":{},"keptAt":'), is(M, 'held', false));
read('champ inconnu nommé `__proto__`, objet vide, dans un média', 'IMAGE', ascii(marked(media(), D1_MARK)).replace('{', '{"__proto__":{},'), is(D1_MARK, 'held', false));
read('champ inconnu dans l’auteur', 'KEPT', marked(kept('message', { ...message, author: { ...message.author, ...unknown } }), M), is(M, 'held', false));
read('champ inconnu dans une pièce', 'KEPT', marked(kept('message', { ...message, pieces: [{ role: 'original', offset: 0, size: 3, mimeType: 'image/png', ...unknown }] }, withFiles), M), is(M, 'held', false));
read('champ inconnu dans une citation', 'KEPT', marked(kept('message', { ...message, quote: { kind: 'message', ...unknown } }), M), is(M, 'held', false));
read('référence de sticker refusée par ce lecteur', 'KEPT', marked(kept('message', { ...message, sticker: { ref: { kind: 'hologram', id: 'x' }, alt: 'Coucou' } }), M), is(M, 'held', false));
// Le lecteur rend une référence sans `slots` : le corps ne ressort pas tel qu'écrit, donc la ligne reste.
read('sticker aux `slots` vides : la ligne ne cède pas', 'KEPT', marked(kept('message', { ...message, sticker: { ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋', slots: {} } } }), M), is(M, 'held', false));
read('champ inconnu dans un lien', 'KEPT', marked(kept('post', { ...post(P1), ...unknown }), `post:${P1}`), is(`post:${P1}`, 'held', false));
read('champ inconnu dans un média', 'IMAGE', marked(media(unknown), `media:${D1}`), is(`media:${D1}`, 'held', false));
read('un champ des gardés dans un média', 'IMAGE', marked(media({ kept: { v: 1 } }), `media:${D1}`), is(`media:${D1}`, 'held', false));
read('champ inconnu nul : absent', 'KEPT', marked(kept('message', { ...message, mystere: null }, { mystere: null }), M), is(M, 'held'));
read('une valeur nulle connue : absente', 'KEPT', marked(kept('message', { ...message, editedAt: null }), M), is(M, 'held'));
read('l’ordre des clés ne compte pas', 'KEPT', { object: M, pad: '', kept: { body: Object.fromEntries(Object.entries(message).reverse()), kind: 'message', v: 1 }, addedAt: 1, plainSize: 4096, mimeType: 'x', name: 'kept' }, is(M, 'held'));
read('4096.0 et 4096 sont le même nombre', 'KEPT', ascii(marked(kept('message', { ...message, poll: { question: 'Q', options: [{ text: 'A', votes: 3, mine: true }] } }), M)).replace('"votes":3', '"votes":3.0'), is(M, 'held'));

// ── Même version ───────────────────────────────────────────────────────
const image = { role: 'original', offset: 0, size: 10, mimeType: 'image/jpeg', name: 'plage.jpg', width: 10, height: 10, preview: '/9j/4AAQ+w==', title: 'Plage', alt: { text: 'A beach', language: 'en' }, caption: { text: 'Hier' } };
const voice = { role: 'original', offset: 10, size: 20, mimeType: 'audio/mp4', durationMs: 900, language: 'en' };
const dubbed = { role: 'translatedAudio', offset: 30, size: 5, of: 1, mimeType: 'audio/mpeg', language: 'fr' };
const rich = {
  ...message,
  editedAt: '2026-12-20T08:31:00.000Z',
  pieces: [image, voice],
  sticker: { ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' }, emoji: '👋', alt: 'Coucou' },
  place: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel', address: 'Paris', category: 'monument' },
  poll: { question: 'On part quand ?', options: [{ text: 'Samedi', votes: 3, mine: true }, { text: 'Dimanche', votes: 1, mine: false }] },
  quote: { kind: 'message', author: 'Moussa', sentAt: '2026-12-20T08:00:00.000Z', text: 'Tu viens ?' },
  forward: { author: 'Moussa' },
};
const versions = [];
const pair = (label, a, b, same) => versions.push({ label, a: ascii(kept('message', a, withFiles)), b: ascii(kept('message', b, withFiles)), same });
const same = (label, change, from = rich) => pair(label, from, { ...from, ...change }, true);
const differs = (label, change, from = rich) => pair(label, from, { ...from, ...change }, false);
const without = (body, key) => Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));
const piece = (change) => ({ pieces: [{ ...image, ...change }, voice] });

const everything = {
  ...rich,
  author: { ...rich.author, avatar: '/9j/4AAQ+w==' },
  pieces: [{ ...image, alt: { ...image.alt, translations: [{ language: 'fr', text: 'Une plage' }] } }, { ...voice, transcript: { text: 'The meeting moved', language: 'en', translations: [{ language: 'fr', text: 'La réunion est déplacée' }] } }, dubbed],
  poll: { ...rich.poll, closedAt: KEPT_AT },
  ref: { ...rich.ref, conversationTitle: 'Famille', conversationType: 'group', wasE2EE: true },
};
read('un message qui porte tous les champs connus : tout est compris', 'KEPT', marked(kept('message', everything, withFiles), M), is(M, 'held'));
read('un sticker de pack, sa langue et ses textes : tout est compris', 'KEPT',
  marked(kept('message', { ...message, sticker: { ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋', lang: 'fr', slots: { titre: 'Bravo' } }, alt: 'Coucou' } }), M), is(M, 'held'));
read('une photo et sa vignette : tout est compris', 'IMAGE', marked(media({ thumbnail: '/9j/4AAQ+w==' }), `media:${D1}`), is(`media:${D1}`, 'held'));
read('une vidéo et sa durée : tout est compris', 'VIDEO', marked(media({ mimeType: 'video/mp4', durationMs: 1200, thumbnail: '/9j/4AAQ+w==' }), `media:${D1}`), is(`media:${D1}`, 'held'));

// Le décodeur de l'iPhone accepte un remplissage de trop, que le web et Android refusent : la ligne qu'eux ne lisent pas ferait céder la bonne.
for (const [name, value] of [['de trop', 'AAAA=='], ['d’un signe pour trois', 'AAA=='], ['de quatre signes', 'AAAA===='], ['seul', '====']]) {
  read(`gardé, portrait au remplissage ${name}`, 'KEPT', marked(kept('message', { ...message, author: { ...message.author, avatar: value } }), M), null);
  read(`gardé, vignette au remplissage ${name}`, 'KEPT', marked(kept('message', { ...message, pieces: [{ ...image, preview: value }] }, withFiles), M), null);
}
read('gardé, portrait vide et vignette juste', 'KEPT', marked(kept('message', { ...message, author: { ...message.author, avatar: '' }, pieces: [image] }, withFiles), M), is(M, 'held'));
// Le décodeur de l'iPhone laisse passer une virgule finale, que JavaScript refuse.
read('une virgule finale dans une liste', 'KEPT', ascii(kept('message', message)).replace('"pieces":[]', '"pieces":[],"plus":[1 , ]'), null);
read('une virgule finale au bout du manifeste', 'IMAGE', ascii(marked(media(), D1_MARK)).replace(/\}$/, ',}'), null, { contentDigest: D1 });
read('une moitié d’emoji dans un champ inconnu d’un gardé', 'KEPT', marked(kept('message', { ...message, plus: ['\ud83d'] }), M), null);

same('rien ne change', {});
differs('editedAt différent', { editedAt: '2026-12-20T08:32:00.000Z' });
pair('editedAt d’un seul côté', rich, without(rich, 'editedAt'), false);
differs('sentAt différent', { sentAt: '2026-12-20T08:30:00.001Z' });
differs('messageType différent', { messageType: 'image' });
differs('conversation différente', { ref: { ...rich.ref, conversationId: C1.replace('c001', 'c002') } });
differs('texte original différent', { text: { ...rich.text, content: 'Hello.' } });
differs('texte original, une majuscule en moins', { text: { ...rich.text, content: 'hello' } });
differs('texte original, une espace de plus au bout', { text: { ...rich.text, content: 'Hello ' } });
pair('« é » composé contre « é » décomposé', { ...message, text: { ...message.text, content: 'caf\u00e9' } }, { ...message, text: { ...message.text, content: 'cafe\u0301' } }, false);
const EXACT = {
  'le genre du message': (value) => ({ messageType: value }),
  'la conversation': (value) => ({ ref: { ...rich.ref, conversationId: value } }),
  'le compte de l’auteur': (value) => ({ author: { ...rich.author, userId: value } }),
  'le nom d’un invité': (value) => ({ author: { displayName: value, isGuest: true } }),
  'le type d’une pièce': (value) => piece({ mimeType: value }),
  'le titre d’une pièce': (value) => piece({ title: value }),
  'le texte alternatif d’une pièce': (value) => piece({ alt: { text: value, language: 'en' } }),
  'la légende d’une pièce': (value) => piece({ caption: { text: value } }),
  'le texte dessiné dans un sticker': (value) => ({ sticker: { ...rich.sticker, ref: { ...rich.sticker.ref, slots: { titre: value } } } }),
  'l’emoji d’un sticker': (value) => ({ sticker: { ...rich.sticker, emoji: value } }),
  'le texte d’un sticker': (value) => ({ sticker: { ...rich.sticker, alt: value } }),
  'le nom du lieu': (value) => ({ place: { ...rich.place, name: value } }),
  'l’adresse du lieu': (value) => ({ place: { ...rich.place, address: value } }),
  'le genre du lieu': (value) => ({ place: { ...rich.place, category: value } }),
  'la question du sondage': (value) => ({ poll: { ...rich.poll, question: value } }),
  'un choix du sondage': (value) => ({ poll: { ...rich.poll, options: [rich.poll.options[0], { ...rich.poll.options[1], text: value }] } }),
  'le genre de la citation': (value) => ({ quote: { ...rich.quote, kind: value } }),
  'l’auteur de la citation': (value) => ({ quote: { ...rich.quote, author: value } }),
  'le texte de la citation': (value) => ({ quote: { ...rich.quote, text: value } }),
  'l’emoji de la citation': (value) => ({ quote: { ...rich.quote, emoji: value } }),
  'l’auteur d’origine du transfert': (value) => ({ forward: { author: value } }),
};
for (const [field, change] of Object.entries(EXACT)) pair(`« é » composé contre « é » décomposé : ${field}`, { ...rich, ...change(COMPOSED) }, { ...rich, ...change(DECOMPOSED) }, false);
pair('« é » composé des deux côtés', { ...message, text: { ...message.text, content: 'caf\u00e9' } }, { ...message, text: { ...message.text, content: 'caf\u00e9' } }, true);
pair('texte absent et texte vide', without(message, 'text'), { ...message, text: { content: '', language: 'en', translations: [] } }, true);
pair('texte d’un seul côté', without(message, 'text'), message, false);
differs('un autre compte du même nom', { author: { ...rich.author, userId: '64f0c0ffee0000000000e002' } });
differs('compte absent d’un côté', { author: { displayName: 'Awa', username: 'awa' } });
differs('invité d’un seul côté', { author: { ...rich.author, isGuest: true } });
same('isGuest faux et absent', { author: { ...rich.author, isGuest: false } });
pair('deux auteurs sans compte, sans dire « invité », de noms différents', { ...message, author: { displayName: 'Awa' } }, { ...message, author: { displayName: 'Moussa' } }, false);
pair('deux invités de noms différents', { ...message, author: { displayName: 'Awa', isGuest: true } }, { ...message, author: { displayName: 'Moussa', isGuest: true } }, false);
differs('pièce d’un autre type', piece({ mimeType: 'image/png' }));
pair('dernière pièce d’une autre taille', rich, { ...rich, pieces: [image, { ...voice, size: 21 }] }, false);
pair('une pièce de moins', rich, { ...rich, pieces: [image] }, false);
pair('les mêmes pièces dans un autre ordre', rich, { ...rich, pieces: [{ ...voice, offset: 0 }, { ...image, offset: 20 }] }, false);
differs('titre d’une pièce', piece({ title: 'Mer' }));
differs('légende d’une pièce', piece({ caption: { text: 'Avant-hier' } }));
differs('texte alternatif d’une pièce', piece({ alt: { text: 'A sea', language: 'en' } }));
same('titre vide et titre absent', { pieces: [without(image, 'title'), voice] }, { ...rich, ...piece({ title: '' }) });
const hologram = { role: 'hologram', offset: 30, size: 5, mimeType: 'application/octet-stream' };
pair('pièce de rôle inconnu à gauche', { ...rich, pieces: [image, voice, hologram] }, rich, false);
pair('pièce de rôle inconnu à droite', rich, { ...rich, pieces: [image, voice, hologram] }, false);
pair('pièce de rôle inconnu des deux côtés', { ...rich, pieces: [image, voice, hologram] }, { ...rich, pieces: [image, voice, hologram] }, false);
differs('lieu déplacé', { place: { ...rich.place, longitude: 2.2946 } });
versions.push({ label: 'latitude 0 et -0.0 : le même nombre', a: ascii(located), b: rewritten(located, '"latitude":0', '"latitude":-0.0'), same: true });
differs('latitude seule', { place: { ...rich.place, latitude: 48.8585 } });
differs('nom du lieu', { place: { ...rich.place, name: 'Trocadéro' } });
differs('adresse du lieu', { place: { ...rich.place, address: 'Lyon' } });
differs('genre du lieu', { place: { ...rich.place, category: 'parc' } });
pair('lieu d’un seul côté', rich, without(rich, 'place'), false);
differs('référence du sticker', { sticker: { ...rich.sticker, ref: { ...rich.sticker.ref, key: 'bravo' } } });
differs('emoji du sticker', { sticker: { ...rich.sticker, emoji: '🎉' } });
differs('texte du sticker', { sticker: { ...rich.sticker, alt: 'Salut' } });
differs('question du sondage', { poll: { ...rich.poll, question: 'On part où ?' } });
differs('un choix du sondage', { poll: { ...rich.poll, options: [rich.poll.options[0], { ...rich.poll.options[1], text: 'Lundi' }] } });
differs('un choix de plus au sondage', { poll: { ...rich.poll, options: [...rich.poll.options, { text: 'Lundi', mine: false }] } });
pair('sondage d’un seul côté', rich, without(rich, 'poll'), false);
pair('sticker d’un seul côté', rich, without(rich, 'sticker'), false);
differs('citation d’un autre texte', { quote: { ...rich.quote, text: 'Tu pars ?' } });
differs('citation d’un autre auteur', { quote: { ...rich.quote, author: 'Awa' } });
differs('citation d’une autre date', { quote: { ...rich.quote, sentAt: '2026-12-20T08:00:01.000Z' } });
differs('citation d’un autre genre', { quote: { ...rich.quote, kind: 'mood' } });
differs('emoji de la citation', { quote: { ...rich.quote, emoji: '🎉' } });
differs('citation retenue', { quote: { ...rich.quote, withheld: true } });
same('withheld faux et absent', { quote: { ...rich.quote, withheld: false } });
pair('citation d’un seul côté', rich, without(rich, 'quote'), false);
differs('auteur d’origine du transfert', { forward: { author: 'Fatou' } });
pair('transfert d’un seul côté', { ...rich, forward: {} }, without(rich, 'forward'), false);

same('nom de lieu vide et absent', { place: without(rich.place, 'name') }, { ...rich, place: { ...rich.place, name: '' } });
same('texte de citation vide et absent', { quote: without(rich.quote, 'text') }, { ...rich, quote: { ...rich.quote, text: '' } });
same('texte de sticker vide et absent', { sticker: without(rich.sticker, 'alt') }, { ...rich, sticker: { ...rich.sticker, alt: '' } });
pair('tous les textes facultatifs, vides ou absents',
  { ...rich, pieces: [{ ...image, title: '', alt: { text: '', language: 'en' }, caption: { text: '' } }, voice], sticker: { ...rich.sticker, emoji: '', alt: '' }, place: { ...rich.place, name: '', address: '', category: '' }, quote: { ...rich.quote, author: '', text: '', emoji: '' }, forward: { author: '' } },
  { ...rich, pieces: [{ role: 'original', offset: 0, size: 10, mimeType: 'image/jpeg' }, voice], sticker: { ref: rich.sticker.ref }, place: { latitude: 48.8584, longitude: 2.2945 }, quote: { kind: 'message', sentAt: rich.quote.sentAt }, forward: {} }, true);
same('une traduction en plus', { text: { ...rich.text, translations: [{ language: 'fr', text: 'Bonjour' }] } });
same('une piste traduite en plus', { pieces: [image, voice, dubbed] });
pair('une piste traduite placée avant les originaux', rich, { ...rich, pieces: [{ ...dubbed, offset: 0, of: 2 }, { ...image, offset: 5 }, { ...voice, offset: 15 }] }, true);
same('une transcription en plus', { pieces: [image, { ...voice, transcript: { text: 'The meeting moved', language: 'en' } }] });
same('des votes en plus, le mien compris', { poll: { ...rich.poll, options: [{ text: 'Samedi', votes: 9, mine: false }, { text: 'Dimanche', mine: true }] } });
same('un sondage fermé entre-temps', { poll: { ...rich.poll, closedAt: KEPT_AT } });
same('la date de garde', { keptAt: '2026-12-25T11:00:00.000Z' });
same('le nom affiché, le pseudo et le portrait d’un compte', { author: { ...rich.author, displayName: 'Awa D.', username: 'awa_d', avatar: '/9j/4AAQ+w==' } });
same('le titre, le genre et le chiffrement de la conversation', { ref: { ...rich.ref, conversationTitle: 'Famille', conversationType: 'group', wasE2EE: true } });
same('la langue du texte', { text: { ...rich.text, language: 'fr' } });
same('nom, dimensions, vignette et langues d’une pièce', piece({ name: 'IMG_1.jpg', width: 20, height: 20, preview: undefined, durationMs: 5, language: 'fr', alt: { text: 'A beach', language: 'fr', translations: [{ language: 'fr', text: 'Une plage' }] } }));

// ── Quelle ligne cède ──────────────────────────────────────────────────
const id = (n) => `64f0c0ffee00000000000${n}`;
const superseded = [];
/** `openedBy` : ce qui a ouvert la clé. Seul `dek:` prouve un ajout avec code ; `null`, l'appareil ne le sait pas. */
const line = (n, manifest, { openedBy = 'depositSeal', folder = 'KEPT', partCount = 1, ...more } = {}) =>
  ({ id: id(n), clientItemId: `item-${n}`, folder, ...(openedBy === null ? {} : { openedBy }), json: ascii(manifest), partCount, ...more });
/** `cedes` : pour chaque ligne qui cède, l'_id de celle qui reste. Toute autre ligne reste. */
const scene = (label, lines, cedes = {}) => superseded.push({ label, lines, cedes });
const plain = kept('message', message);
const mark = marked(plain, M);
const doubtful = marked(plain, 'hologram:x');
const CODE = { openedBy: 'dek:' };
const CONVERTED = { openedBy: 'dek-deposited:' };

scene('une seule ligne, marquée', [line(101, mark)]);
scene('dépôt marqué contre ajout avec code sans marque', [line(101, mark), line(102, plain, CODE)], { [id(101)]: id(102) });
scene('dépôt marqué contre ajout avec code marqué, plus récent', [line(101, mark), line(102, mark, CODE)], { [id(101)]: id(102) });
scene('ajout avec code marqué contre dépôt sans marque plus ancien : rien ne cède', [line(101, plain), line(102, mark, CODE)]);
scene('dépôt marqué contre dépôt sans marque plus ancien', [line(101, plain), line(102, mark)], { [id(102)]: id(101) });
scene('dépôt marqué contre dépôt sans marque plus récent', [line(101, mark), line(102, plain)], { [id(101)]: id(102) });
scene('deux dépôts marqués : le plus petit _id reste', [line(101, mark), line(102, mark)], { [id(102)]: id(101) });
scene('deux ajouts avec code marqués', [line(101, mark, CODE), line(102, mark, CODE)], { [id(102)]: id(101) });
scene('ajouts avec code : sans marque avant marqué', [line(101, mark, CODE), line(102, plain, CODE)], { [id(101)]: id(102) });
scene('dépôt converti contre ajout avec code : comme avant la conversion', [line(101, mark, CONVERTED), line(102, mark, CODE)], { [id(101)]: id(102) });
scene('ajout avec code marqué contre dépôt converti sans marque plus ancien : rien ne cède', [line(101, plain, CONVERTED), line(102, mark, CODE)]);
scene('le plus ancien de deux dépôts est converti : il reste', [line(101, mark, CONVERTED), line(102, mark)], { [id(102)]: id(101) });
scene('le plus récent de deux dépôts est converti : il cède toujours', [line(101, mark), line(102, mark, CONVERTED)], { [id(102)]: id(101) });
const UNKNOWN_ORIGIN = { openedBy: null };
scene('origine inconnue : elle ne cède pas, même à un ajout avec code', [line(101, mark, UNKNOWN_ORIGIN), line(102, mark, CODE)]);
scene('origine inconnue plus récente : elle ne cède pas', [line(101, mark), line(102, mark, UNKNOWN_ORIGIN)]);
scene('origine inconnue plus ancienne : elle reste, au rang d’un ajout sans code', [line(101, mark, UNKNOWN_ORIGIN), line(102, mark)], { [id(102)]: id(101) });
scene('un ajout avec code ne cède pas à une origine inconnue', [line(101, plain, UNKNOWN_ORIGIN), line(102, mark, CODE)]);
scene('marque douteuse d’origine inconnue : un dépôt marqué ne lui cède pas', [line(101, doubtful, UNKNOWN_ORIGIN), line(102, mark)]);
scene('marque douteuse d’origine inconnue plus récente : rien ne cède', [line(101, mark), line(102, doubtful, UNKNOWN_ORIGIN)]);
scene('trois lignes marquées désignent la même', [line(101, mark), line(102, mark), line(103, mark)], { [id(102)]: id(101), [id(103)]: id(101) });
scene('avec code, sans marque, marquée : la première gagne', [line(101, mark), line(102, plain), line(103, mark, CODE)], { [id(101)]: id(103) });
scene('deux doublons sans marque ne cèdent jamais', [line(101, plain), line(102, plain)]);
scene('deux sans marque et une marquée : elle seule cède', [line(101, mark), line(102, plain), line(103, plain)], { [id(101)]: id(102) });
scene('l’_id se compare en minuscules', [{ ...line(101, mark), id: id('0af').toUpperCase() }, { ...line(102, mark), id: id('0b0') }], { [id('0b0')]: id('0af').toUpperCase() });
scene('l’_id en majuscules, plus grand, cède', [{ ...line(101, mark), id: id('0bf').toUpperCase() }, { ...line(102, mark), id: id('0af') }], { [id('0bf').toUpperCase()]: id('0af') });
scene('un _id mal formé ne cède ni ne reste', [{ ...line(101, mark), id: '101' }, line(102, mark), { ...line(103, mark), id: `${id(103)}0` }]);
scene('la même ligne servie deux fois', [line(101, mark), line(101, mark)]);
scene('la même ligne, _id en majuscules', [{ ...line(101, mark), id: id('0af') }, { ...line(102, mark), id: id('0af').toUpperCase() }]);
scene('un _id de 24 caractères hors hexadécimal ne cède ni ne reste', [{ ...line(101, mark), id: 'g'.repeat(24) }, { ...line(102, mark), id: 'z'.repeat(24) }]);
scene('un même _id pour deux éléments : le retirer retirerait celui qui reste', [line(101, mark), { ...line(102, plain, CODE), id: id(101) }]);
scene('un même _id, en majuscules, pour deux éléments', [{ ...line(101, mark), id: id('0af') }, { ...line(102, plain, CODE), id: id('0af').toUpperCase() }]);
scene('un même _id, en majuscules du côté de la ligne marquée', [{ ...line(101, mark), id: id('0af').toUpperCase() }, { ...line(102, plain, CODE), id: id('0af') }]);
scene('même clientItemId sous deux _id', [line(101, mark), { ...line(102, mark), clientItemId: 'item-101' }]);
scene('une ligne illisible et une plus récente dans la liste', [line(100, { ...mark, kept: { ...mark.kept, v: 2 } }), line(101, { name: 'kept' }), line(102, mark), line(103, mark)], { [id(103)]: id(102) });
scene('deux messages au messageId vide', [101, 102].map((n) => line(n, marked(kept('message', { ...message, ref: { ...message.ref, messageId: '' } }), 'message:'))));
scene('deux identifiants, « é » composé et « é » décomposé : deux messages', [COMPOSED, DECOMPOSED].map((value, index) => line(101 + index, marked(kept('message', { ...message, ref: { ...message.ref, messageId: value } }), `message:${value}`))));
scene('deux clientItemId, « é » composé et « é » décomposé : deux lignes', [{ ...line(101, mark), clientItemId: COMPOSED }, { ...line(102, mark), clientItemId: DECOMPOSED }], { [id(102)]: id(101) });
scene('deux messages différents', [line(101, mark), line(102, marked(kept('message', { ...message, ref: { ...message.ref, messageId: M2 } }), `message:${M2}`))]);
const deepPad = nested(600);
scene('la bonne copie ne cède pas à un dépôt au bourrage en 600 listes, que l’iPhone n’ouvre pas', [line(101, kept('message', message, { pad: deepPad })), line(102, mark)]);
scene('la bonne copie ne cède pas à un dépôt à la date trop petite, que l’iPhone n’ouvre pas', [{ ...line(101, plain), json: rewritten(plain, '788000000.5', '1e-400') }, line(102, mark)]);
scene('message modifié entre deux gardes : les deux restent', [line(101, mark), line(102, marked(kept('message', { ...message, editedAt: KEPT_AT }), M))]);
scene('modifié, face à un ajout avec code : les deux restent', [line(101, mark, CODE), line(102, marked(kept('message', { ...message, editedAt: KEPT_AT }), M))]);
scene('deux versions, trois lignes : chacune garde la sienne', [line(101, mark), line(102, marked(kept('message', { ...message, editedAt: KEPT_AT }), M)), line(103, marked(kept('message', { ...message, editedAt: KEPT_AT }), M))], { [id(103)]: id(102) });
scene('une traduction en plus sur celle qui cède', [line(101, mark), line(102, marked(kept('message', { ...message, text: { ...message.text, translations: [{ language: 'fr', text: 'Bonjour' }] } }), M))], { [id(102)]: id(101) });
scene('un dépôt fabriqué sans marque, d’un autre auteur : l’original reste', [line(101, mark), line(102, kept('message', { ...message, author: { displayName: 'Awa', userId: 'x' } }))]);
scene('un dépôt fabriqué sans marque, d’une autre citation : l’original reste', [line(101, mark), line(102, kept('message', { ...message, quote: { kind: 'message', text: 'Oui' } }))]);
scene('la même story gardée deux fois', [line(101, marked(kept('post', post(P1, 'STORY')), `post:${P1}`)), line(102, marked(kept('post', post(P1, 'REEL')), `post:${P1}`))], { [id(102)]: id(101) });
scene('la même communauté gardée deux fois', [line(101, kept('community', community(G1))), line(102, marked(kept('community', community(G1)), `community:${G1}`))], { [id(102)]: id(101) });
scene('marque douteuse : ne cède pas, et ne fait céder personne de même rang', [line(101, doubtful), line(102, mark)]);
scene('marque douteuse plus récente : rien ne cède', [line(101, mark), line(102, doubtful)]);
scene('marque douteuse avec code : un dépôt marqué lui cède', [line(101, mark), line(102, doubtful, CODE)], { [id(101)]: id(102) });
scene('marque douteuse et ajout marqué, tous deux avec code : rien ne cède', [line(101, mark, CODE), line(102, doubtful, CODE)]);
scene('marque douteuse en tête et ajout marqué, tous deux avec code : rien ne cède', [line(101, doubtful, CODE), line(102, mark, CODE)]);
scene('marque douteuse avec code, puis sans marque avec code : la sans marque est désignée', [line(101, mark), line(102, doubtful, CODE), line(103, plain, CODE)], { [id(101)]: id(103) });
scene('marque douteuse et marque tenue, toutes deux avec code : même rang, la douteuse plus ancienne est désignée', [line(101, mark), line(102, doubtful, CODE), line(103, mark, CODE)], { [id(101)]: id(102) });
scene('marque tenue et marque douteuse, toutes deux avec code : même rang, la tenue plus ancienne est désignée', [line(101, mark), line(102, mark, CODE), line(103, doubtful, CODE)], { [id(101)]: id(102) });
scene('marque douteuse et ligne sans marque', [line(101, plain), line(102, doubtful)]);
scene('marque douteuse en tête, la suivante est désignée', [line(101, doubtful), line(102, mark), line(103, mark)], { [id(103)]: id(102) });
scene('un champ inconnu sur la ligne qui céderait : elle reste', [line(101, mark), line(102, marked(kept('message', { ...message, ...unknown }), M))]);
scene('un champ inconnu sur celle qui reste : l’autre cède', [line(101, marked(kept('message', { ...message, ...unknown }), M)), line(102, mark)], { [id(102)]: id(101) });
scene('un champ inconnu au premier niveau d’un média : il reste', [line(101, marked(media(), `media:${D1}`), { folder: 'IMAGE' }), line(102, marked(media(unknown), `media:${D1}`), { folder: 'IMAGE' })]);

const photo = (n, manifest, more) => line(n, manifest, { folder: 'IMAGE', ...more });
const heldPhoto = marked(media(), `media:${D1}`);
for (const [name, manifest] of [['un objet vide', {}], ['sans nom', media({ name: undefined })], ['une vignette mal typée', media({ thumbnail: 42 })], ['une taille qui contredit ses parts', media({ plainSize: PART + 1 })]]) {
  scene(`la bonne photo ne cède pas à un média illisible : ${name}`, [photo(101, manifest, { contentDigest: D1 }), photo(102, heldPhoto, { contentDigest: D1 })]);
}
scene('la bonne photo ne cède pas à un média illisible, tous deux avec code', [photo(101, {}, { ...CODE, contentDigest: D1 }), photo(102, heldPhoto, { ...CODE, contentDigest: D1 })]);
scene('la bonne photo ne cède pas à une copie au nom coupé en plein emoji, que l’iPhone n’ouvre pas', [photo(101, marked(media({ name: 'plage\ud83d' }), `media:${D1}`), { contentDigest: D1 }), photo(102, heldPhoto, { contentDigest: D1 })]);
scene('la bonne photo ne cède pas à une copie de taille écrite 10.0, qu’Android n’ouvre pas', [{ ...photo(101, media()), json: rewritten(media(), '"plainSize":10', '"plainSize":10.0'), contentDigest: D1 }, photo(102, heldPhoto, { contentDigest: D1 })]);
scene('la bonne photo ne cède pas à une copie imbriquée en 512 listes, que l’iPhone n’ouvre pas', [photo(101, media({ futur: nested(512) }), { contentDigest: D1 }), photo(102, heldPhoto, { contentDigest: D1 })]);
scene('même média sous un autre nom', [photo(101, heldPhoto), photo(102, marked(media({ name: 'autre.jpg', source: 'files' }), `media:${D1}`))], { [id(102)]: id(101) });
scene('même média dans deux dossiers', [photo(101, heldPhoto), line(102, heldPhoto, { folder: 'DOCUMENT' })]);
scene('un octet différent', [photo(101, heldPhoto), photo(102, marked(media(), `media:${D2}`))]);
scene('média d’avant, empreinte recalculée', [photo(101, heldPhoto), photo(102, media(), { contentDigest: D1 })], { [id(101)]: id(102) });
scene('média d’avant, empreinte inconnue', [photo(101, media()), photo(102, heldPhoto)]);
scene('média dont la marque ment : il ne cède pas', [photo(101, marked(media(), `media:${D2}`)), photo(102, marked(media(), `media:${D2}`), { contentDigest: D1 })]);
scene('une photo et le message qui la contient', [photo(101, heldPhoto), line(102, marked(kept('message', { ...message, pieces: [{ ...image, offset: 0 }] }, withFiles), M), { contentDigest: D1 })]);

// ── Bourrage ───────────────────────────────────────────────────────────
const bareLink = ascii(marked(kept('post', post(P1)), `post:${P1}`));
const padded = { json: bareLink.replace('"pad":""', `"pad":"${' '.repeat(8192 - Buffer.byteLength(bareLink))}"`), jsonBytes: Buffer.byteLength(bareLink), paddedBytes: 8192, object: `post:${P1}` };

const vectors = {
  _doc: 'My Kernel — deux éléments sont le même objet (#26485). Généré par packages/shared/scripts/generate-kernel-object-vectors.mjs, verdicts écrits à la main. `json` : le manifeste DÉCHIFFRÉ. `digests` : chaque part est `longueur` fois le même `octet`. `objects` : ce que rend la lecture d’une ligne, ou null sans objet. `versions` : deux messages gardés, `same` dans les deux sens. `superseded` : `cedes` donne, pour chaque ligne qui cède, l’_id de celle qui reste, quel que soit l’ordre des lignes ; `openedBy` dit ce qui a ouvert la clé : `dek:` (AAD, donc ajout avec code), `dek-deposited:` (AAD d’un dépôt converti) ou `depositSeal` (sceau d’un dépôt), ces deux-là sans code ; absent = origine inconnue : la ligne peut rester, au rang sans code, jamais céder. Les textes se comparent en octets UTF-8, jamais par le `==` de String de Swift.',
  digests,
  refusedDigests,
  objects,
  versions,
  superseded,
  padded,
};

const output = `${JSON.stringify(vectors, null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== output) {
    console.error('kernel-object.vectors.json a dérivé du générateur : relancer sans --check.');
    process.exit(1);
  }
  console.log('kernel-object.vectors.json à jour');
} else {
  writeFileSync(OUT, output);
  console.log(`écrit ${OUT}`);
}
