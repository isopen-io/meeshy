// Régénère `safety-number-v1.vectors.json` (#12520) avec le libsignal épinglé de `packages/shared` :
//   node packages/shared/fixtures/e2ee-safety-number/generate.mjs          écrit le fichier
//   node packages/shared/fixtures/e2ee-safety-number/generate.mjs --check  compare à l'octet, sans écrire
// Déterministe : aucune horloge, aucun aléa. Les clés de TEST sont le SHA-256 d'une étiquette publique.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire(fileURLToPath(new URL('../../package.json', import.meta.url)));
const TARGET = fileURLToPath(new URL('./safety-number-v1.vectors.json', import.meta.url));
const ls = require('@signalapp/libsignal-client');
const { Fingerprint, PrivateKey, PublicKey } = ls;
const VERSION = 2, ITER = 5200;
const ID_PREFIX = 'meeshy-safety-number:v1:';
const QR_PREFIX = 'meeshy-safety-number:v1:';
const b64 = (u) => Buffer.from(u).toString('base64');
const b64url = (u) => Buffer.from(u).toString('base64url');
const hex = (u) => Buffer.from(u).toString('hex');
const ident = (userId, deviceId) => Buffer.from(`${ID_PREFIX}${userId.toLowerCase()}.${deviceId}`, 'utf8');
// Clés de TEST : la clé privée est SHA-256 d'une étiquette publique.
import { createHash } from 'node:crypto';
const key = (label) => PrivateKey.deserialize(createHash('sha256').update(label).digest()).getPublicKey();
const devices = {
  'alice.1': { userId: 'a1a1a1a1a1a1a1a1a1a1a1a1', deviceId: 1, seed: 'meeshy-safety-number-test:alice.1' },
  'alice.2': { userId: 'a1a1a1a1a1a1a1a1a1a1a1a1', deviceId: 2, seed: 'meeshy-safety-number-test:alice.2' },
  'bob.1': { userId: 'b2b2b2b2b2b2b2b2b2b2b2b2', deviceId: 1, seed: 'meeshy-safety-number-test:bob.1' },
  'bob.2': { userId: 'b2b2b2b2b2b2b2b2b2b2b2b2', deviceId: 2, seed: 'meeshy-safety-number-test:bob.2' },
  'bob.1-replaced': { userId: 'b2b2b2b2b2b2b2b2b2b2b2b2', deviceId: 1, seed: 'meeshy-safety-number-test:bob.1-replaced' },
  'carol.1': { userId: 'c3c3c3c3c3c3c3c3c3c3c3c3', deviceId: 1, seed: 'meeshy-safety-number-test:carol.1' },
  'BOB.1-uppercase': { userId: 'B2B2B2B2B2B2B2B2B2B2B2B2', deviceId: 1, seed: 'meeshy-safety-number-test:bob.1' },
};
for (const d of Object.values(devices)) { d.pk = key(d.seed); }
const fp = (l, r, version = VERSION, idf = ident) => Fingerprint.new(ITER, version, idf(l.userId, l.deviceId), l.pk, idf(r.userId, r.deviceId), r.pk);
const side = (l, r) => { const f = fp(l, r); const s = f.scannableFingerprint().toBuffer(); return { displayable: f.displayableFingerprint().toString(), scannableBase64: b64(s), qrPayload: QR_PREFIX + b64url(s) }; };
const pair = (name, a, b, note) => {
  const A = side(devices[a], devices[b]), B = side(devices[b], devices[a]);
  if (A.displayable !== B.displayable) throw new Error('asym');
  return { name, note, local: a, remote: b, displayable: A.displayable,
    localSide: { identifier: ident(devices[a].userId, devices[a].deviceId).toString('utf8'), scannableBase64: A.scannableBase64, qrPayload: A.qrPayload },
    remoteSide: { identifier: ident(devices[b].userId, devices[b].deviceId).toString('utf8'), scannableBase64: B.scannableBase64, qrPayload: B.qrPayload } };
};
const pairs = [
  pair('alice.1-bob.1', 'alice.1', 'bob.1', 'le cas nominal : les deux écrans montrent les mêmes 60 chiffres, et deux QR différents'),
  pair('alice.1-bob.2', 'alice.1', 'bob.2', 'un autre appareil du même contact : un autre numéro'),
  pair('alice.2-bob.1', 'alice.2', 'bob.1', 'un autre de MES appareils devant le même appareil du contact : un autre numéro'),
  pair('alice.1-bob.1-replaced', 'alice.1', 'bob.1-replaced', 'la clé de bob.1 remplacée sous le même numéro : le numéro change'),
  pair('alice.1-BOB.1-uppercase', 'alice.1', 'BOB.1-uppercase', 'le compte servi en MAJUSCULES : identifiant replié en minuscules, mêmes octets que alice.1-bob.1'),
  pair('alice.1-carol.1', 'alice.1', 'carol.1', 'un autre contact'),
];
const byName = Object.fromEntries(pairs.map((p) => [p.name, p]));
if (byName['alice.1-bob.1'].displayable !== byName['alice.1-BOB.1-uppercase'].displayable) throw new Error('case');
if (byName['alice.1-bob.1'].localSide.scannableBase64 !== byName['alice.1-BOB.1-uppercase'].localSide.scannableBase64) throw new Error('case2');
if (new Set(pairs.map((p) => p.displayable)).size !== 5) throw new Error('distinct');

