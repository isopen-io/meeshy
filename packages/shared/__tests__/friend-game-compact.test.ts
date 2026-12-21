/**
 * LE JEU D'UN AMI, EN COMPACT (#22743) — le contrat du bloc `game` que la liste d'amis sert par ami sur
 * `include=game`. Les trois clients le décodent ; la passerelle le confronte à sa réponse sérialisée.
 */
import { describe, expect, it } from 'vitest';
import { friendGameCompactSchema, gameStandingSchema, type FriendGameCompact } from '../types/game';
import { GLORY_RANKS } from '../utils/game/glory';
import { LEVEL_TIER_KEYS, levelTierKey } from '../utils/game/levels';

const AMI: FriendGameCompact = { level: 14, tier: levelTierKey(14), rank: 'voix', division: 2, mythicSeat: null };
const MYTHE: FriendGameCompact = { level: 240, tier: levelTierKey(240), rank: 'mythe', division: null, mythicSeat: { number: 7, edition: 1 }, glory: 1_450_000 };

describe('le bloc de jeu compact d’un ami', () => {
  it('accepte le jeu d’un Ami sans sa Gloire, et celui d’un Proche du Mythe avec elle', () => {
    expect(friendGameCompactSchema.parse(AMI)).toEqual(AMI);
    expect(friendGameCompactSchema.parse(MYTHE)).toEqual(MYTHE);
  });

  it('porte le niveau de l’échelle ouverte : au-delà de 100, avec l’un des vingt paliers', () => {
    expect(friendGameCompactSchema.safeParse({ ...AMI, level: 1000, tier: LEVEL_TIER_KEYS[LEVEL_TIER_KEYS.length - 1] }).success).toBe(true);
    expect(friendGameCompactSchema.safeParse({ ...AMI, level: 0 }).success).toBe(false);
    expect(friendGameCompactSchema.safeParse({ ...AMI, tier: 'inconnu' }).success).toBe(false);
  });

  it('connaît les dix rangs de Gloire et le Mythe', () => {
    for (const rank of [...GLORY_RANKS.map((r) => r.key), 'mythe']) {
      expect(friendGameCompactSchema.safeParse({ ...AMI, rank }).success).toBe(true);
    }
    expect(friendGameCompactSchema.safeParse({ ...AMI, rank: 'roi' }).success).toBe(false);
  });

  it('lit la division de V (5) à I (1), nulle pour le Mythe — jamais absente', () => {
    for (const division of [5, 4, 3, 2, 1, null]) expect(friendGameCompactSchema.safeParse({ ...AMI, division }).success).toBe(true);
    for (const division of [0, 6, 1.5]) expect(friendGameCompactSchema.safeParse({ ...AMI, division }).success).toBe(false);
    const { division: _division, ...sansDivision } = AMI;
    expect(friendGameCompactSchema.safeParse(sansDivision).success).toBe(false);
  });

  it('exige la place du Mythe, nulle hors du Mythe', () => {
    const { mythicSeat: _mythicSeat, ...sansPlace } = AMI;
    expect(friendGameCompactSchema.safeParse(sansPlace).success).toBe(false);
    expect(friendGameCompactSchema.safeParse({ ...AMI, mythicSeat: { number: 7 } }).success).toBe(false);
  });

  it('refuse une Gloire négative ou fractionnaire', () => {
    expect(friendGameCompactSchema.safeParse({ ...AMI, glory: -1 }).success).toBe(false);
    expect(friendGameCompactSchema.safeParse({ ...AMI, glory: 10.5 }).success).toBe(false);
    expect(friendGameCompactSchema.safeParse({ ...AMI, glory: 0 }).success).toBe(true);
  });

  it('reprend les champs de la fiche d’un membre : mêmes rangs, même division à cinq crans, même place', () => {
    const standing = gameStandingSchema.parse({
      level: 100, tier: 'galaxie', ladder: { level: MYTHE.level, tier: MYTHE.tier }, prestige: 0, flame: null,
      rank: MYTHE.rank, division: null, division5: MYTHE.division, mythic: MYTHE.mythicSeat, glory: MYTHE.glory,
    });
    const compact = { level: standing.ladder?.level, tier: standing.ladder?.tier, rank: standing.rank, division: standing.division5, mythicSeat: standing.mythic, glory: standing.glory };
    expect(friendGameCompactSchema.parse(compact)).toEqual(MYTHE);
  });
});
