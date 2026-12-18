// scripts/staging/lib/libsignal.mjs
//
// L'accès à `@signalapp/libsignal-client` depuis un script autonome, et la
// fabrication d'un `PreKeySignalMessage` d'une identité IMPOSTEUR vers un
// appareil destinataire — exactement ce qu'un serveur compromis produirait.
//
// libsignal est un module ESM à binaire natif que la racine du dépôt (bun,
// install isolé) ne résout PAS : il vit dans `packages/shared/node_modules` et
// `services/gateway/node_modules`. On le localise par `require.resolve({paths})`
// puis on l'importe par URL de fichier. Même technique pour le store en mémoire
// partagé des tests de la passerelle (`libsignal-stores.mjs`), réutilisé tel
// quel — aucune primitive dupliquée.

import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const SCOPES = [join(ROOT, 'packages', 'shared', 'node_modules'), join(ROOT, 'services', 'gateway', 'node_modules')];
const STORES_MODULE = join(ROOT, 'services', 'gateway', 'src', 'services', 'e2ee', '__tests__', 'libsignal-stores.mjs');

const require = createRequire(import.meta.url);

/** Charge libsignal et le store en mémoire de référence. Lève si libsignal est introuvable. */
export async function loadLibsignal() {
  let entry;
  try {
    entry = require.resolve('@signalapp/libsignal-client', { paths: SCOPES });
  } catch {
    throw new Error(
      "@signalapp/libsignal-client introuvable. Lancez cet outil depuis la racine du dépôt, après `bun install` " +
        '(il vit dans packages/shared/node_modules et services/gateway/node_modules).',
    );
  }
  const signal = await import(pathToFileURL(entry).href);
  const { Stores } = await import(pathToFileURL(STORES_MODULE).href);
  return { signal, Stores };
}

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const bytes = (base64) => new Uint8Array(Buffer.from(base64, 'base64'));

/**
 * Une identité d'appareil IMPOSTEUR, tirée à neuf : le serveur compromis ne
 * détient pas la clé privée réelle du contact, il en fabrique une. Rend les
 * stores (la clé privée reste DANS ce processus) et le bundle PUBLIC qu'une
 * victime fetcherait — identité, pré-clé signée, Kyber de dernier recours.
 */
export function mintImposterDevice(signal, Stores, { registrationId }) {
  const identity = signal.IdentityKeyPair.generate();
  const stores = new Stores(identity, registrationId);
  const sign = (publicBytes) => identity.privateKey.sign(publicBytes);
  const now = Date.now();

  const spkPrivate = signal.PrivateKey.generate();
  const spkPublic = spkPrivate.getPublicKey().serialize();
  const spkSignature = sign(spkPublic);
  stores.signedPreKeys.set(1, signal.SignedPreKeyRecord.new(1, now, spkPrivate.getPublicKey(), spkPrivate, spkSignature));

  const kyberPair = signal.KEMKeyPair.generate();
  const kyberPublic = kyberPair.getPublicKey().serialize();
  const kyberSignature = sign(kyberPublic);
  stores.kyberPreKeys.set(1000, signal.KyberPreKeyRecord.new(1000, now, kyberPair, kyberSignature));

  return {
    stores,
    registrationId,
    identityKey: b64(identity.publicKey.serialize()),
    signedPreKey: { keyId: 1, publicKey: b64(spkPublic), signature: b64(spkSignature) },
    kyberLastResort: { keyId: 1000, publicKey: b64(kyberPublic), signature: b64(kyberSignature) },
  };
}

/**
 * Chiffre un clair depuis l'imposteur vers un appareil destinataire, à partir
 * du bundle de CE destinataire (PQXDH, X25519 + Kyber). Rend un
 * `PreKeySignalMessage` (type 3) : son ouverture par le destinataire remplace la
 * clé qu'il connaissait pour `(senderUserId, senderDeviceId)` et déclenche
 * l'alerte « la clé de sécurité a changé » (#18982).
 */
export async function encryptPreKeyMessage(signal, { senderStores, sender, recipient, bundle, plaintext }) {
  const local = signal.ProtocolAddress.new(sender.userId, sender.deviceId);
  const remote = signal.ProtocolAddress.new(recipient.userId, recipient.deviceId);
  const preKeyBundle = signal.PreKeyBundle.new(
    bundle.registrationId,
    recipient.deviceId,
    bundle.preKey ? bundle.preKey.keyId : null,
    bundle.preKey ? signal.PublicKey.deserialize(bytes(bundle.preKey.publicKey)) : null,
    bundle.signedPreKey.keyId,
    signal.PublicKey.deserialize(bytes(bundle.signedPreKey.publicKey)),
    bytes(bundle.signedPreKey.signature),
    signal.PublicKey.deserialize(bytes(bundle.identityKey)),
    bundle.kyberPreKey.keyId,
    signal.KEMPublicKey.deserialize(bytes(bundle.kyberPreKey.publicKey)),
    bytes(bundle.kyberPreKey.signature),
  );
  await signal.processPreKeyBundle(preKeyBundle, remote, local, senderStores.session, senderStores.identityStore);
  const message = await signal.signalEncrypt(plaintext, remote, local, senderStores.session, senderStores.identityStore);
  return { type: message.type(), body: b64(message.serialize()) };
}
