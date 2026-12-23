import { describe, it, expect } from 'vitest';
import {
  friendsAttention,
  friendsAttentionCount,
  newestSuggestionDay, newSuggestionCount,
  NO_FRIENDS_ATTENTION,
  type FriendsAttentionDuo,
} from '../../utils/friends-attention.js';

const duo = (overrides: Partial<FriendsAttentionDuo> = {}): FriendsAttentionDuo => ({
  status: 'none',
  role: null,
  progress: null,
  ...overrides,
});

const shown = { gameHidden: false };

describe('friendsAttention — ce que la pastille du bouton Amis porte (#21586)', () => {
  it('sans demande ni duo, rien à porter', () => {
    expect(friendsAttention({ pendingRequests: 0, duo: duo() }, shown)).toEqual(NO_FRIENDS_ATTENTION);
    expect(friendsAttentionCount(NO_FRIENDS_ATTENTION)).toBe(0);
  });

  it('les demandes reçues se comptent telles quelles', () => {
    const attention = friendsAttention({ pendingRequests: 3, duo: duo() }, shown);
    expect(attention).toEqual({ requests: 3, duoInvitation: false, play: false, newSuggestions: 0 });
    expect(friendsAttentionCount(attention)).toBe(3);
  });

  it('une invitation en duo que JE dois accepter compte pour un, en plus des demandes', () => {
    const attention = friendsAttention({ pendingRequests: 2, duo: duo({ status: 'invited', role: 'invitee' }) }, shown);
    expect(attention).toEqual({ requests: 2, duoInvitation: true, play: false, newSuggestions: 0 });
    expect(friendsAttentionCount(attention)).toBe(3);
  });

  it('l’invitation que j’ai envoyée n’attend pas ma réponse : elle ne compte pas', () => {
    const attention = friendsAttention({ pendingRequests: 0, duo: duo({ status: 'invited', role: 'inviter' }) }, shown);
    expect(attention).toEqual(NO_FRIENDS_ATTENTION);
  });

  it('un duo en cours dont ma part reste à faire se signale d’une flamme, sans chiffre', () => {
    const attention = friendsAttention(
      { pendingRequests: 0, duo: duo({ status: 'active', role: 'inviter', progress: { mineDone: false } }) },
      shown,
    );
    expect(attention).toEqual({ requests: 0, duoInvitation: false, play: true, newSuggestions: 0 });
    expect(friendsAttentionCount(attention)).toBe(0);
  });

  it('ma part faite, ou un duo clos, ne se signale plus', () => {
    const done = duo({ status: 'active', role: 'invitee', progress: { mineDone: true } });
    expect(friendsAttention({ pendingRequests: 0, duo: done }, shown).play).toBe(false);
    for (const status of ['completed', 'abandoned', 'expired'] as const) {
      const closed = duo({ status, role: 'invitee', progress: { mineDone: false } });
      expect(friendsAttention({ pendingRequests: 0, duo: closed }, shown)).toEqual(NO_FRIENDS_ATTENTION);
    }
  });

  it('« Jeu masqué » retire le duo, jamais les demandes', () => {
    const invited = duo({ status: 'invited', role: 'invitee' });
    const active = duo({ status: 'active', role: 'invitee', progress: { mineDone: false } });
    expect(friendsAttention({ pendingRequests: 4, duo: invited }, { gameHidden: true })).toEqual({ requests: 4, duoInvitation: false, play: false, newSuggestions: 0 });
    expect(friendsAttention({ pendingRequests: 0, duo: active }, { gameHidden: true })).toEqual(NO_FRIENDS_ATTENTION);
  });

  it('aucun bloc de duo (cache vide, ancien serveur) : les demandes seules', () => {
    expect(friendsAttention({ pendingRequests: 1, duo: null }, shown)).toEqual({ requests: 1, duoInvitation: false, play: false, newSuggestions: 0 });
    expect(friendsAttention({ pendingRequests: 1, duo: undefined }, shown).requests).toBe(1);
  });

  it('un compte de demandes absurde ne produit jamais un chiffre faux', () => {
    expect(friendsAttention({ pendingRequests: -2, duo: duo() }, shown).requests).toBe(0);
    expect(friendsAttention({ pendingRequests: Number.NaN, duo: duo() }, shown).requests).toBe(0);
    expect(friendsAttention({ pendingRequests: 2.9, duo: duo() }, shown).requests).toBe(2);
  });

  it('les personnes proposées depuis la dernière ouverture entrent dans le chiffre, jeu masqué ou non (#26118)', () => {
    const attention = friendsAttention({ pendingRequests: 1, duo: duo({ status: 'invited', role: 'invitee' }), newSuggestions: 4 }, shown);
    expect(friendsAttentionCount(attention)).toBe(6);
    expect(friendsAttention({ pendingRequests: 0, duo: null, newSuggestions: 4 }, { gameHidden: true }).newSuggestions).toBe(4);
  });
});

describe('newSuggestionCount — les personnes proposées depuis la dernière ouverture (#26118)', () => {
  const suggestions = [{ suggestedOn: '2026-12-23' }, { suggestedOn: '2026-12-23' }, { suggestedOn: '2026-12-22' }, { suggestedOn: '2026-12-20' }, { suggestedOn: null }];
  const count = (seenDay: string | null) => newSuggestionCount({ suggestions, seenDay });

  it('compte ce qui est arrivé après le jour vu', () => {
    expect(count('2026-12-20')).toBe(3);
    expect(count('2026-12-22')).toBe(2);
    expect(count('2026-12-23')).toBe(0);
  });

  it('jamais ouverte : seules les plus récentes', () => {
    expect(count(null)).toBe(2);
  });

  it('le jour retenu est celui de la proposition la plus récente ; sans jour servi, aucun', () => {
    expect(newestSuggestionDay(suggestions)).toBe('2026-12-23');
    expect(newestSuggestionDay([{ suggestedOn: null }, {}])).toBeNull();
    expect(newSuggestionCount({ suggestions: [{ suggestedOn: null }, {}], seenDay: null })).toBe(0);
  });
});
