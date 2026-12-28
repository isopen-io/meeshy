/** La VRAIE libsignal, dans son propre processus : `jest.setup.js` la remplace par un double. Une opération par appel, en JSON. */
import { readFileSync } from 'node:fs';
import { PrivateKey, PublicKey } from '@signalapp/libsignal-client';

const text = (bytes) => Buffer.from(bytes).toString('base64url');
const bytes = (value) => Buffer.from(value, 'base64url');

const operations = {
  generate: () => {
    const secret = PrivateKey.generate();
    return { secret: text(secret.serialize()), publicKey: text(secret.getPublicKey().serialize()) };
  },
  seal: ({ publicKey, plain, info, aad }) => ({ sealed: text(PublicKey.deserialize(bytes(publicKey)).seal(bytes(plain), info, Buffer.from(aad))) }),
  open: ({ secret, sealed, info, aad }) => ({ plain: text(PrivateKey.deserialize(bytes(secret)).open(bytes(sealed), info, Buffer.from(aad))) }),
};

const { operation, ...input } = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(operations[operation](input)));
