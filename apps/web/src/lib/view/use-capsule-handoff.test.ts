import { describe, expect, test } from 'bun:test';

import { ARRIVAL_MOTION_MS } from './arrival-motion';
import { nextCapsuleHandoff } from './use-capsule-handoff';

const at = (carrier: string | null) => ({ carrier, held: null });

describe('le (+) passe au message qui arrive', () => {
  test('un message reçu en temps réel : l’ancien porteur s’efface, le nouveau paraît', () => {
    const { held } = nextCapsuleHandoff(at('m1'), { carrier: 'm2', arrivingKey: 'm2', now: 1000 });
    expect([...(held?.motion.vanishing ?? [])]).toEqual(['m1']);
    expect([...(held?.motion.appearing ?? [])]).toEqual(['m2']);
    expect(held?.until).toBe(1000 + ARRIVAL_MOTION_MS);
  });

  test('sans arrivée en temps réel, le (+) change de place sans mouvement', () => {
    expect(nextCapsuleHandoff(at('m1'), { carrier: 'm2', arrivingKey: null, now: 0 }).held).toBeNull();
  });

  test('le premier message reçu, ou le dernier retiré : aucun passage', () => {
    expect(nextCapsuleHandoff(at(null), { carrier: 'm1', arrivingKey: 'm1', now: 0 }).held).toBeNull();
    expect(nextCapsuleHandoff(at('m1'), { carrier: null, arrivingKey: null, now: 0 }).held).toBeNull();
  });

  test('mon envoi ne déplace pas le (+) : le passage en cours continue', () => {
    const moving = nextCapsuleHandoff(at('m1'), { carrier: 'm2', arrivingKey: 'm2', now: 0 });
    expect(nextCapsuleHandoff(moving, { carrier: 'm2', arrivingKey: 'mine', now: 100 })).toBe(moving);
  });
});
