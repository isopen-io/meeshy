import { describe, expect, test } from 'bun:test';

import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';

import { friendsDestinationFromSearch, personNameOf, profileNameOf, relationshipIndexOf, relationshipOf } from './view';

/**
 * LES RÈGLES DE LA DÉCOUVERTE (#6363) — miroir `UserRelationshipResolver.resolve`
 * et `FriendshipCache.status` : ce qu'une personne EST pour le lecteur décide du
 * geste que sa ligne offre (Ajouter, En attente, Accepter/Refuser, Contact,
 * Bloqué, rien pour soi).
 */

const person = (id: string, displayName: string | null = null): PersonSummary => ({ id, username: id.replace('u-', ''), displayName, avatar: null });

const request = (id: string, senderId: string, receiverId: string): FriendRequestRecord => ({
  id,
  senderId,
  receiverId,
  status: 'pending',
  message: null,
  createdAt: '2026-09-13T09:00:00.000Z',
  sender: person(senderId),
  receiver: person(receiverId),
});

const index = relationshipIndexOf({
  viewerId: 'u-me',
  received: [request('f-in', 'u-ada', 'u-me'), request('f-both-in', 'u-both', 'u-me')],
  sent: [request('f-out', 'u-me', 'u-grace'), request('f-both-out', 'u-me', 'u-both')],
  accepted: [request('f-friend-in', 'u-alan', 'u-me'), request('f-friend-out', 'u-me', 'u-linus')],
  blocked: [person('u-mallory'), person('u-linus')],
});

const summary = (userId: string): string => {
  const relationship = relationshipOf(index, userId);
  return relationship.kind === 'pendingSent' || relationship.kind === 'pendingReceived'
    ? `${relationship.kind}:${relationship.request.id}`
    : relationship.kind;
};

describe('ce qu’une personne est pour le lecteur', () => {
  test('soi, puis bloqué, puis contact, puis demande envoyée, puis reçue, sinon rien', () => {
    expect(relationshipOf(index, 'u-me')).toEqual({ kind: 'self' });
    expect(relationshipOf(index, 'u-mallory')).toEqual({ kind: 'blocked' });
    expect(relationshipOf(index, 'u-alan')).toEqual({ kind: 'friend' });
    expect(summary('u-grace')).toBe('pendingSent:f-out');
    expect(summary('u-ada')).toBe('pendingReceived:f-in');
    expect(relationshipOf(index, 'u-nobody')).toEqual({ kind: 'none' });
  });

  test('un contact accepté dans les DEUX sens est un contact ; bloqué l’emporte sur contact, envoyée sur reçue', () => {
    expect(relationshipOf(index, 'u-linus')).toEqual({ kind: 'blocked' });
    expect(summary('u-both')).toBe('pendingSent:f-both-out');
  });
});

/**
 * LES ADRESSES D'AVANT RESTENT SERVIES (#21317) — `/discover` n'a plus
 * d'onglets, mais une notification déjà délivrée, un lien du profil ou un
 * favori portent encore `?onglet=` et `?demandes=`.
 */
describe('ce que l’adresse ouvre, anciennes adresses comprises', () => {
  test('sans paramètre, ou avec l’ancien onglet « Découvrir », ou un onglet inconnu : la liste, sans section visée', () => {
    expect(friendsDestinationFromSearch(null, null)).toEqual({ view: 'friends', focus: null });
    expect(friendsDestinationFromSearch('discover', null)).toEqual({ view: 'friends', focus: null });
    expect(friendsDestinationFromSearch('inconnu', 'sent')).toEqual({ view: 'friends', focus: null });
  });

  test('l’ancien onglet « Demandes » ouvre la liste sur « À répondre » ; son filtre « Envoyées », sur « En attente »', () => {
    expect(friendsDestinationFromSearch('requests', null)).toEqual({ view: 'friends', focus: 'received' });
    expect(friendsDestinationFromSearch('requests', 'received')).toEqual({ view: 'friends', focus: 'received' });
    expect(friendsDestinationFromSearch('requests', 'sent')).toEqual({ view: 'friends', focus: 'sent' });
  });

  test('« Bloqués » et « Cercles » gardent leur adresse et leur liste', () => {
    expect(friendsDestinationFromSearch('blocked', null)).toEqual({ view: 'blocked', focus: null });
    expect(friendsDestinationFromSearch('circles', 'sent')).toEqual({ view: 'circles', focus: null });
  });
});

describe('le nom d’une personne', () => {
  test('le nom affiché, sinon l’identifiant, sinon le repli', () => {
    expect(personNameOf(person('u-ada', 'Ada Lovelace'), 'Inconnu')).toBe('Ada Lovelace');
    expect(personNameOf(person('u-ada'), 'Inconnu')).toBe('ada');
    expect(personNameOf(null, 'Inconnu')).toBe('Inconnu');
  });
});

describe('le nom que mon carnet donne à une personne (#21417)', () => {
  const ada = person('u-ada', 'Ada Lovelace');

  test('le nom personnel passe devant le nom de profil', () => {
    expect(personNameOf({ ...ada, contactName: 'Tata Ada' }, 'Inconnu')).toBe('Tata Ada');
    expect(personNameOf({ ...person('u-ada'), contactName: 'Tata Ada' }, 'Inconnu')).toBe('Tata Ada');
  });

  test('vidé, blanc ou absent, le nom de profil revient : nom affiché, sinon identifiant', () => {
    expect(personNameOf({ ...ada, contactName: null }, 'Inconnu')).toBe('Ada Lovelace');
    expect(personNameOf({ ...ada, contactName: '' }, 'Inconnu')).toBe('Ada Lovelace');
    expect(personNameOf({ ...ada, contactName: '   ' }, 'Inconnu')).toBe('Ada Lovelace');
    expect(personNameOf({ ...person('u-ada'), contactName: null }, 'Inconnu')).toBe('ada');
    expect(personNameOf(ada, 'Inconnu')).toBe('Ada Lovelace');
  });

  test('le nom de profil ignore le nom personnel', () => {
    expect(profileNameOf({ ...ada, contactName: 'Tata Ada' })).toBe('Ada Lovelace');
    expect(profileNameOf({ ...person('u-ada'), contactName: 'Tata Ada' })).toBe('ada');
    expect(profileNameOf({ ...person('u-ada'), username: '' })).toBeNull();
    expect(profileNameOf(null)).toBeNull();
  });
});
