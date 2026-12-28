#!/usr/bin/env node
// Vecteurs communs de l'ajout au Kernel sans code (#25158) : TypeScript, Swift et Kotlin les rejouent.
//
//   node packages/shared/scripts/generate-kernel-deposit-vectors.mjs          # écrit le fichier
//   node packages/shared/scripts/generate-kernel-deposit-vectors.mjs --check  # échoue s'il a changé
//
// Tout est fixé, sauf les sceaux HPKE, aléatoires par nature : ceux du fichier sont GARDÉS s'ils s'ouvrent
// encore, sinon le générateur échoue. Pour refaire celui d'une plateforme (`sealedBy: ios | android`), sceller
// `depositSeal[0].dekHex` pour `publicKey` avec `info` et `aad`, remplacer `sealed` dans le fichier, relancer ce script.
// `ios` et `android` viennent du `KernelDepositBox` livré, compilé hors appareil sous Linux (2026-12-24) : Swift lié à
// libsignal 0.106.2 construite au tag, Kotlin sur la JVM avec libsignal 0.86.5 (la 0.106.2 n'y était pas joignable).
import { Buffer } from 'node:buffer';
import { createCipheriv, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrivateKey, PublicKey } from '@signalapp/libsignal-client';

const OUT = fileURLToPath(new URL('../fixtures/kernel-deposit.vectors.json', import.meta.url));
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const unhex = (text) => Buffer.from(text, 'hex');
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const unb64url = (text) => Buffer.from(text, 'base64url');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest();
const derived = (label) => sha256(`meeshy-kernel/vectors/deposit/${label}`);

