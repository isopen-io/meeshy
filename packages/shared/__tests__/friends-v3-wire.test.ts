/**
 * LA VUE AMIS v3 SUR LE FIL (#22743) — les formes que la famille `/directory/friend-requests` sert en plus d'une
 * demande : la relance, l'ancienneté et le jeu de l'ami, le refus typé d'une relance.
 */
import { describe, expect, it } from 'vitest';
import {
  FRIEND_REQUESTS_INCLUDES,
  friendListPartyExtrasSchema,
  friendRequestRemindFieldsSchema,
  friendRequestRemindRefusalResponseSchema,
} from '../types/friends-v3';
import { FRIEND_REQUEST_REMIND_EXHAUSTED, FRIEND_REQUEST_REMIND_TOO_SOON } from '../utils/friend-request-remind';
import { levelTierKey } from '../utils/game/levels';

const AT = '2026-12-07T10:00:00.000Z';

describe('la relance portée par une demande', () => {
  it('se lit à l’émetteur : dernière relance, compte, prochaine fois', () => {
    expect(friendRequestRemindFieldsSchema.safeParse({ remindedAt: null, remindCount: 0, nextRemindAt: AT }).success).toBe(true);
    expect(friendRequestRemindFieldsSchema.safeParse({ remindedAt: AT, remindCount: 3, nextRemindAt: null }).success).toBe(true);
  });

  it('se lit au destinataire : la dernière relance seule', () => {
    expect(friendRequestRemindFieldsSchema.parse({ id: 'x', remindedAt: AT })).toEqual({ remindedAt: AT });
  });

  it('est absente d’une demande acceptée, et d’un ancien serveur', () => {
    expect(friendRequestRemindFieldsSchema.parse({})).toEqual({});
  });

  it('refuse un compte négatif et une date illisible', () => {
    expect(friendRequestRemindFieldsSchema.safeParse({ remindCount: -1 }).success).toBe(false);
    expect(friendRequestRemindFieldsSchema.safeParse({ remindedAt: 'hier' }).success).toBe(false);
  });
});

describe('ce que la liste d’amis pose sur l’ami', () => {
  it('l’ancienneté seule, sans include=game', () => {
    expect(friendListPartyExtrasSchema.parse({ id: 'u', friendsSince: AT })).toEqual({ friendsSince: AT });
  });

  it('le jeu compact quand il s’ouvre au lecteur', () => {
    const game = { level: 14, tier: levelTierKey(14), rank: 'voix', division: 2, mythicSeat: null };
    expect(friendListPartyExtrasSchema.parse({ friendsSince: AT, game })).toEqual({ friendsSince: AT, game });
  });

  it('rien quand rien n’est servi — jamais nul', () => {
    expect(friendListPartyExtrasSchema.parse({})).toEqual({});
    expect(friendListPartyExtrasSchema.safeParse({ game: null }).success).toBe(false);
    expect(friendListPartyExtrasSchema.safeParse({ friendsSince: null }).success).toBe(false);
  });

  it('ne connaît qu’un complément : game', () => {
    expect(FRIEND_REQUESTS_INCLUDES).toEqual(['game']);
  });
});

describe('le refus d’une relance', () => {
  it('trop tôt : porte la date à laquelle le geste redevient possible', () => {
    const refus = { success: false, error: 'trop tôt', code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: AT };
    expect(friendRequestRemindRefusalResponseSchema.parse(refus)).toEqual({ success: false, code: FRIEND_REQUEST_REMIND_TOO_SOON, nextRemindAt: AT });
    expect(friendRequestRemindRefusalResponseSchema.safeParse({ ...refus, nextRemindAt: null }).success).toBe(false);
  });

  it('au plafond : il n’y a plus de prochaine fois', () => {
    const refus = { success: false, code: FRIEND_REQUEST_REMIND_EXHAUSTED, nextRemindAt: null };
    expect(friendRequestRemindRefusalResponseSchema.parse(refus)).toEqual(refus);
    expect(friendRequestRemindRefusalResponseSchema.safeParse({ ...refus, nextRemindAt: AT }).success).toBe(false);
  });

  it('ne reconnaît pas un autre refus de la famille', () => {
    expect(friendRequestRemindRefusalResponseSchema.safeParse({ success: false, code: 'CONTACT_REQUESTS_CLOSED' }).success).toBe(false);
  });
});
