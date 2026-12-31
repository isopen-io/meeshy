import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';
import { createStore } from 'zustand/vanilla';

import { createFakeIndexedDB } from '@/test-support/fake-indexed-db';

import { bindKnownPeople, type AccountSource } from './known-people-binding';
import { idbKnownPeopleRecords, KNOWN_PEOPLE_DB_NAME, memoryKnownPeopleRecords } from './known-people-records';
import { createKnownPeopleStore, type KnownPersonEntry } from './known-people-store';

const ADA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

const accounts = (initial: string | null) => createStore<{ readonly account: string | null }>(() => ({ account: initial }));
const source = (store: ReturnType<typeof accounts>): AccountSource => ({
  current: () => store.getState().account,
  subscribe: (listener) => store.subscribe(listener),
});

describe('le cache de personnes suit le compte et le cache de requêtes (#23240)', () => {
  test('toute charge reçue par le cache de requêtes nourrit le cache de personnes', async () => {
    const people = createKnownPeopleStore();
    const queryClient = new QueryClient();
    bindKnownPeople({ store: people, records: memoryKnownPeopleRecords(), accounts: source(accounts('me')), queryClient, saveDelayMs: 0 });
    await queryClient.fetchQuery({ queryKey: ['posts'], queryFn: async () => ({ items: [{ id: 'p', author: { id: ADA, username: 'ada', displayName: 'Ada', avatar: null, identityVersion: 'v1' } }] }) });
    await flush();
    expect(people.person(ADA)?.displayName).toBe('Ada');
  });

  test('une publication lue seule fait foi de son auteur ; dans une liste, une ligne gardée d’avant cède (#26651)', async () => {
    const people = createKnownPeopleStore();
    const queryClient = new QueryClient();
    bindKnownPeople({ store: people, records: memoryKnownPeopleRecords(), accounts: source(accounts('me')), queryClient, saveDelayMs: 0 });
    const publication = (displayName: string, identityVersion: string) => ({ id: 'p', author: { id: ADA, username: 'ada', displayName, avatar: null, identityVersion } });
    people.remember([{ id: ADA, username: 'ada', displayName: 'Ada', identityVersion: 'v1' }]);

    await queryClient.fetchQuery({ queryKey: ['post', 'p'], queryFn: async () => publication('Ada King', 'v2') });
    await flush();
    expect(people.person(ADA)).toMatchObject({ displayName: 'Ada King', identityVersion: 'v2' });

    await queryClient.fetchQuery({ queryKey: ['posts'], queryFn: async () => ({ pages: [{ posts: [publication('Ada', 'v1')] }] }) });
    await flush();
    expect(people.person(ADA)).toMatchObject({ displayName: 'Ada King', identityVersion: 'v2' });
  });

  test('persisté par compte : un autre compte ne relit pas les personnes du premier, le premier les retrouve', async () => {
    const records = memoryKnownPeopleRecords();
    const session = accounts('me');
    const people = createKnownPeopleStore();
    bindKnownPeople({ store: people, records, accounts: source(session), queryClient: new QueryClient(), saveDelayMs: 0 });
    people.remember([{ id: ADA, username: 'ada', identityVersion: 'v1' }]);
    await flush();
    session.setState({ account: 'other' });
    await flush();
    expect(people.person(ADA)).toBeNull();
    session.setState({ account: 'me' });
    await flush();
    expect(people.person(ADA)?.username).toBe('ada');
  });

  test('la déconnexion vide la mémoire', async () => {
    const session = accounts('me');
    const people = createKnownPeopleStore();
    bindKnownPeople({ store: people, records: memoryKnownPeopleRecords(), accounts: source(session), queryClient: new QueryClient(), saveDelayMs: 0 });
    people.remember([{ id: ADA, username: 'ada' }]);
    session.setState({ account: null });
    expect(people.entries()).toEqual([]);
  });

  test('IndexedDB : ce qui est rangé se relit, une entrée illisible est ignorée', async () => {
    const fake = createFakeIndexedDB();
    const records = idbKnownPeopleRecords(fake as unknown as IDBFactory);
    await records.save('me', [
      { id: ADA, username: 'ada', displayName: null, avatar: null, ring: null, identityVersion: 'v1' },
      { id: 42 } as unknown as KnownPersonEntry,
    ]);
    const restored = await records.load('me');
    expect(restored.map((entry) => entry.id)).toEqual([ADA]);
    expect(KNOWN_PEOPLE_DB_NAME).toBe('meeshy-people');
  });

  test('ce qu’une version d’avant a rangé ne se relit pas : un surnom y tenait la place du nom du compte (#26651)', async () => {
    const fake = createFakeIndexedDB();
    const nicknamed = { id: ADA, username: 'ada', displayName: 'Surnom d’un groupe', avatar: null, ring: null, identityVersion: 'v1' };
    fake.seed(KNOWN_PEOPLE_DB_NAME, 'people', 'me', [nicknamed]);
    const records = idbKnownPeopleRecords(fake as unknown as IDBFactory);
    expect(await records.load('me')).toEqual([]);

    await records.save('me', [{ ...nicknamed, displayName: 'Ada' }]);
    expect((await records.load('me')).map((entry) => entry.displayName)).toEqual(['Ada']);
  });

  test('ce qui a été appris quand un document libre enseignait encore ne se relit pas : un nom inventé y resterait sous la bonne version (#26651)', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(KNOWN_PEOPLE_DB_NAME, 'people', 'me', { law: 2, people: [{ id: ADA, username: 'ada', displayName: 'Compte frauduleux', avatar: null, ring: null, identityVersion: 'v1' }] });
    expect(await idbKnownPeopleRecords(fake as unknown as IDBFactory).load('me')).toEqual([]);
  });
});
