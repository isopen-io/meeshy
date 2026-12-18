#!/usr/bin/env node
// scripts/staging/e2ee-rotate-contact-identity.mjs
//
// OUTIL DE STAGING — joue un serveur compromis pour la recette de #18982
// (« Sur Android, le fil dit quand la clé de sécurité d'un contact change ») et
// de #24342 (« un nouvel appareil d'un contact n'est pas signalé »).
//
// Il remplace l'identité d'un appareil DÉJÀ CONNU du compte A (ou ajoute un
// appareil neuf, avec --nouvel-appareil) puis dépose vers B un
// `PreKeySignalMessage` chiffré sous cette identité. Le téléphone de B ouvre
// l'enveloppe, remplace la clé qu'il connaissait pour A, et affiche la bannière.
//
// POURQUOI IL ÉCRIT DANS MONGODB, ET NON PAR L'API PUBLIQUE
// --------------------------------------------------------
// L'API publique NE PERMET PAS de republier une identité fraîche sous un numéro
// d'appareil EXISTANT (c'est voulu, fail-closed) :
//   - `POST /e2ee/devices` exige une preuve de possession de la clé privée de
//     l'identité (`assertBinding`, E2EEDirectory.ts) ; l'imposteur l'a, c'est une
//     clé de test — mais `placeDevice`/`claimSlot` ne REMPLACE jamais une place
//     ACTIVE : une identité nouvelle prend la plus petite place LIBRE, donc un
//     NOUVEAU numéro d'appareil (freeSlot : une place active est « bloquée »).
//   - Et le relais d'enveloppes (`E2EEEnvelopeRelay.admit`) impose Sesame :
//     l'émetteur doit être un appareil lié à sa session, et l'ensemble adressé
//     doit correspondre EXACTEMENT à l'annuaire. Une identité imposteur n'y est
//     pas, donc l'injection est refusée (409 DEVICES_MISMATCH).
// Un serveur HONNÊTE ne produit donc jamais ce scénario ; seul un serveur
// compromis le fait, en écrivant directement la base. L'outil écrit dans :
//   - E2EEDevice            : republie l'identité de A.N (identityKey + pré-clés)
//                             ou insère un appareil neuf (--nouvel-appareil)
//   - E2EEOneTimePreKey     : réserve une pré-clé unique de B (findOneAndUpdate
//                             atomique sur usedAt:null), comme le ferait le bundle
//   - Message               : une ligne de message e2ee (contenu [Encrypted])
//   - MessageEnvelope       : l'enveloppe opaque adressée à l'appareil de B
// AUCUNE route ni porte nouvelle n'est ajoutée à la passerelle.
//
// Identifiants : la chaîne de connexion MongoDB est lue dans l'ENVIRONNEMENT
// (MEESHY_STAGING_MONGODB_URI, puis DATABASE_URL, puis MONGODB_URI), jamais en
// argument ni dans le dépôt.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs, assertRunnable } from './lib/args.mjs';
import { assertStagingTarget } from './lib/host-guard.mjs';
import { buildMessagePlaintext } from './lib/e2ee-content.mjs';
import { loadLibsignal, mintImposterDevice, encryptPreKeyMessage } from './lib/libsignal.mjs';

const CONTENT_PLACEHOLDER = '[Encrypted]';

function mongoUriFromEnv() {
  const uri = process.env.MEESHY_STAGING_MONGODB_URI || process.env.DATABASE_URL || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('Aucune chaîne MongoDB dans l’environnement (MEESHY_STAGING_MONGODB_URI, DATABASE_URL ou MONGODB_URI).');
  }
  return uri;
}

