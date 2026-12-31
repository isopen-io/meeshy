import { describe, expect, test } from 'bun:test';
import type { FriendSuggestion } from '@meeshy/shared/types/friend-suggestions';

import type { FriendRequestRecord } from '@/lib/api/friend-requests';
import { decodeRelationLink, type RelationLink } from '@/lib/api/relations';

import { suggestedPeopleOf } from './suggested-people';
import { relationshipIndexOf } from './view';

/**
 * QUI RESTE PROPOSÉ (#26647) — la règle que la passerelle applique en composant la file
 * (`FriendSuggestionService.loadCandidates`), rejouée sur les caches qu'une reconnexion relit.
 */
const ME = 'u-moi';
const suggestion = (id: string) => ({ id, username: id, displayName: id, avatarUrl: null, reasons: [] }) as unknown as FriendSuggestion;
const request = (senderId: string, receiverId: string): FriendRequestRecord => ({
  id: `f-${senderId}-${receiverId}`,
  senderId,
  receiverId,
  status: 'pending',
  message: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  sender: null,
  receiver: null,
});
const link = (userId: string, effectiveLevel: string) =>
  decodeRelationLink({ userId, effectiveLevel, grantedByMe: effectiveLevel, since: null, progress: {}, eligibleFor: null }) as RelationLink;

const people = ['u-ada', 'u-bea', 'u-cleo', 'u-dina', 'u-eve'].map(suggestion);
const baskets = { viewerId: ME, received: [], sent: [], accepted: [], blocked: [] };
const shown = (params: { readonly index?: Partial<Parameters<typeof relationshipIndexOf>[0]>; readonly links?: readonly RelationLink[] }) =>
  suggestedPeopleOf({ suggestions: people, index: relationshipIndexOf({ ...baskets, ...params.index }), links: params.links }).map(
    ({ suggestion: { id }, relationship }) => `${id}:${relationship.kind}`,
  );
const everyone = people.map(({ id }) => `${id}:none`);

describe('les personnes encore proposées', () => {
  test('rien de lu : la file servie fait foi, dans son ordre', () => {
    expect(shown({})).toEqual(everyone);
  });

  test('l’amie, la bloquée et celle qui m’a écrit partent ; ma demande envoyée garde sa carte', () => {
    expect(
      shown({
        index: {
          accepted: [request(ME, 'u-ada')],
          blocked: [{ id: 'u-bea', username: 'bea', displayName: null, avatar: null }],
          received: [request('u-cleo', ME)],
          sent: [request(ME, 'u-dina')],
        },
      }),
    ).toEqual(['u-dina:pendingSent', 'u-eve:none']);
  });

  test('un lien part dès Connaissance ; en dessous, ou illisible, la personne reste proposée', () => {
    expect(shown({ links: [link('u-ada', 'BLOOD'), link('u-bea', 'ACQUAINTANCE'), link('u-cleo', 'COMMUNITY'), link('u-dina', 'NIVEAU_FUTUR')] })).toEqual([
      'u-cleo:none',
      'u-dina:none',
      'u-eve:none',
    ]);
  });

  test('ma demande acceptée pendant la coupure : le lien la retire, même si la demande se lit encore en attente', () => {
    expect(shown({ index: { sent: [request(ME, 'u-dina')] }, links: [link('u-dina', 'FRIEND')] })).toEqual(['u-ada:none', 'u-bea:none', 'u-cleo:none', 'u-eve:none']);
  });
});
