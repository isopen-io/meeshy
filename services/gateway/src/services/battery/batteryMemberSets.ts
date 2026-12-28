/**
 * LES ENSEMBLES RELUS PAR LES BALAYAGES (SOS, batterie, joignabilité, inactivité…), dans Redis — et, pendant une panne
 * de Redis, dans le processus : l'inscription d'un SOS n'échoue jamais pour une panne de cache. Au retour de Redis, la
 * lecture suivante lui rend les membres gardés. Un retrait manqué ne coûte rien : le balayage écarte lui-même un membre
 * dont l'état a disparu.
 */
import { enhancedLogger } from '../../utils/logger-enhanced';

export type SetClient = {
  sadd(key: string, ...members: string[]): Promise<unknown>;
  srem(key: string, member: string): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
};

export type MemberSets = {
  readonly addMember: (key: string, member: string) => Promise<void>;
  readonly removeMember: (key: string, member: string) => Promise<void>;
  readonly members: (key: string) => Promise<readonly string[]>;
};

const logger = enhancedLogger.child({ module: 'BatteryMemberSets' });

export function memberSetsOf(native: () => SetClient | null): MemberSets {
  const local = new Map<string, ReadonlySet<string>>();
  const held = (key: string): readonly string[] => [...(local.get(key) ?? [])];
  const hold = (key: string, members: readonly string[]): void => {
    if (members.length === 0) local.delete(key);
    else local.set(key, new Set(members));
  };
  const viaRedis = async <T>(run: (client: SetClient) => Promise<T>, otherwise: () => T): Promise<T> => {
    const client = native();
    if (client === null) return otherwise();
    try {
      return await run(client);
    } catch (error) {
      logger.warn('Redis unavailable, watched set kept in the process', { error: error instanceof Error ? error.message : 'unknown' });
      return otherwise();
    }
  };
  return {
    addMember: (key, member) =>
      viaRedis(async (client) => void (await client.sadd(key, member)), () => hold(key, [...held(key), member])),
    removeMember: (key, member) => {
      hold(key, held(key).filter((one) => one !== member));
      return viaRedis(async (client) => void (await client.srem(key, member)), () => undefined);
    },
    members: (key) =>
      viaRedis(async (client) => {
        const waiting = held(key);
        if (waiting.length > 0) {
          await client.sadd(key, ...waiting);
          hold(key, held(key).filter((one) => !waiting.includes(one)));
        }
        return client.smembers(key);
      }, () => held(key)),
  };
}
