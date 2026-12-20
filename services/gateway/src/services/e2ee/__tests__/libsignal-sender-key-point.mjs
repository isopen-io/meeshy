/**
 * Scelle des points de position avec les Sender Keys de la VRAIE libsignal
 * (#24660) : le clair est rempli au palier de 512 octets, comme le fera le
 * client du lot 3. Rend les corps base64 et un clair non rempli scellé, pour
 * que le témoin confronte la forme admise par la passerelle à ce que la
 * bibliothèque produit.
 */
import { randomUUID } from 'crypto';
import * as S from '@signalapp/libsignal-client';

class MemorySenderKeyStore extends S.SenderKeyStore {
  #records = new Map();
  async saveSenderKey(sender, distributionId, record) {
    this.#records.set(`${sender.toString()}:${distributionId}`, record);
  }
  async getSenderKey(sender, distributionId) {
    return this.#records.get(`${sender.toString()}:${distributionId}`) ?? null;
  }
}

const sender = S.ProtocolAddress.new('a1a1a1a1a1a1a1a1a1a1a1a1', 1);
const store = new MemorySenderKeyStore();
const distributionId = randomUUID();
await S.SenderKeyDistributionMessage.create(sender, distributionId, store);
const seal = async (clear) => Buffer.from((await S.groupEncrypt(sender, distributionId, store, clear)).serialize()).toString('base64');

const padded = [];
for (let index = 0; index < 200; index += 1) {
  padded.push(await seal(Buffer.from(JSON.stringify({ lat: 48.85 + index / 1000, lng: 2.35 }).padEnd(512, ' '))));
}
const unpadded = await seal(Buffer.from(JSON.stringify({ lat: 48.85, lng: 2.35 })));
process.stdout.write(JSON.stringify({ padded, unpadded }));