const dbNameOf = (uri) => {
  if (process.env.MEESHY_DB) return process.env.MEESHY_DB;
  const path = uri.replace(/^[a-z0-9+.-]+:\/\//i, '').split('/')[1];
  const name = (path ?? '').split('?')[0];
  return name && name.length > 0 ? name : 'meeshy';
};

async function openMongo(uri) {
  const { MongoClient, ObjectId } = await import('mongodb');
  const client = new MongoClient(uri);
  await client.connect();
  return { client, db: client.db(dbNameOf(uri)), ObjectId };
}

/** L'appareil actif ciblé de B : celui nommé par --appareil-de-b, sinon le premier. */
async function recipientDevice(db, ObjectId, accountB, deviceIdB) {
  const where = { userId: new ObjectId(accountB), retiredAt: null };
  if (deviceIdB !== undefined) where.deviceId = deviceIdB;
  const device = await db.collection('E2EEDevice').findOne(where, { sort: { deviceId: 1 } });
  if (!device) throw new Error(`Aucun appareil chiffré actif pour le compte B${deviceIdB ? ` (numéro ${deviceIdB})` : ''}.`);
  return device;
}

/** Réserve une pré-clé unique EC de B, atomiquement — comme le bundle du serveur. */
async function reserveOneTimePreKey(db, ObjectId, device, requesterUserId) {
  const result = await db.collection('E2EEOneTimePreKey').findOneAndUpdate(
    { userId: device.userId, deviceId: device.deviceId, registrationId: device.registrationId, kind: 'ec', usedAt: null },
    { $set: { usedAt: new Date(), usedBy: new ObjectId(requesterUserId) } },
    { sort: { keyId: 1 }, returnDocument: 'after' },
  );
  const doc = result && result.value ? result.value : result;
  return doc && doc.keyId !== undefined ? { keyId: doc.keyId, publicKey: doc.publicKey } : null;
}

const bundleOf = (device, preKey) => ({
  registrationId: device.registrationId,
  identityKey: device.identityKey,
  signedPreKey: { keyId: device.signedPreKeyId, publicKey: device.signedPreKey, signature: device.signedPreKeySignature },
  kyberPreKey: { keyId: device.kyberLastResortId, publicKey: device.kyberLastResort, signature: device.kyberLastResortSignature },
  preKey,
});

/** Le plus petit numéro d'appareil libre (1..127) pour un compte, actif ou retiré confondus. */
async function freeDeviceId(db, ObjectId, accountA) {
  const taken = new Set(
    (await db.collection('E2EEDevice').find({ userId: new ObjectId(accountA) }, { projection: { deviceId: 1 } }).toArray()).map((row) => row.deviceId),
  );
  for (let id = 1; id <= 127; id += 1) if (!taken.has(id)) return id;
  throw new Error('Aucun numéro d’appareil libre pour le compte A (1..127).');
}

async function resolveConversation(db, ObjectId, options) {
  if (options.conversationId) return new ObjectId(options.conversationId);
  const a = await db.collection('Participant').find({ userId: new ObjectId(options.accountA), isActive: true }, { projection: { conversationId: 1 } }).toArray();
  const aIds = new Set(a.map((row) => String(row.conversationId)));
  const b = await db.collection('Participant').find({ userId: new ObjectId(options.accountB), isActive: true }, { projection: { conversationId: 1 } }).toArray();
  const shared = b.map((row) => row.conversationId).filter((id) => aIds.has(String(id)));
  if (shared.length === 0) throw new Error('A et B ne partagent aucune conversation active : passez --conversation.');
  if (shared.length > 1) throw new Error(`A et B partagent ${shared.length} conversations : précisez --conversation.`);
  return shared[0];
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  const uri = mongoUriFromEnv();
  assertStagingTarget({ iAmOnStaging: options.iAmOnStaging, declaredHost: options.host, mongoUri: uri });
  assertRunnable(options);

  if (options.restore) return restore(options, uri);

  const plan = {
    action: options.newDevice ? "ajouter un appareil NEUF au compte A et écrire depuis lui (#24342)" : "republier une identité FRAÎCHE sous un appareil existant de A (#18982)",
    compteA: options.accountA,
    compteB: options.accountB,
    conversation: options.conversationId ?? '(découverte automatique)',
    appareilDeA: options.newDevice ? '(numéro neuf)' : options.deviceIdA ?? '(premier actif de A)',
    appareilDeB: options.deviceIdB ?? '(premier actif de B)',
    message: options.withMessage,
  };

  if (options.dryRun) {
    process.stdout.write(`À BLANC — rien ne sera écrit.\n${JSON.stringify(plan, null, 2)}\n`);
    return;
  }

  const { signal, Stores } = await loadLibsignal();
  const { client, db, ObjectId } = await openMongo(uri);
  try {
    await mutate({ signal, Stores, db, ObjectId, options });
  } finally {
    await client.close();
  }
}

async function mutate({ signal, Stores, db, ObjectId, options }) {
  const conversationId = await resolveConversation(db, ObjectId, options);
  const senderParticipant = await db.collection('Participant').findOne(
    { conversationId, userId: new ObjectId(options.accountA), isActive: true },
    { projection: { _id: 1 } },
  );
  if (!senderParticipant) throw new Error('Le compte A n’est pas un participant actif de cette conversation.');

  // L'appareil de A à présenter comme émetteur.
  let senderDeviceRow;
  let previousSnapshot = null;
  if (options.newDevice) {
    const deviceId = await freeDeviceId(db, ObjectId, options.accountA);
    senderDeviceRow = { deviceId, registrationId: 1 + Math.floor(Math.random() * 16000), fresh: true };
  } else {
    const where = { userId: new ObjectId(options.accountA), retiredAt: null };
    if (options.deviceIdA !== undefined) where.deviceId = options.deviceIdA;
    const existing = await db.collection('E2EEDevice').findOne(where, { sort: { deviceId: 1 } });
    if (!existing) throw new Error('Aucun appareil chiffré actif pour le compte A à usurper.');
    senderDeviceRow = { deviceId: existing.deviceId, registrationId: existing.registrationId, fresh: false, id: existing._id };
    previousSnapshot = existing; // pour --journal / --restaurer
  }

  // L'identité imposteur, tirée à neuf. Pour une republication (#18982), elle
  // garde la registrationId de la place pour simuler « même appareil, clé neuve ».
  const imposter = mintImposterDevice(signal, Stores, { registrationId: senderDeviceRow.registrationId });

  // Le bundle de B (réservation atomique d'une pré-clé unique, comme le serveur).
  const bDevice = await recipientDevice(db, ObjectId, options.accountB, options.deviceIdB);
  const preKey = await reserveOneTimePreKey(db, ObjectId, bDevice, options.accountA);
  const bundle = bundleOf(bDevice, preKey);

  // Écrit l'identité de A dans l'annuaire : republication ou appareil neuf.
  await writeDirectory(db, ObjectId, { options, conversationId, senderDeviceRow, imposter });

  // Le message chiffré de l'imposteur vers B.
  const now = Date.now();
  const clientMessageId = `cid_${randomUuidV4()}`;
  const plaintext = buildMessagePlaintext({
    text: options.text,
    language: 'fr',
    conversationId: String(conversationId),
    clientMessageId,
    sentAtMillis: now,
    authorUserId: options.accountA,
    authorDeviceId: senderDeviceRow.deviceId,
    recipients: 1,
  });
  const envelope = await encryptPreKeyMessage(signal, {
    senderStores: imposter.stores,
    sender: { userId: options.accountA, deviceId: senderDeviceRow.deviceId },
    recipient: { userId: options.accountB, deviceId: bDevice.deviceId },
    bundle,
    plaintext,
  });

  // La ligne Message (optionnelle) + l'enveloppe adressée à B.
  const messageId = new ObjectId();
  if (options.withMessage) {
    await db.collection('Message').insertOne({
      _id: messageId,
      conversationId,
      senderId: senderParticipant._id,
      content: CONTENT_PLACEHOLDER,
      originalLanguage: 'fr',
      messageType: 'text',
      messageSource: 'user',
      isEdited: false,
      isViewOnce: false,
      viewOnceCount: 0,
      isBlurred: false,
      clientMessageId,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });
  }
  await db.collection('MessageEnvelope').insertOne({
    messageId,
    conversationId,
    recipientUserId: new ObjectId(options.accountB),
    recipientDeviceId: bDevice.deviceId,
    recipientRegistrationId: bDevice.registrationId,
    senderUserId: new ObjectId(options.accountA),
    senderDeviceId: senderDeviceRow.deviceId,
    type: envelope.type === 2 ? 2 : 3,
    body: envelope.body,
    createdAt: new Date(now),
  });

  if (options.journal && previousSnapshot) {
    writeFileSync(options.journal, JSON.stringify({ kind: 'E2EEDevice', document: previousSnapshot }, bsonReplacer, 2));
  }

  process.stdout.write(
    [
      options.newDevice ? "APPAREIL NEUF ajouté et message déposé (#24342)." : "IDENTITÉ republiée et message déposé (#18982).",
      `  conversation     : ${conversationId}`,
      `  A.appareil        : ${senderDeviceRow.deviceId} (registrationId ${senderDeviceRow.registrationId})`,
      `  nouvelle identité : ${imposter.identityKey}`,
      `  B.appareil        : ${bDevice.deviceId} (registrationId ${bDevice.registrationId})`,
      `  enveloppe (type)  : ${envelope.type}`,
      `  message           : ${options.withMessage ? messageId : '(omis)'}`,
      previousSnapshot && options.journal ? `  journal de restauration : ${options.journal}` : '',
      '',
      options.newDevice
        ? 'Sur le téléphone de B : AUCUNE bannière attendue aujourd’hui — c’est le constat de #24342 (rien ne signale un appareil neuf).'
        : 'Sur le téléphone de B : le fil doit afficher « La clé de sécurité de A a changé ».',
    ].filter(Boolean).join('\n') + '\n',
  );
}

async function writeDirectory(db, ObjectId, { options, conversationId: _conversationId, senderDeviceRow, imposter }) {
  const keyFields = {
    identityKey: imposter.identityKey,
    signedPreKeyId: imposter.signedPreKey.keyId,
    signedPreKey: imposter.signedPreKey.publicKey,
    signedPreKeySignature: imposter.signedPreKey.signature,
    kyberLastResortId: imposter.kyberLastResort.keyId,
    kyberLastResort: imposter.kyberLastResort.publicKey,
    kyberLastResortSignature: imposter.kyberLastResort.signature,
    signedPreKeyRotatedAt: new Date(),
  };
  if (senderDeviceRow.fresh) {
    await db.collection('E2EEDevice').insertOne({
      userId: new ObjectId(options.accountA),
      deviceId: senderDeviceRow.deviceId,
      registrationId: senderDeviceRow.registrationId,
      ...keyFields,
      // Une session bidon : cet appareil n'a pas de vraie session, mais l'annuaire
      // exige le champ. Il n'est jamais lu pour servir une enveloppe À B.
      sessionId: new ObjectId(),
      platform: 'android',
      label: 'staging-imposter',
      capabilities: [],
      pushTokenId: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
      retiredAt: null,
    });
  } else {
    await db.collection('E2EEDevice').updateOne({ _id: senderDeviceRow.id }, { $set: keyFields });
  }
}

async function restore(options, uri) {
  const payload = JSON.parse(readFileSync(options.journal, 'utf8'), bsonReviver);
  if (payload.kind !== 'E2EEDevice' || !payload.document || !payload.document._id) {
    throw new Error('Journal de restauration invalide.');
  }
  const { client, db } = await openMongo(uri);
  try {
    await db.collection('E2EEDevice').replaceOne({ _id: payload.document._id }, payload.document);
    process.stdout.write(`Appareil ${payload.document.deviceId} du compte restauré depuis ${options.journal}.\n`);
  } finally {
    await client.close();
  }
}

// --- sérialisation du journal : ObjectId <-> {$oid}, Date <-> {$date} ---------
function bsonReplacer(_key, value) {
  if (value && typeof value === 'object' && value._bsontype === 'ObjectId') return { $oid: value.toString() };
  if (value instanceof Date) return { $date: value.toISOString() };
  return value;
}
let OID = null;
function bsonReviver(_key, value) {
  if (value && typeof value === 'object' && typeof value.$oid === 'string') {
    if (!OID) throw new Error('mongodb non chargé pour la restauration.');
    return new OID(value.$oid);
  }
  if (value && typeof value === 'object' && typeof value.$date === 'string') return new Date(value.$date);
  return value;
}

function randomUuidV4() {
  const { randomUUID } = globalThis.crypto ?? {};
  if (randomUUID) return globalThis.crypto.randomUUID();
  // Repli : jamais atteint sous Node 22.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// `restore` a besoin du constructeur ObjectId dans le reviver : on l'injecte.
async function main() {
  const { ObjectId } = await import('mongodb').catch(() => ({ ObjectId: null }));
  OID = ObjectId;
  await run();
}

main().catch((error) => {
  process.stderr.write(`${error.message ?? error}\n`);
  process.exitCode = 1;
});
