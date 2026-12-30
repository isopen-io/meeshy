import { describe, expect, test } from 'bun:test';

import type { InCommon } from '@/lib/api/in-common';

import { friendLeadOf, inCommonDigestFrom, inCommonDigestOf } from './in-common';

const none: InCommon = { communities: null, friends: null, media: null };

const club = (id: string) => ({ id, identifier: id, name: `Club ${id}`, avatar: null, isPrivate: false, memberCount: 3 });
const friend = (id: string, displayName: string | null = null) => ({ id, username: id, displayName, avatar: null });

describe('inCommonDigestOf — ce que la Vitrine d’un autre montre de nous', () => {
  test('le résumé compte conversations, communautés et amis, sans zéro', () => {
    const digest = inCommonDigestOf({
      conversations: 6,
      served: { ...none, communities: { state: 'open', total: 3, items: [club('a')] }, friends: { state: 'open', total: 0, items: [] } },
    });
    expect(digest?.figures).toEqual([
      { kind: 'conversations', count: 6 },
      { kind: 'communities', count: 3 },
    ]);
    expect(digest?.isNothingInCommon).toBe(false);
  });

  test('une partie fermée n’est ni rendue ni comptée', () => {
    const digest = inCommonDigestOf({
      conversations: 0,
      served: { communities: { state: 'locked', circle: 'COMMUNITY' }, friends: { state: 'locked', circle: 'FRIEND' }, media: { state: 'locked', circle: 'ACQUAINTANCE' } },
    });
    expect(digest).toEqual({ figures: [], communities: [], communitiesTotal: 0, friends: [], friendsTotal: 0, media: [], mediaTotal: 0, mediaCursor: null, history: [], isNothingInCommon: true });
  });

  test('« rien en commun » n’est dit qu’une fois les conversations ET la réponse connues', () => {
    expect(inCommonDigestOf({ conversations: null, served: none })).toBeNull();
    expect(inCommonDigestOf({ conversations: 0, served: null })).toBeNull();
    expect(inCommonDigestOf({ conversations: 0, served: none })?.isNothingInCommon).toBe(true);
  });

  test('un serveur plus ancien (aucune partie) laisse les conversations parler seules', () => {
    expect(inCommonDigestOf({ conversations: 2, served: none })?.figures).toEqual([{ kind: 'conversations', count: 2 }]);
  });

  test('des médias ouverts suffisent à ne pas dire « rien en commun »', () => {
    const digest = inCommonDigestOf({ conversations: 0, served: { ...none, media: { state: 'open', total: 2, items: [] } } });
    expect(digest?.isNothingInCommon).toBe(false);
    expect(digest?.mediaTotal).toBe(2);
  });
});

describe('inCommonDigestFrom — une lecture en échec reste inconnue, jamais zéro', () => {
  test('conversations en échec, rien d’autre en commun : aucun « rien en commun »', () => {
    expect(inCommonDigestFrom({ shared: { data: undefined, isError: true }, inCommon: { data: none, isError: false } })).toBeNull();
  });

  test('la réponse « en commun » en échec ne ferme que ses parties', () => {
    expect(inCommonDigestFrom({ shared: { data: [1, 2], isError: false }, inCommon: { data: undefined, isError: true } })?.figures).toEqual([{ kind: 'conversations', count: 2 }]);
  });
});

describe('friendLeadOf — la pile dit deux prénoms, puis le reste en nombre', () => {
  test('deux prénoms et les autres', () => {
    expect(friendLeadOf([friend('mina', 'Mina Diallo'), friend('kwame', 'Kwame'), friend('léo')], 12)).toEqual({ names: ['Mina', 'Kwame'], others: 10 });
  });

  test('sans nom affiché, le pseudo ; personne d’autre, aucun reste', () => {
    expect(friendLeadOf([friend('ana')], 1)).toEqual({ names: ['ana'], others: 0 });
  });
});
