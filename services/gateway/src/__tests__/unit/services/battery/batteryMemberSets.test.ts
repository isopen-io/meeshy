/**
 * LES ENSEMBLES SURVEILLÉS PENDANT UNE PANNE DE REDIS (#26472) — un SOS, une chute ou une batterie s'inscrit dans
 * l'ensemble que le balayage relit. Une panne de Redis ne fait échouer ni l'inscription ni la lecture : le processus
 * garde ses membres, et les rend à Redis à son retour.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { memberSetsOf, type SetClient } from '../../../../services/battery/batteryMemberSets';

const redisQuiTombe = () => {
  const sets = new Map<string, Set<string>>();
  let enPanne = false;
  const ou = async <T>(run: () => T): Promise<T> => {
    if (enPanne) throw new Error("Stream isn't writeable and enableOfflineQueue options is false");
    return run();
  };
  const client: SetClient = {
    sadd: (key, ...members) => ou(() => {
      sets.set(key, new Set([...(sets.get(key) ?? []), ...members]));
      return members.length;
    }),
    srem: (key, member) => ou(() => sets.get(key)?.delete(member)),
    smembers: (key) => ou(() => [...(sets.get(key) ?? [])]),
  };
  return { client, sets, panne: (oui: boolean) => { enPanne = oui; } };
};

describe('un ensemble surveillé traverse une panne de Redis', () => {
  it('inscrit pendant la panne, le membre est relu tout de suite, puis rendu à Redis à son retour', async () => {
    const redis = redisQuiTombe();
    const ensembles = memberSetsOf(() => redis.client);
    await ensembles.addMember('sos:active', 'avant');
    redis.panne(true);
    await ensembles.addMember('sos:active', 'pendant');
    expect(await ensembles.members('sos:active')).toEqual(['pendant']);
    redis.panne(false);
    expect([...(await ensembles.members('sos:active'))].sort()).toEqual(['avant', 'pendant']);
    expect([...redis.sets.get('sos:active')!].sort()).toEqual(['avant', 'pendant']);
  });

  it('retiré, le membre ne revient pas, que Redis réponde ou non', async () => {
    const redis = redisQuiTombe();
    const ensembles = memberSetsOf(() => redis.client);
    redis.panne(true);
    await ensembles.addMember('sos:active', 'a');
    await ensembles.removeMember('sos:active', 'a');
    redis.panne(false);
    expect(await ensembles.members('sos:active')).toEqual([]);
  });

  it('sans Redis du tout, l’ensemble vit dans le processus', async () => {
    const ensembles = memberSetsOf(() => null);
    await ensembles.addMember('k', 'a');
    await ensembles.addMember('k', 'b');
    await ensembles.removeMember('k', 'a');
    expect(await ensembles.members('k')).toEqual(['b']);
  });

  it('un membre retiré par une autre passerelle après son retour à Redis ne revient pas', async () => {
    const redis = redisQuiTombe();
    const ensembles = memberSetsOf(() => redis.client);
    redis.panne(true);
    await ensembles.addMember('k', 'a');
    redis.panne(false);
    expect(await ensembles.members('k')).toEqual(['a']);
    await redis.client.srem('k', 'a');
    expect(await ensembles.members('k')).toEqual([]);
  });
});