const sealAes = (key, plain, aad, nonceByte) => {
  const nonce = Buffer.alloc(12, nonceByte);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(aad));
  return b64url(Buffer.concat([nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
};

/** Une clé privée X25519 déjà bornée : elle se relit à l'octet près. */
const pairOf = (label) => {
  const secret = derived(label);
  secret[0] &= 248;
  secret[31] = (secret[31] & 127) | 64;
  const publicKey = PrivateKey.deserialize(secret).getPublicKey().serialize();
  return { secret, publicKey, keyId: b64url(sha256(publicKey)) };
};

const INFO = 'meeshy-kernel/deposit-dek/v1';
const SETTING_AAD = 'deposit-setting:v1';
const pair = pairOf('pair');
const otherPair = pairOf('other-pair');
const scope = { vaultId: '0123456789abcdef01234567', epoch: 3, folder: 'IMAGE', keyId: pair.keyId };
const itemScope = { ...scope, clientItemId: 'b1c2d3e4-0001-4a5b-8c6d-0123456789ab' };
const setting = { vaultId: scope.vaultId, epoch: 3, version: 2, mode: 'CODE_REQUIRED' };
const dek = derived('dek');
const categoryKey = derived('category-key');
const masterKey = derived('master-key');

const secretKeyAad = (s) => `deposit-sk:v1|${s.vaultId}|${s.epoch}|${s.folder}|${s.keyId}`;
const sealAad = (s) => `deposit-dek:v1|${s.vaultId}|${s.epoch}|${s.folder}|${s.clientItemId}|${s.keyId}`;
const convertedAad = (clientItemId) => `dek-deposited:${clientItemId}:v1`;
const settingText = (s) => `deposit-setting:v1|${s.vaultId}|${s.epoch}|${s.version}|${s.mode}`;

// ── Le vecteur officiel et l'implémentation indépendante : recopiés, jamais recalculés ─────────────────────

const CFRG = {
  source: 'https://github.com/cfrg/draft-irtf-cfrg-hpke — test-vectors.json, mode 0, kem_id 32, kdf_id 1, aead_id 2',
  commit: 'b1f7cb0cdeab6906c61b3d6574e8bdfdbe1cd3fb',
  fileSha256: '61fc662f01996cd06d713dacf5e133167bd309a1f329442d53f1e21a47b3ede6',
  privateKeyHex: '497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d',
  infoHex: '4f6465206f6e2061204772656369616e2055726e',
  encHex: '6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256',
  first: { aadHex: '436f756e742d30', ctHex: 'e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a', ptHex: '4265617574792069732074727574682c20747275746820626561757479' },
  // Séquence 1 : l'API est à un coup, elle doit la refuser.
  secondIsRefused: { aadHex: '436f756e742d31', ctHex: '2c43aff25343fdbff864506f0818b9d87df84ea01b1a2144d23b4d40c26bf655fdf197fe40297a8aebeed5cc2d' },
};
/** Scellé une fois par @hpke/core 1.10.1 + @hpke/dhkem-x25519 1.8.1, pour `pair`, `INFO` et `sealAad(itemScope)`. */
const HPKE_JS_SEALED = 'AY6439fKEl1iD0UIth9dK9qRb7jbH7DE93q84oBae_9qugZBQbkECvYTK2qtk2D5jJKOgrJLOgV74wAWZBwMzR9iReuoQUv8Is99gic0nC--';

// ── Sceaux HPKE ────────────────────────────────────────────────────────────────────────────────────────────

const opens = (sealed) => {
  try {
    return hex(PrivateKey.deserialize(pair.secret).open(unb64url(sealed), INFO, Buffer.from(sealAad(itemScope)))) === hex(dek);
  } catch {
    return false;
  }
};
const written = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).depositSeal : [];
const sealedByNode = () => b64url(PublicKey.deserialize(pair.publicKey).seal(dek, INFO, Buffer.from(sealAad(itemScope))));
const sealed = [
  ['node', written.find(({ sealedBy }) => sealedBy === 'node')?.sealed ?? sealedByNode()],
  ['hpke-js', HPKE_JS_SEALED],
  ...written.filter(({ sealedBy }) => sealedBy !== 'node' && sealedBy !== 'hpke-js').map(({ sealedBy, sealed: text }) => [sealedBy, text]),
];
for (const [sealedBy, text] of sealed) {
  if (!opens(text)) throw new Error(`depositSeal « ${sealedBy} » ne s'ouvre pas : le retirer du fichier et le refaire.`);
}

const flipped = (text, at) => {
  const bytes = unb64url(text);
  bytes[at] ^= 1;
  return b64url(bytes);
};
const nodeSealed = sealed[0][1];
const refusedSeal = (why, change = {}) => ({ why, privateKeyHex: hex(pair.secret), info: INFO, aad: sealAad(itemScope), sealed: nodeSealed, ...change });
const refusedScope = (why, change) => refusedSeal(why, { aad: sealAad({ ...itemScope, ...change }) });
const sealedPrivateKey = sealAes(categoryKey, pair.secret, secretKeyAad(scope), 1);
const refusedSecret = (why, change) => ({ why, keyHex: hex(categoryKey), aad: secretKeyAad({ ...scope, ...change }), sealed: sealedPrivateKey });
const convertedWrap = sealAes(categoryKey, dek, convertedAad(itemScope.clientItemId), 2);

const vectors = {
  _doc: "My Kernel, ajout sans code (#25158). Généré par packages/shared/scripts/generate-kernel-deposit-vectors.mjs. Octets en hex ; clés, empreintes et sceaux en base64url sans bourrage. Chaque plateforme ouvre TOUTES les entrées de `depositSeal` et refuse TOUTES celles de `refused`.",
  info: INFO,
  settingAad: SETTING_AAD,
  keyId: [pair, otherPair].map(({ publicKey, keyId }) => ({ publicKeyHex: hex(publicKey), publicKey: b64url(publicKey), keyId })),
  aad: {
    sealedPrivateKey: [scope, { ...scope, folder: 'KEPT', epoch: 12 }].map((s) => ({ ...s, text: secretKeyAad(s) })),
    depositSeal: [itemScope, { ...itemScope, folder: 'KEPT', epoch: 12 }].map((s) => ({ ...s, text: sealAad(s) })),
    convertedWrap: [{ clientItemId: itemScope.clientItemId, text: convertedAad(itemScope.clientItemId) }],
    setting: [setting, { ...setting, version: 3, mode: 'ALLOWED' }].map((s) => ({ ...s, text: settingText(s) })),
  },
  malformed: {
    vaultId: ['', '0123456789ABCDEF01234567', '0123456789abcdef0123456', '0123456789abcdef0123456|', '0123456789abcdef012345678', '0123456789abcdef01234567\n'],
    epoch: [0, -1],
    clientItemId: ['', 'a|b', 'a\n', 'x'.repeat(129)],
    keyId: ['', pair.keyId.slice(1), `${pair.keyId.slice(1)}|`, `${pair.keyId}\n`],
  },
  sealedPrivateKey: { ...scope, categoryKeyHex: hex(categoryKey), sealed: sealedPrivateKey, privateKeyHex: hex(pair.secret), publicKey: b64url(pair.publicKey) },
  depositSeal: sealed.map(([sealedBy, text]) => ({
    sealedBy, ...itemScope, privateKeyHex: hex(pair.secret), publicKey: b64url(pair.publicKey), info: INFO, aad: sealAad(itemScope), sealed: text, dekHex: hex(dek),
  })),
  convertedWrap: { clientItemId: itemScope.clientItemId, categoryKeyHex: hex(categoryKey), sealed: convertedWrap, dekHex: hex(dek) },
  settingSeal: { ...setting, masterKeyHex: hex(masterKey), sealed: sealAes(masterKey, Buffer.from(settingText(setting)), SETTING_AAD, 3), text: settingText(setting) },
  refused: {
    depositSeal: [
      refusedScope('autre coffre', { vaultId: '0123456789abcdef01234568' }),
      refusedScope('autre époque', { epoch: 4 }),
      refusedScope('autre dossier', { folder: 'VIDEO' }),
      refusedScope('autre élément', { clientItemId: 'b1c2d3e4-0002-4a5b-8c6d-0123456789ab' }),
      refusedScope('autre empreinte', { keyId: otherPair.keyId }),
      refusedSeal('autre info', { info: 'meeshy-kernel/deposit-dek/v2' }),
      refusedSeal('autre clé privée', { privateKeyHex: hex(otherPair.secret) }),
      refusedSeal('octet de type changé', { sealed: flipped(nodeSealed, 0) }),
      refusedSeal('clé encapsulée changée', { sealed: flipped(nodeSealed, 10) }),
      refusedSeal('chiffré changé', { sealed: flipped(nodeSealed, 40) }),
      refusedSeal('étiquette changée', { sealed: flipped(nodeSealed, 80) }),
    ],
    aesGcm: [
      refusedSecret('clé privée : autre coffre', { vaultId: '0123456789abcdef01234568' }),
      refusedSecret('clé privée : autre époque', { epoch: 4 }),
      refusedSecret('clé privée : autre dossier', { folder: 'VIDEO' }),
      refusedSecret('clé privée : autre empreinte', { keyId: otherPair.keyId }),
      { why: 'un dépôt converti présenté comme un ajout avec code', keyHex: hex(categoryKey), aad: `dek:${itemScope.clientItemId}:v1`, sealed: convertedWrap },
    ],
  },
  cfrg: CFRG,
};

const text = `${JSON.stringify(vectors, null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(OUT, 'utf8') !== text) {
    console.error('kernel-deposit.vectors.json a dérivé du générateur : relancer sans --check.');
    process.exit(1);
  }
  console.log('kernel-deposit.vectors.json à jour');
} else {
  writeFileSync(OUT, text);
  console.log(`écrit ${OUT}`);
}
