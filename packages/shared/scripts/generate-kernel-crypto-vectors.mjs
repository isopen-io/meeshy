#!/usr/bin/env node
// Vecteurs fil à fil de la cryptographie de My Kernel (KernelCrypto.swift ↔ KernelCrypto.kt).
// Calculés par une implémentation INDÉPENDANTE (node:crypto), nonces fixés : chaque client doit
// retrouver les mêmes KEK et OUVRIR les mêmes scellés. Un format qui dérive d'un côté rougit l'autre.
//
//   node packages/shared/scripts/generate-kernel-crypto-vectors.mjs          # écrit le fichier
//   node packages/shared/scripts/generate-kernel-crypto-vectors.mjs --check  # échoue s'il a changé
import { createCipheriv, createHash, hkdfSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../fixtures/kernel-crypto.vectors.json', import.meta.url));
const SALT = Buffer.from('meeshy-kernel/v1');
const hex = (b) => Buffer.from(b).toString('hex');
const b64url = (b) => Buffer.from(b).toString('base64url');
const filled = (byte, n) => Buffer.alloc(n, byte);
const nonce = (byte) => filled(byte, 12);

const hkdf = (ikm, info) => Buffer.from(hkdfSync('sha256', ikm, SALT, Buffer.from(info), 32));

function seal(key, plain, aad, iv) {
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

const exportKey = Buffer.from(Array.from({ length: 64 }, (_, i) => i));
const kekVault = hkdf(exportKey, 'kek:VAULT');
const kekImage = hkdf(exportKey, 'kek:IMAGE');
const masterKey = filled(0x11, 32);
const categoryKey = filled(0x22, 32);
const dek = filled(0x33, 32);
const categoryExportKey = filled(9, 64);
const ownWrapping = hkdf(Buffer.concat([masterKey, categoryExportKey]), 'ck-own:DOCUMENT');
// La copie de la clé d'un dossier à code propre, que le code du Kernel suffit à rouvrir (#26902) : une clé dérivée de MK
// seule, et des données associées qui nomment le dossier et l'époque.
const recoveryEpoch = 3;
const recoveryWrapping = hkdf(masterKey, 'ck-recovery:DOCUMENT');

// La forme que JSONEncoder() de Swift écrit : `addedAt` en secondes depuis le 2001-01-01,
// `thumbnail` en base64 STANDARD, les absents omis.
const manifestJson = '{"name":"passeport.pdf","mimeType":"application/pdf","plainSize":42,"width":640,"height":480,"durationMs":1500,"thumbnail":"AQID","addedAt":787000000.5,"source":"files"}';
const segmentPlain = Buffer.from('Bonjour Kernel');

// Des mégaoctets ne se committent pas : le clair suit une règle, chaque segment garde son nonce, chaque part son
// empreinte. Un client recompose donc les parts à l'octet près avant de les ouvrir.
const SEGMENT_SIZE = 1_048_576;
const SEGMENTS_PER_PART = 7;
const PLAIN_PERIOD = 251;
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function multiSegment(plainSize, firstNonce) {
  const plain = Buffer.from(Uint8Array.from({ length: plainSize }, (_, i) => i % PLAIN_PERIOD));
  const count = Math.ceil(plainSize / SEGMENT_SIZE);
  const nonces = Array.from({ length: count }, (_, i) => nonce(firstNonce + i));
  const segments = nonces.map((iv, i) =>
    seal(dek, plain.subarray(i * SEGMENT_SIZE, (i + 1) * SEGMENT_SIZE), `seg:${i}:${i === count - 1 ? 1 : 0}:v1`, iv));
  const parts = Array.from({ length: Math.ceil(count / SEGMENTS_PER_PART) }, (_, i) =>
    Buffer.concat(segments.slice(i * SEGMENTS_PER_PART, (i + 1) * SEGMENTS_PER_PART)));
  return { plainSize, plainSha256Hex: sha256(plain), nonceHex: nonces.map(hex), parts: parts.map((part) => ({ sealedSize: part.length, sealedSha256Hex: sha256(part) })) };
}

const vectors = {
  _doc: "My Kernel — KernelCrypto (packages/MeeshySDK/Sources/MeeshySDK/Kernel/KernelCrypto.swift, apps/android/core/kernel). Généré par packages/shared/scripts/generate-kernel-crypto-vectors.mjs (node:crypto, nonces fixés). Octets en hex, scellés en base64url sans bourrage : nonce(12) ‖ chiffré ‖ tag(16).",
  exportKeyHex: hex(exportKey),
  kek: [
    { target: 'VAULT', keyHex: hex(kekVault) },
    { target: 'IMAGE', keyHex: hex(kekImage) },
  ],
  ownCategoryWrappingKey: {
    masterKeyHex: hex(masterKey),
    categoryExportKeyHex: hex(categoryExportKey),
    category: 'DOCUMENT',
    keyHex: hex(ownWrapping),
  },
  recoveryKey: {
    masterKeyHex: hex(masterKey),
    folder: 'DOCUMENT',
    epoch: recoveryEpoch,
    wrappingKeyHex: hex(recoveryWrapping),
    categoryKeyHex: hex(categoryKey),
    sealed: b64url(seal(recoveryWrapping, categoryKey, `ck-recovery:DOCUMENT:${recoveryEpoch}:v1`, nonce(7))),
  },
  wrappedMasterKey: { masterKeyHex: hex(masterKey), kekTarget: 'VAULT', sealed: b64url(seal(kekVault, masterKey, 'mk:v1', nonce(1))) },
  wrappedCategoryKey: { categoryKeyHex: hex(categoryKey), category: 'IMAGE', wrappingKeyHex: hex(masterKey), sealed: b64url(seal(masterKey, categoryKey, 'ck:IMAGE:v1', nonce(2))) },
  wrappedItemKey: { dekHex: hex(dek), clientItemId: 'item-1', categoryKeyHex: hex(categoryKey), sealed: b64url(seal(categoryKey, dek, 'dek:item-1:v1', nonce(3))) },
  manifest: {
    dekHex: hex(dek),
    json: manifestJson,
    sealed: b64url(seal(dek, Buffer.from(manifestJson), 'manifest:v1', nonce(4))),
    expected: { name: 'passeport.pdf', mimeType: 'application/pdf', plainSize: 42, width: 640, height: 480, durationMs: 1500, thumbnailHex: '010203', addedAtSecondsSince1970: 787000000.5 + 978307200, source: 'files' },
  },
  singleSegmentPart: { dekHex: hex(dek), plainHex: hex(segmentPlain), sealed: b64url(seal(dek, segmentPlain, 'seg:0:1:v1', nonce(5))) },
  emptyPart: { dekHex: hex(dek), sealed: b64url(seal(dek, Buffer.alloc(0), 'seg:0:1:v1', nonce(6))) },
  multiSegmentParts: {
    _doc: 'octet i du clair = i % plainPeriod ; segment i = AES-256-GCM(dek, clair[i × 1 Mio…], nonceHex[i], AAD "seg:<i>:<1 si dernier, sinon 0>:v1") ; une part = 7 segments au plus.',
    dekHex: hex(dek),
    plainPeriod: PLAIN_PERIOD,
    contents: [
      multiSegment(SEGMENT_SIZE + 5, 0x40),
      multiSegment(SEGMENTS_PER_PART * SEGMENT_SIZE + 5, 0x50),
      multiSegment(2 * SEGMENT_SIZE + 5, 0x60),
      multiSegment(SEGMENTS_PER_PART * SEGMENT_SIZE, 0x70),
    ],
  },
};

const text = `${JSON.stringify(vectors, null, 2)}\n`;
if (process.argv.includes('--check')) {
  const current = readFileSync(OUT, 'utf8');
  if (current !== text) {
    console.error('kernel-crypto.vectors.json a dérivé du générateur : relancer sans --check.');
    process.exit(1);
  }
  console.log('kernel-crypto.vectors.json à jour');
} else {
  writeFileSync(OUT, text);
  console.log(`écrit ${OUT}`);
}