// verdict de référence : rejoué par libsignal
const verdict = (localName, remoteName, text) => {
  if (!text.startsWith('meeshy-safety-number:')) return 'unreadable';
  if (!text.startsWith(QR_PREFIX)) return 'unsupported-version';
  const body = text.slice(QR_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || body.length % 4 === 1) return 'unreadable';
  const bytes = Buffer.from(body, 'base64url');
  const ours = fp(devices[localName], devices[remoteName]).scannableFingerprint();
  try { return ours.compare(ls.ScannableFingerprint._fromBuffer(bytes)) ? 'match' : 'mismatch'; }
  catch (e) { const s = `${e.code ?? ''} ${e.name ?? ''} ${e.message}`; if (/version/i.test(s)) return 'unsupported-version'; return 'unreadable'; }
};
const ownDeviceIdent = (userId, deviceId) => Buffer.from(`meeshy-own-device:v1:${userId.toLowerCase()}.${deviceId}`, 'utf8');
const v1 = fp(devices['bob.1'], devices['alice.1'], 1).scannableFingerprint().toBuffer();
const ownDomain = fp(devices['bob.1'], devices['alice.1'], VERSION, ownDeviceIdent).scannableFingerprint().toBuffer();
const good = byName['alice.1-bob.1'];
const scanInputs = [
  ['le-qr-du-contact', good.remoteSide.qrPayload, 'ce que bob.1 montre à alice.1'],
  ['mon-propre-qr', good.localSide.qrPayload, 'alice.1 lit son propre code : jamais « identique »'],
  ['le-qr-d-un-autre-contact', byName['alice.1-carol.1'].remoteSide.qrPayload, 'ce que carol.1 montre à alice.1'],
  ['le-qr-du-contact-pour-mon-autre-appareil', byName['alice.2-bob.1'].remoteSide.qrPayload, 'ce que bob.1 montre à alice.2, lu par alice.1'],
  ['le-qr-d-apres-le-remplacement-de-cle', byName['alice.1-bob.1-replaced'].remoteSide.qrPayload, 'ce que montre l’occupant de bob.1 après remplacement, comparé à l’ancienne clé'],
  ['un-code-d-appairage-de-mes-appareils', 'meeshy-device-link:v1:' + b64url(ownDomain), 'le domaine de #12976 : pas un numéro de sécurité'],
  ['le-domaine-d-appairage-sous-le-prefixe-du-numero', QR_PREFIX + b64url(ownDomain), 'mêmes clés, identifiants meeshy-own-device : les empreintes diffèrent'],
  ['une-version-de-texte-inconnue', 'meeshy-safety-number:v2:' + b64url(Buffer.from(good.remoteSide.scannableBase64, 'base64')), 'préfixe d’une version future'],
  ['une-version-libsignal-inconnue', QR_PREFIX + b64url(v1), 'encodage scannable libsignal de version 1 sous le texte v1'],
  ['un-lien', 'https://meeshy.me/world', ''],
  ['vide', '', ''],
  ['base64-invalide', QR_PREFIX + '!!!pas du base64!!!', ''],
  ['octets-quelconques', QR_PREFIX + b64url(Buffer.from('ceci n’est pas une empreinte', 'utf8')), 'des octets que libsignal ne sait pas lire'],
  ['corps-vide', QR_PREFIX, 'aucun octet : illisible, décidé AVANT libsignal (qui y lirait une version 0)'],
  ['base64-standard-avec-remplissage', QR_PREFIX + good.remoteSide.scannableBase64, 'l’alphabet du fil (+ / =) n’est pas celui du QR : refusé, même si les octets seraient les bons'],
  ['tronque', QR_PREFIX + b64url(Buffer.from(good.remoteSide.scannableBase64, 'base64').subarray(0, 20)), 'l’encodage coupé'],
];
const scans = scanInputs.map(([name, scanned, note]) => ({ name, note: note || undefined, scanner: 'alice.1', contactDevice: 'bob.1', scanned, expected: verdict('alice.1', 'bob.1', scanned) }));
scans.push({ name: 'l-autre-sens', note: 'bob.1 lit ce que alice.1 lui montre', scanner: 'bob.1', contactDevice: 'alice.1', scanned: good.localSide.qrPayload, expected: verdict('bob.1', 'alice.1', good.localSide.qrPayload) });
if (!/[+/=]/.test(good.remoteSide.scannableBase64)) throw new Error('le cas base64-standard ne mesure rien');
// l'officiel
const off = { alice: '0506863bc66d02b40d27b8d49ca7c09e9239236f9d7d25d6fcca5ce13c7064d868', bob: '05f781b6fb32fed9ba1cf2de978d4d5da28dc34046ae814402b5c0dbd96fda907b' };
const of = Fingerprint.new(ITER, 2, Buffer.from('+14152222222'), PublicKey.deserialize(Buffer.from(off.alice, 'hex')), Buffer.from('+14153333333'), PublicKey.deserialize(Buffer.from(off.bob, 'hex')));
const out = {
  _doc: 'Numéro de sécurité d’un appareil de contact, v1 (#12520). Produit par @signalapp/libsignal-client 0.106.2 (NumericFingerprintGenerator) : voir README.md. Clés de TEST : aucune ne sert ailleurs.',
  libsignal: '0.106.2',
  parameters: {
    fingerprintVersion: VERSION, iterations: ITER,
    identifier: 'meeshy-safety-number:v1:<userId en minuscules>.<deviceId décimal>', identifierEncoding: 'utf-8',
    qrPayload: 'meeshy-safety-number:v1:<base64url sans remplissage de l’encodage scannable>',
    displayable: '60 chiffres décimaux (libsignal), montrés en 12 groupes de 5',
  },
  officialLibsignalVector: { source: 'libsignal PublicAPITests.testFingerprint, version 2', localIdentifier: '+14152222222', localKeyHex: off.alice, remoteIdentifier: '+14153333333', remoteKeyHex: off.bob, displayable: of.displayableFingerprint().toString(), scannableHex: hex(of.scannableFingerprint().toBuffer()) },
  devices: Object.fromEntries(Object.entries(devices).map(([n, d]) => [n, { userId: d.userId, deviceId: d.deviceId, privateKeySeedLabel: d.seed, identityKey: b64(d.pk.serialize()) }])),
  pairs,
  properties: { sameNumber: [['alice.1-bob.1', 'alice.1-BOB.1-uppercase']], distinctNumbers: ['alice.1-bob.1', 'alice.1-bob.2', 'alice.2-bob.1', 'alice.1-bob.1-replaced', 'alice.1-carol.1'] },
  verdicts: ['match', 'mismatch', 'unsupported-version', 'unreadable'],
  scans,
};
const rendered = JSON.stringify(out, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(TARGET, 'utf8') !== rendered) {
    console.error('safety-number-v1.vectors.json ne correspond plus à ce que libsignal produit');
    process.exit(1);
  }
  console.log('safety-number-v1.vectors.json : identique');
} else {
  writeFileSync(TARGET, rendered);
  console.log(scans.map((s) => `${s.name} => ${s.expected}`).join('\n'));
}
