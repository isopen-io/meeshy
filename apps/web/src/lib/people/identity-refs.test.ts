import { describe, expect, test } from 'bun:test';

import { createKnownPeopleStore } from './known-people-store';
import { hydratedListRows, identityRefsOfListRows, observedPeople } from './identity-refs';

const ring = { pack: 'meeshy-rings', item: 'aurore', origin: 'builtin' as const, contract: null };
const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BOB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const wholeRow = () => ({
  id: 'c1',
  participants: [
    {
      userId: ADA,
      displayName: 'Ada',
      avatar: 'ada.png',
      profileDecor: { avatarRing: ring },
      user: { id: ADA, username: 'ada', displayName: 'Ada', avatar: 'ada.png', identityVersion: 'v1', isOnline: true },
    },
  ],
  lastMessage: { id: 'm1', sender: { userId: BOB, username: 'bob', displayName: 'Bob', avatar: null, identityVersion: 'w1' } },
});

const reducedRow = () => ({
  id: 'c1',
  participants: [{ userId: ADA, user: { id: ADA, identityVersion: 'v1', isOnline: true } }],
  lastMessage: { id: 'm1', sender: { userId: BOB, identityVersion: 'w1' } },
});

describe('les personnes que porte une charge (#23240)', () => {
  test('une ligne de liste entière nourrit le cache : le compte du participant avec son contour, l’auteur du dernier message', () => {
    const people = observedPeople(wholeRow());
    expect(people).toContainEqual({ id: ADA, username: 'ada', displayName: 'Ada', avatar: 'ada.png', ring, identityVersion: 'v1' });
    expect(people).toContainEqual({ id: BOB, username: 'bob', displayName: 'Bob', avatar: null, ring: null, identityVersion: 'w1' });
  });

  test('la même ligne dans une liste peut dater : elle nomme qui est inconnu, et cède devant une identité connue (#26651)', () => {
    const store = createKnownPeopleStore();
    store.remember(observedPeople([wholeRow()]));
    expect(store.person(ADA)).toMatchObject({ displayName: 'Ada', ring, identityVersion: 'v1' });

    store.remember([{ id: ADA, username: 'ada', displayName: 'Ada King', identityVersion: 'v2' }]);
    store.remember(observedPeople([wholeRow()]));
    expect(store.person(ADA)).toMatchObject({ displayName: 'Ada King', identityVersion: 'v2' });
  });

  test('une personne réduite n’est pas une observation : elle n’écrase rien par du vide', () => {
    expect(observedPeople([reducedRow()])).toEqual([]);
  });

  test('un auteur de message sans version ne dit rien de ce qu’il ne porte pas', () => {
    const people = observedPeople({ pages: [{ messages: [{ id: 'm', sender: { id: ADA, username: 'ada', displayName: 'Ada' } }] }] });
    expect(people).toEqual([{ id: ADA, username: 'ada', displayName: 'Ada' }]);
  });
});

describe('la liste réduite se résout dans le cache (#23274)', () => {
  /** La forme que la passerelle sert : `sender.id` est celui du PARTICIPANT, `sender.userId` celui du compte (#26643). */
  const participantSender = () => ({ id: 'participant-de-bob', userId: BOB, identityVersion: 'w1' });

  test('l’auteur du dernier message se demande par son COMPTE, jamais par son identifiant de participant (#26643)', () => {
    expect(identityRefsOfListRows([{ lastMessage: { sender: participantSender() } }])).toEqual([{ id: BOB, identityVersion: 'w1' }]);
  });

  test('un auteur réduit se résout dans le cache par son compte et garde son identifiant de participant (#26643)', () => {
    const store = createKnownPeopleStore();
    store.remember(observedPeople([wholeRow()]));
    const { rows, unresolved } = hydratedListRows([{ lastMessage: { sender: participantSender() } }], store);
    expect(unresolved).toEqual([]);
    expect(rows[0]?.lastMessage.sender).toMatchObject({ id: 'participant-de-bob', userId: BOB, username: 'bob', displayName: 'Bob' });
  });

  test('un compte servi par son seul `id` reste résolu par `id` (#26643)', () => {
    expect(identityRefsOfListRows([{ lastMessage: { sender: { id: BOB, identityVersion: 'w1' } } }])).toEqual([{ id: BOB, identityVersion: 'w1' }]);
  });

  test('les références de la page : comptes des participants et auteur du dernier message', () => {
    expect(identityRefsOfListRows([reducedRow()])).toEqual([
      { id: ADA, identityVersion: 'v1' },
      { id: BOB, identityVersion: 'w1' },
    ]);
  });

  test('la ligne réduite redevient la ligne entière ; le nom local absent vaut celui du compte, null reste null', () => {
    const store = createKnownPeopleStore();
    store.remember(observedPeople([wholeRow()]));
    const row = reducedRow();
    const withLocalNull = { ...row, participants: [{ ...row.participants[0], avatar: null }] };
    const { rows, unresolved } = hydratedListRows([withLocalNull], store);
    expect(unresolved).toEqual([]);
    expect(rows[0]).toEqual({
      id: 'c1',
      participants: [
        {
          userId: ADA,
          displayName: 'Ada',
          avatar: null,
          profileDecor: { avatarRing: ring },
          user: { id: ADA, username: 'ada', displayName: 'Ada', avatar: 'ada.png', identityVersion: 'v1', isOnline: true },
        },
      ],
      lastMessage: { id: 'm1', sender: { userId: BOB, username: 'bob', displayName: 'Bob', avatar: null, identityVersion: 'w1' } },
    });
  });

  test('une version que le cache n’a pas reste non résolue, et la ligne est rendue telle quelle', () => {
    const store = createKnownPeopleStore();
    store.remember(observedPeople([wholeRow()]));
    const row = reducedRow();
    const stale = { ...row, participants: [{ ...row.participants[0], user: { id: ADA, identityVersion: 'v2' } }] };
    const { rows, unresolved } = hydratedListRows([stale], store);
    expect(unresolved).toEqual([ADA]);
    expect(rows[0]?.participants[0]).toEqual(stale.participants[0]);
  });

  test('une ligne entière n’est pas touchée', () => {
    const row = wholeRow();
    expect(hydratedListRows([row], createKnownPeopleStore()).rows[0]).toBe(row);
  });
});
