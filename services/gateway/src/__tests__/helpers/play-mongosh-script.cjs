/**
 * Joue un script MONGOSH sur un MongoDB réel, sans `mongosh` : la CI n'installe que `mongod`.
 *
 *   node play-mongosh-script.cjs <url> <script.mongodb.js>     (APPLY=1, DRY_RUN=1 par l'environnement)
 *
 * Un script mongosh est SYNCHRONE (`db.X.find().toArray()`), le pilote ne l'est pas : le pilote vit dans un fil, et
 * chaque appel attend sa réponse. Un processus à part, car sous jest la poignée de main du pilote est refusée.
 * Un verbe absent d'ici tombe en erreur : il s'ajoute, il ne se devine pas.
 */
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData } = require('node:worker_threads');
const { readFileSync, writeSync } = require('node:fs');
const vm = require('node:vm');
const { MongoClient, BSON } = require('mongodb');

const PATIENCE_MS = 60_000;
const encode = (value) => BSON.EJSON.stringify(value, { relaxed: false });
const decode = (text) => BSON.EJSON.parse(text);

const serve = async ({ url, port, signal }) => {
  const client = new MongoClient(url);
  port.on('message', async (text) => {
    const answer = await client
      .db()
      .command(decode(text))
      .then((result) => encode({ result }), (error) => encode({ error: error.message }));
    port.postMessage(answer);
    Atomics.store(signal, 0, 1);
    Atomics.notify(signal, 0);
  });
};

const play = (url, script) => {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const { port1, port2 } = new MessageChannel();
  new Worker(__filename, { workerData: { url, port: port2, signal }, transferList: [port2] });

  const command = (request) => {
    Atomics.store(signal, 0, 0);
    port1.postMessage(encode(request));
    if (Atomics.wait(signal, 0, 0, PATIENCE_MS) === 'timed-out') throw new Error(`sans réponse en ${PATIENCE_MS} ms`);
    const { result, error } = decode(receiveMessageOnPort(port1).message);
    if (error) throw new Error(error);
    return result;
  };
  const wholeBatch = ({ cursor }) => {
    if (String(cursor.id) !== '0') throw new Error('plus d’une page : ce lecteur n’en lit qu’une');
    return cursor.firstBatch;
  };

  const collection = (name) => ({
    find: (filter = {}) => ({ toArray: () => wholeBatch(command({ find: name, filter, batchSize: 1000 })) }),
    findOne: (filter = {}) => wholeBatch(command({ find: name, filter, limit: 1, singleBatch: true }))[0] ?? null,
    aggregate: (pipeline) => ({ toArray: () => wholeBatch(command({ aggregate: name, pipeline, cursor: { batchSize: 1000 } })) }),
    deleteOne: (filter) => ({ deletedCount: command({ delete: name, deletes: [{ q: filter, limit: 1 }] }).n }),
    getIndexes: () => wholeBatch(command({ listIndexes: name })),
    createIndex: (key, options) => command({ createIndexes: name, indexes: [{ key, ...options }] }) && options.name,
    dropIndex: (index) => command({ dropIndexes: name, index }),
  });

  vm.runInNewContext(readFileSync(script, 'utf8'), {
    db: {
      getCollectionNames: () => wholeBatch(command({ listCollections: 1, nameOnly: true })).map(({ name }) => name),
      getCollection: collection,
    },
    process: { env: process.env },
    print: (line) => writeSync(1, `${line}\n`),
    quit: (code) => process.exit(code),
  }, { filename: script });
  process.exit(0);
};

if (isMainThread) play(process.argv[2], process.argv[3]);
else serve(workerData);
