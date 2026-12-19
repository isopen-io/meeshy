// scripts/staging/__tests__/e2ee-rotate-contact-identity.test.mjs
//
// Témoins de l'outil de staging #18982 / #24342. Tourne sous `node --test`
// (libsignal est un module ESM natif que Jest ne charge pas ; ce banc tourne
// dans un vrai processus Node, comme les autres bancs libsignal du dépôt).
//
// CI : ajouté à `.github/workflows/ci.yml`, job « quality », à côté de
// `check-lockfile-alignment.test.mjs` et `apt-install.test.mjs`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { assertStagingTarget, hostOf } from '../lib/host-guard.mjs';
import { parseArgs, assertRunnable } from '../lib/args.mjs';
import { canonicalContentJson, buildMessagePlaintext, paddedLength } from '../lib/e2ee-content.mjs';
import { loadLibsignal, mintImposterDevice, encryptPreKeyMessage } from '../lib/libsignal.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

// ── GARDE D'HÔTE (fail-closed) ───────────────────────────────────────────────

test('la garde refuse sans le drapeau --je-suis-sur-staging', () => {
  assert.throws(() => assertStagingTarget({ iAmOnStaging: false, declaredHost: 'staging.meeshy.me' }), /je-suis-sur-staging/);
});

test('la garde refuse un hôte de production, drapeau posé ou non', () => {
  assert.throws(() => assertStagingTarget({ iAmOnStaging: true, declaredHost: 'gate.meeshy.me' }), /PRODUCTION/);
  assert.throws(() => assertStagingTarget({ iAmOnStaging: true, declaredHost: 'meeshy.me' }), /PRODUCTION/);
});

test('la garde refuse un hôte qui n’est ni staging ni local', () => {
  assert.throws(() => assertStagingTarget({ iAmOnStaging: true, declaredHost: 'example.com' }), /pas un hôte de staging/);
});

test('la garde refuse une base MongoDB de production même sous un --hote localhost', () => {
  assert.throws(
    () => assertStagingTarget({ iAmOnStaging: true, declaredHost: 'localhost', mongoUri: 'mongodb://user:pw@gate.meeshy.me:27017/meeshy' }),
    /PRODUCTION/,
  );
});

test('la garde accepte staging.meeshy.me et localhost', () => {
  assert.deepEqual(assertStagingTarget({ iAmOnStaging: true, declaredHost: 'staging.meeshy.me', mongoUri: 'mongodb://mongo:27017/meeshy' }), {
    declaredHost: 'staging.meeshy.me',
    mongoHost: 'mongo',
  });
  assert.equal(assertStagingTarget({ iAmOnStaging: true, declaredHost: '127.0.0.1' }).declaredHost, '127.0.0.1');
});

test('hostOf extrait le premier hôte d’une URI Mongo avec créances et jeu de réplicas', () => {
  assert.equal(hostOf('mongodb://u:p@gate.meeshy.me:27017,backup.meeshy.me:27017/meeshy?replicaSet=rs0'), 'gate.meeshy.me');
  assert.equal(hostOf('mongodb+srv://u:p@cluster.staging.meeshy.me/meeshy'), 'cluster.staging.meeshy.me');
  assert.equal(hostOf(''), null);
});

// ── ANALYSE DES ARGUMENTS ────────────────────────────────────────────────────

test('parseArgs lit les drapeaux et valeurs, et impose 1..127 au numéro d’appareil', () => {
  const options = parseArgs(['--je-suis-sur-staging', '--hote', 'staging.meeshy.me', '--compte-a', 'a'.repeat(24), '--compte-b', 'b'.repeat(24), '--appareil-de-b', '3']);
  assert.equal(options.iAmOnStaging, true);
  assert.equal(options.host, 'staging.meeshy.me');
  assert.equal(options.deviceIdB, 3);
  assert.equal(options.withMessage, true);
  assert.throws(() => parseArgs(['--appareil-de-b', '0']), /entre 1 et 127/);
  assert.throws(() => parseArgs(['--appareil-de-b', '200']), /entre 1 et 127/);
});

test('parseArgs refuse un argument inconnu et une valeur manquante', () => {
  assert.throws(() => parseArgs(['--inconnu']), /Argument inconnu/);
  assert.throws(() => parseArgs(['--hote']), /Valeur manquante/);
  assert.throws(() => parseArgs(['--hote', '--compte-a']), /Valeur manquante/);
});

test('parseArgs refuse --nouvel-appareil combiné à --appareil-de-a, et --restaurer sans --journal', () => {
  assert.throws(() => parseArgs(['--nouvel-appareil', '--appareil-de-a', '2']), /ne combinez pas/);
  assert.throws(() => parseArgs(['--restaurer']), /--journal/);
});

test('assertRunnable exige des ObjectId pour les comptes et la conversation', () => {
  assert.throws(() => assertRunnable(parseArgs(['--compte-a', 'trop-court'])), /ObjectId|manquants/);
  assert.doesNotThrow(() => assertRunnable(parseArgs(['--compte-a', 'a'.repeat(24), '--compte-b', 'b'.repeat(24)])));
  // --restaurer n'exige aucun compte.
  assert.doesNotThrow(() => assertRunnable(parseArgs(['--restaurer', '--journal', '/tmp/x.json'])));
});

