#!/usr/bin/env node
// Vecteurs communs des éléments gardés dans le Kernel (#26055) : ce que TypeScript, Swift et Kotlin
// doivent tous lire de la même façon. Chaque verdict attendu est écrit à la main ici, jamais calculé
// par le lecteur ; les scellés viennent de node:crypto, nonces fixés.
//
//   node packages/shared/scripts/generate-kernel-kept-vectors.mjs          # écrit le fichier
//   node packages/shared/scripts/generate-kernel-kept-vectors.mjs --check  # échoue s'il a changé
import { createCipheriv, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../fixtures/kernel-kept.vectors.json', import.meta.url));
const KIB = 1024;
const MIB = 1024 * KIB;
const hex = (b) => Buffer.from(b).toString('hex');
const b64url = (b) => Buffer.from(b).toString('base64url');
const filled = (byte, n) => Buffer.alloc(n, byte);

function seal(key, plain, aad, iv) {
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

const manifest = (body, { plainSize = 4096, v = 1, kind = 'message', extra = {} } = {}) => ({
  name: 'kept',
  mimeType: 'application/vnd.meeshy.kept',
  plainSize,
  addedAt: 787000000.5,
  kept: { v, kind, body },
  ...extra,
  pad: '',
});

const ref = { conversationId: '64f0c0ffee0000000000c001', messageId: '64f0c0ffee0000000000a001', wasE2EE: false };
const base = {
  keptAt: '2026-12-23T10:00:00.000Z',
  sentAt: '2026-12-20T08:30:00.000Z',
  messageType: 'text',
  author: { displayName: 'Awa', userId: '64f0c0ffee0000000000e001', username: 'awa' },
  pieces: [],
  ref,
};
const text = { content: 'Hello', language: 'en', translations: [{ language: 'fr', text: 'Bonjour' }] };
const withPieces = (pieces, more = {}) => ({ ...base, messageType: 'audio', pieces, ...more });
const audio = (offset, size, more = {}) => ({ role: 'original', offset, size, mimeType: 'audio/mp4', ...more });
const dubbed = (offset, size, of, more = {}) => ({ role: 'translatedAudio', offset, size, ...(of === undefined ? {} : { of }), mimeType: 'audio/mpeg', language: 'fr', ...more });

const twoVoices = withPieces([
  audio(0, 10, { durationMs: 1200, language: 'en', transcript: { text: 'The meeting moved', language: 'en', translations: [{ language: 'fr', text: 'La réunion est déplacée' }] } }),
  audio(10, 20, { durationMs: 900, language: 'es', transcript: { text: 'Hasta luego', language: 'es' } }),
  dubbed(30, 5, 1),
  dubbed(35, 7, 0),
]);

const PIECES = { plainSize: 65536 };
const cases = [];
const add = (label, m, expected, { partCount = 1, body } = {}) =>
  cases.push({ label, json: typeof m === 'string' ? m : JSON.stringify(m), partCount, expected, ...(expected === 'ok' ? { body: body ?? m.kept.body } : {}) });
const ok = (label, body, options) => add(label, manifest(body, options), 'ok');
const refused = (label, body, options, more) => add(label, manifest(body, options), 'unreadable', more);

ok('texte et ses traductions', { ...base, text });
ok('message modifié, conversation nommée, chiffrée de bout en bout', { ...base, editedAt: '2026-12-20T08:31:00.000Z', text, ref: { ...ref, conversationTitle: 'Famille', conversationType: 'group', wasE2EE: true } });
ok('photo avec vignette, texte alternatif et légende traduits', withPieces([{
  role: 'original', offset: 0, size: 65536, mimeType: 'image/jpeg', name: 'plage.jpg', width: 4032, height: 3024, preview: '/9j/4AAQ+w==', title: 'Plage',
  alt: { text: 'A beach', language: 'en', translations: [{ language: 'fr', text: 'Une plage' }] }, caption: { text: 'Hier' },
}], { messageType: 'image' }), PIECES);
ok('deux vocaux, chacun avec sa piste traduite, dans le désordre', twoVoices, PIECES);
ok('sticker emoji', { ...base, messageType: 'sticker', sticker: { emoji: '👋' } });
ok("sticker d'un pack : sa référence, aucun fichier", { ...base, messageType: 'sticker', sticker: { ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' }, alt: 'Coucou' } });
ok('KLIPY : référence du fournisseur, aucun fichier', { ...base, messageType: 'sticker', sticker: { ref: { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'chat-qui-danse', title: 'Chat', width: 480, height: 270 } } });
ok('lieu fixe', { ...base, messageType: 'location', place: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel', address: 'Paris' } });
ok('sondage, un compte caché', { ...base, messageType: 'poll', poll: { question: 'On part quand ?', options: [{ text: 'Samedi', votes: 3, mine: true }, { text: 'Dimanche', mine: false }] } });
ok("message transféré, avec son auteur d'origine", { ...base, text, forward: { author: 'Moussa' } });
ok('réponse à un message', { ...base, text, quote: { kind: 'message', author: 'Moussa', sentAt: '2026-12-20T08:00:00.000Z', text: 'Tu viens ?' } });
ok('réponse à un message qui ne se garde pas', { ...base, text, quote: { kind: 'message', withheld: true } });
ok('réponse à une humeur', { ...base, text, quote: { kind: 'mood', author: 'Moussa', emoji: '🎉' } });
ok('invité sans identifiant de compte', { ...base, text, author: { displayName: 'Visiteur', isGuest: true, avatar: '/9j/4AAQ+w==' } });
ok('messageType inconnu : le texte et les pièces se lisent', { ...base, text, messageType: 'hologram' });
ok('quote.kind inconnu : lu brut', { ...base, text, quote: { kind: 'hologram' } });
ok('role inconnu : la pièce se lit comme un fichier', withPieces([{ role: 'hologram', offset: 0, size: 3, mimeType: 'application/octet-stream' }]), PIECES);
ok('of vers une pièce originale placée plus loin', withPieces([dubbed(0, 5, 1), audio(5, 10)]), PIECES);
ok('of sur une pièce originale : lu, sans effet', withPieces([audio(0, 10, { of: 0 }), audio(10, 5, { of: 9 })]), PIECES);
ok('deux parts, la pièce finit exactement au bout', withPieces([audio(0, 8 * MIB)]), { plainSize: 8 * MIB });
cases[cases.length - 1].partCount = 2;

add('champ inconnu : ignoré', manifest({ ...base, text, mystere: { a: 1 } }), 'ok', { body: { ...base, text } });
add('un nul vaut absent', manifest({ ...base, text, editedAt: null, sticker: null, author: { ...base.author, avatar: null } }), 'ok', { body: { ...base, text } });
add('référence de sticker inconnue : absente, le texte reste', manifest({ ...base, messageType: 'sticker', sticker: { ref: { kind: 'hologram', id: 'x' }, alt: 'Coucou' } }), 'ok',
  { body: { ...base, messageType: 'sticker', sticker: { alt: 'Coucou' } } });

add('v: 2', manifest({ autre: true }, { v: 2 }), 'newer');
add('v: 2, manifeste sans plainSize lisible', manifest({}, { v: 2, plainSize: -1 }), 'newer');
add('kind inconnu', manifest({ autre: true }, { kind: 'hologram' }), 'newer');

add('pas du JSON', '{"name":"kept"', 'unreadable');
add('un tableau', '[]', 'unreadable');
add('sans kept', JSON.stringify({ name: 'kept', mimeType: 'application/vnd.meeshy.kept', plainSize: 4096, addedAt: 1 }), 'unreadable');
refused('v: 0', { ...base, text }, { v: 0 });
refused('v en texte', { ...base, text }, { v: '1' });
refused('auteur sans nom', { ...base, text, author: { userId: 'x' } });
refused('sans la liste des pièces', { ...base, text, pieces: undefined });
refused('date qui ne se lit pas', { ...base, text, sentAt: 'hier' });
refused('avatar en base64url', { ...base, text, author: { displayName: 'Awa', avatar: '_9j_4AAQ-w' } });

refused('of absent', withPieces([audio(0, 10), dubbed(10, 5, undefined)]), PIECES);
refused('of hors de la liste', withPieces([audio(0, 10), dubbed(10, 5, 2)]), PIECES);
refused('of négatif', withPieces([audio(0, 10), dubbed(10, 5, -1)]), PIECES);
refused('of vers elle-même', withPieces([audio(0, 10), dubbed(10, 5, 1)]), PIECES);
refused('of vers une autre piste traduite', withPieces([audio(0, 10), dubbed(10, 5, 0), dubbed(15, 5, 1)]), PIECES);
refused('of vers une pièce de rôle inconnu', withPieces([{ role: 'hologram', offset: 0, size: 10, mimeType: 'audio/mp4' }, dubbed(10, 5, 0)]), PIECES);
refused('lieu sans longitude', { ...base, messageType: 'location', place: { latitude: 48.8584 } });
refused('réponse de sondage sans mine', { ...base, messageType: 'poll', poll: { question: 'On part quand ?', options: [{ text: 'Samedi', votes: 3 }] } });
refused('première pièce ailleurs qu’à 0', withPieces([audio(1, 10)]), PIECES);
refused('trou', withPieces([audio(0, 10), audio(11, 10)]), PIECES);
refused('chevauchement', withPieces([audio(0, 10), audio(9, 10)]), PIECES);
refused('offset négatif', withPieces([audio(-1, 10)]), PIECES);
refused('size négative', withPieces([audio(0, 10), audio(10, -5)]), PIECES);
refused('size nulle', withPieces([audio(0, 0)]), PIECES);
refused('size qui n’est pas un entier', withPieces([audio(0, 1.5)]), PIECES);
refused('fin au-delà de plainSize', withPieces([audio(0, 65537)]), PIECES);
refused('addition qui déborde un entier de 64 bits', withPieces([audio(0, 65000), audio(65000, 9223372036854775000)]), PIECES);
refused('plainSize nul', { ...base, text }, { plainSize: 0 });
refused('plainSize au-delà du plafond', { ...base, text }, { plainSize: 3758096385 }, { partCount: 513 });
refused('partCount trop grand pour plainSize', { ...base, text }, {}, { partCount: 2 });
refused('partCount trop petit pour plainSize', withPieces([audio(0, 10)]), { plainSize: 8 * MIB }, { partCount: 1 });

// ── Paliers, écrits à la main ──────────────────────────────────────────
const paddedContent = [
  [0, 4096], [1, 65536], [65535, 65536], [65536, 65536],
  [65537, 81920], [81919, 81920], [81920, 81920], [81921, 98304], [98304, 98304], [98305, 114688], [114687, 114688], [114688, 114688],
  [114689, 131072], [131071, 131072], [131072, 131072], [131073, 163840],
  [7340031, 7340032], [7340032, 7340032], [7340033, 8388608],
  [3221225473, 3758096384], [3758096383, 3758096384], [3758096384, 3758096384], [3758096385, null],
].map(([contentBytes, plainSize]) => ({ contentBytes, plainSize }));
const partCounts = [[4096, 1], [7340032, 1], [7340033, 2], [8388608, 2], [14680064, 2], [14680065, 3], [3758096384, 512]].map(([plainSize, partCount]) => ({ plainSize, partCount }));
const paddedManifest = [[1, 8192], [4096, 8192], [4097, 8192], [8191, 8192], [8192, 8192], [8193, 16384], [524289, 1048576], [1048576, 1048576], [1048577, null]].map(([jsonBytes, paddedBytes]) => ({ jsonBytes, paddedBytes }));

// ── Scellés ────────────────────────────────────────────────────────────
const masterKey = filled(0x11, 32);
const folderKey = filled(0x44, 32);
const dek = filled(0x55, 32);
const clientItemId = 'kept-item-1';
const unpadded = JSON.stringify(manifest({ ...base, text }));
const paddedJson = unpadded.replace('"pad":""', `"pad":"${' '.repeat(8192 - Buffer.byteLength(unpadded))}"`);
const pieces = [filled(0xa1, 10), filled(0xa2, 20), filled(0xa3, 5), filled(0xa4, 7)];
const composed = Buffer.concat([...pieces, Buffer.alloc(65536 - 42)]);

const vectors = {
  _doc: "My Kernel — éléments gardés (#26055). Généré par packages/shared/scripts/generate-kernel-kept-vectors.mjs. `read` : le JSON du manifeste DÉCHIFFRÉ et le partCount servi ; `expected` = ok | newer | unreadable ; `body` = ce que rend le lecteur, sans nul ni champ inconnu. Octets en hex, scellés en base64url sans bourrage : nonce(12) ‖ chiffré ‖ tag(16).",
  limits: { maxManifestJsonBytes: 1048576, maxSealedManifestBytes: 1398139, maxPlainSize: 3758096384, plainPartBytes: 7340032 },
  read: cases,
  paddedContent,
  partCounts,
  paddedManifest,
  sealed: {
    masterKeyHex: hex(masterKey),
    folderKeyHex: hex(folderKey),
    dekHex: hex(dek),
    clientItemId,
    wrappedFolderKey: { aad: 'ck:KEPT:v1', sealed: b64url(seal(masterKey, folderKey, 'ck:KEPT:v1', filled(6, 12))) },
    wrappedItemKey: { aad: `dek:${clientItemId}:v1`, sealed: b64url(seal(folderKey, dek, `dek:${clientItemId}:v1`, filled(7, 12))) },
    manifest: { aad: 'manifest:v1', jsonBytes: 8192, sealed: b64url(seal(dek, Buffer.from(paddedJson), 'manifest:v1', filled(8, 12))) },
    content: { aad: 'seg:0:1:v1', plainSize: 4096, sealed: b64url(seal(dek, Buffer.alloc(4096), 'seg:0:1:v1', filled(9, 12))), alteredByteIndex: 100 },
  },
  composition: { piecesHex: pieces.map(hex), plainSize: 65536, sha256Hex: createHash('sha256').update(composed).digest('hex') },
};

const output = `${JSON.stringify(vectors, null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== output) {
    console.error('kernel-kept.vectors.json a dérivé du générateur : relancer sans --check.');
    process.exit(1);
  }
  console.log('kernel-kept.vectors.json à jour');
} else {
  writeFileSync(OUT, output);
  console.log(`écrit ${OUT}`);
}
