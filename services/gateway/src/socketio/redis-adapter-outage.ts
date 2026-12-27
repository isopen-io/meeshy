/**
 * REDIS MUET : le relais entre passerelles ne fait attendre personne et ne
 * retient qu'un volume borné (#26468).
 *
 * `@socket.io/redis-adapter` publie sans attendre et compte les passerelles
 * (`PUBSUB NUMSUB`) avant toute lecture de salle. Sur un Redis suspendu, le
 * compte n'arrivait jamais et chaque diffusion restait en mémoire.
 *
 *  - Le compte a une échéance. Un seul compte est en vol par canal, et son
 *    échéance court depuis son départ : la panne se paie une fois, pas à chaque
 *    appel.
 *  - Sans réponse, la passerelle ne se dit seule que si le dernier compte,
 *    récent, l'a trouvée seule. Sinon la lecture échoue : ce nœud n'est pas la
 *    grappe, et l'appelant doit le savoir.
 *  - Les diffusions en attente ont un plafond : une pause courte ne perd rien,
 *    une panne longue ne remplit pas la mémoire. Les ordres (sortir d'une salle,
 *    couper une session) gardent une réserve à eux.
 */
import { withTimeout } from '../utils/with-timeout';

export const INSTANCE_COUNT_DEADLINE_MS = 1_000;
export const MAX_WAITING_BROADCAST_BYTES = 8 * 1024 * 1024;
const ORDER_RESERVE_BYTES = 4 * 1024 * 1024;
const COMMAND_OVERHEAD_BYTES = 512;
const COUNT_TRUST_MS = 5 * 60_000;
const BROADCAST_CHANNEL_PREFIX = 'socket.io#';

type Reply = readonly unknown[];
type ReplyCallback = (error: Error | null, reply?: Reply) => void;

/** Ce que l'adaptateur demande au client de publication. */
export type RelayClient = {
  publish(channel: string, payload: string | Buffer): Promise<number>;
  call(command: string, args: readonly string[]): Promise<unknown>;
};

export type RelayCommands = {
  publish(channel: string, payload: string | Buffer): Promise<number>;
  send_command(command: string, args: readonly string[], callback: ReplyCallback): void;
};

type RelayLogger = { warn(message: string, context?: object): void; error(message: string, context?: object): void };

const instancesIn = (reply: Reply): number => Number.parseInt(String(reply[1]), 10);

function boundedPublish(client: RelayClient, logger: RelayLogger): RelayCommands['publish'] {
  let waitingBytes = 0;
  let dropped = 0;

  const release = (cost: number): void => {
    waitingBytes -= cost;
    if (dropped === 0 || waitingBytes > MAX_WAITING_BROADCAST_BYTES / 2) return;
    logger.warn('Socket.IO Redis relay is back: broadcasts were not relayed to other instances', { dropped });
    dropped = 0;
  };

  return async (channel, payload) => {
    const cost = payload.length + COMMAND_OVERHEAD_BYTES;
    const limit = MAX_WAITING_BROADCAST_BYTES + (channel.startsWith(BROADCAST_CHANNEL_PREFIX) ? 0 : ORDER_RESERVE_BYTES);
    if (waitingBytes + cost > limit) {
      if (dropped === 0) logger.error('Redis does not answer: broadcasts stay on this instance until it is back', { waitingBytes });
      dropped += 1;
      return 0;
    }
    waitingBytes += cost;
    try {
      return await client.publish(channel, payload);
    } finally {
      release(cost);
    }
  };
}

function boundedInstanceCount(client: RelayClient, now: () => number): (args: readonly string[]) => Promise<Reply> {
  const asked = new Map<string, { readonly at: number; readonly reply: Promise<Reply> }>();
  const answered = new Map<string, { readonly at: number; readonly reply: Reply }>();

  const ask = (key: string, args: readonly string[]) => {
    const reply = client.call('PUBSUB', args).then((raw) => {
      const answer = raw as Reply;
      answered.set(key, { at: now(), reply: answer });
      return answer;
    });
    const question = { at: now(), reply };
    asked.set(key, question);
    const done = () => { asked.delete(key); };
    reply.then(done, done);
    return question;
  };

  return async (args) => {
    const key = args.join(' ');
    const question = asked.get(key) ?? ask(key, args);
    try {
      return await withTimeout(
        question.reply,
        Math.max(0, question.at + INSTANCE_COUNT_DEADLINE_MS - now()),
        `Redis did not count the gateway instances within ${INSTANCE_COUNT_DEADLINE_MS} ms`
      );
    } catch (error) {
      const last = answered.get(key);
      const provenAlone = last !== undefined && instancesIn(last.reply) <= 1 && question.at - last.at <= COUNT_TRUST_MS;
      if (provenAlone) return last.reply;
      throw error;
    }
  };
}

export function outageSafeCommands(client: RelayClient, logger: RelayLogger, now: () => number = Date.now): RelayCommands {
  const countInstances = boundedInstanceCount(client, now);
  return {
    publish: boundedPublish(client, logger),
    send_command: (command, args, callback) => {
      const reply = command === 'PUBSUB' ? countInstances(args) : client.call(command, args).then((raw) => raw as Reply);
      reply.then((value) => callback(null, value), (error: Error) => callback(error));
    },
  };
}