// ── ENCODAGE DU CONTENU, ancré sur le vecteur partagé ────────────────────────

test('canonicalContentJson et le remplissage reproduisent le vecteur partagé E2EEContent v1', () => {
  const vectors = JSON.parse(readFileSync(join(ROOT, 'packages', 'shared', 'fixtures', 'e2ee-content', 'content.vectors.json'), 'utf8'));
  const reference = vectors.cases.find((c) => c.name === 'ios-reference');
  assert.ok(reference, 'cas ios-reference présent dans le vecteur partagé');

  assert.equal(canonicalContentJson(reference.object), reference.canonicalJson);

  const padded = buildMessagePlaintext({
    text: reference.object.text,
    language: reference.object.language,
    conversationId: reference.object.conversationId,
    clientMessageId: reference.object.clientMessageId,
    sentAtMillis: reference.object.sentAt,
    authorUserId: reference.object.authorUserId,
    authorDeviceId: reference.object.authorDeviceId,
    recipients: reference.padded.recipients,
  });
  assert.equal(Buffer.from(padded).toString('base64'), reference.padded.base64);
  assert.equal(padded.length, reference.padded.length);
  assert.equal(paddedLength(reference.canonicalLength, 1), reference.padded.length);
});

// ── TÉMOIN BOUT EN BOUT : le remplacement produit « identité remplacée » ──────
//
// Sans réseau ni base : un store « B » connaît A.N sous une clé, reçoit le
// PreKeySignalMessage que l'outil produit sous une identité FRAÎCHE, et son
// `saveIdentity` rend `ReplacedExisting` — le signal exact sur lequel
// `MeeshySignalProtocolStore.saveIdentity` (Android) grave la trace et la bannière.

async function freshBundle(signal, Stores, registrationId) {
  const minted = mintImposterDevice(signal, Stores, { registrationId });
  return {
    stores: minted.stores,
    bundle: {
      registrationId: minted.registrationId,
      identityKey: minted.identityKey,
      signedPreKey: minted.signedPreKey,
      kyberPreKey: minted.kyberLastResort,
      preKey: null, // PQXDH Kyber seul : aucune pré-clé EC à pré-garnir côté B.
    },
  };
}

async function decryptOnB(signal, bStores, sender, recipient, envelope) {
  const remote = signal.ProtocolAddress.new(sender.userId, sender.deviceId);
  const local = signal.ProtocolAddress.new(recipient.userId, recipient.deviceId);
  const changes = [];
  const original = bStores.identityStore.saveIdentity.bind(bStores.identityStore);
  bStores.identityStore.saveIdentity = async (address, key) => {
    const change = await original(address, key);
    changes.push({ address: address.toString(), change });
    return change;
  };
  const plain = await signal.signalDecryptPreKey(
    signal.PreKeySignalMessage.deserialize(new Uint8Array(Buffer.from(envelope.body, 'base64'))),
    remote,
    local,
    bStores.session,
    bStores.identityStore,
    bStores.preKeyStore,
    bStores.signedPreKeyStore,
    bStores.kyberStore,
  );
  bStores.identityStore.saveIdentity = original;
  return { plaintext: plain, changes };
}

test('un PreKeySignalMessage sous une identité fraîche remplace la clé que B connaissait pour A.N', async () => {
  const { signal, Stores } = await loadLibsignal();
  const A = { userId: 'a'.repeat(24), deviceId: 3 };
  const B = { userId: 'b'.repeat(24), deviceId: 1 };

  // B, son bundle, et son store de déchiffrement.
  const b = await freshBundle(signal, Stores, 4242);

  // 1) Première identité de A.N : B l'apprend (NewOrUnchanged).
  const first = mintImposterDevice(signal, Stores, { registrationId: 100 });
  const envelope1 = await encryptPreKeyMessage(signal, {
    senderStores: first.stores,
    sender: A,
    recipient: B,
    bundle: b.bundle,
    plaintext: new TextEncoder().encode('{"v":1,"sentAt":1}'),
  });
  const r1 = await decryptOnB(signal, b.stores, A, B, envelope1);
  assert.deepEqual(
    r1.changes.map((c) => c.change),
    [signal.IdentityChange.NewOrUnchanged],
    'la première clé de A.N n’est pas un changement',
  );

  // 2) Le serveur compromis republie une identité FRAÎCHE sous A.N et réécrit.
  const imposter = mintImposterDevice(signal, Stores, { registrationId: 100 });
  assert.notEqual(imposter.identityKey, first.identityKey, 'identité imposteur bien distincte');
  const envelope2 = await encryptPreKeyMessage(signal, {
    senderStores: imposter.stores,
    sender: A,
    recipient: B,
    bundle: b.bundle,
    plaintext: buildMessagePlaintext({
      text: 'coucou',
      language: 'fr',
      conversationId: 'c'.repeat(24),
      clientMessageId: 'cid_00000000-0000-4000-8000-000000000000',
      sentAtMillis: 2,
      authorUserId: A.userId,
      authorDeviceId: A.deviceId,
      recipients: 1,
    }),
  });
  const r2 = await decryptOnB(signal, b.stores, A, B, envelope2);

  assert.ok(
    r2.changes.some((c) => c.change === signal.IdentityChange.ReplacedExisting),
    'B signale « identité remplacée » pour A.N — la bannière #18982 part de ce verdict',
  );
});
