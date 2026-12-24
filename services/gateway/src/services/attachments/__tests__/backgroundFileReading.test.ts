/**
 * #26356 — QUI LIT le fichier d'un fond : qui l'a envoyé, toujours ; les membres vivants
 * de la conversation, invités compris, tant que c'est son fond commun EN COURS. Tout le
 * reste se refuse.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  backgroundPiece, backgroundPrisma, BANNED, CLOSED_GUEST, CONVERSATION, DELETED_GUEST, ELSEWHERE, EXPIRED_GUEST, GONE, GUEST,
  LINKED_MEMBER, MEMBER, NOBODY, OTHER_PIECE, photo, PIECE, seatRow, SENDER, STRANGER, video, type BackgroundWorld, type Reader,
} from '../../../__tests__/helpers/background-file-world';
import { readingOfBackgroundFile, type BackgroundFileReader } from '../backgroundFileReading';

const NOW = new Date('2026-12-24T12:00:00Z');
const PAST = new Date('2026-12-24T11:00:00Z');
const read = (world: BackgroundWorld, reader: BackgroundFileReader, piece = backgroundPiece()) =>
  readingOfBackgroundFile(backgroundPrisma(world) as never, { file: piece as never, reader, now: NOW });

/** Les deux façons dont un lecteur se présente : sa session, ou la participation d'une adresse signée. */
const presentations = (reader: Reader): ReadonlyArray<[string, BackgroundFileReader]> => [
  ...(reader.user ? [['par son compte', { userId: reader.user }] as [string, BackgroundFileReader]] : []),
  ['par sa participation', { participantId: reader.seat }],
];

const NOT_CURRENT: ReadonlyArray<[string, unknown]> = [
  ['personnel (aucun fond commun)', null],
  ['un ancien fond commun, remplacé par un autre fichier', photo(OTHER_PIECE)],
  ['un ancien fond commun, remplacé par un modèle', { v: 1, background: { kind: 'design', pack: 'meeshy', design: 'prisme' } }],
  ['un réglage illisible', { v: 1, background: { kind: 'photo' } }],
  ['un réglage d’une passerelle plus récente', { v: 1, background: { kind: 'hologram', attachmentId: PIECE } }],
  ['un réglage qui n’est pas un objet', 'photo'],
];

describe('le fond commun en cours', () => {
  it.each([['un membre', MEMBER], ['un invité', GUEST], ['un membre entré par un lien fermé depuis', LINKED_MEMBER]] as const)('%s le lit, sous sa participation', async (_label, reader) => {
    for (const shared of [photo(), video()]) {
      for (const [, presented] of presentations(reader)) expect(await read({ sharedBackground: shared }, presented)).toEqual({ participantId: reader.seat });
    }
  });

  it.each([
    ['un membre parti', GONE], ['un membre banni, encore marqué actif', BANNED], ['un étranger', STRANGER], ['un compte sans participation', NOBODY],
    ['un invité dont le lien est fermé', CLOSED_GUEST], ['un invité dont le lien a expiré', EXPIRED_GUEST], ['un invité dont le lien n’existe plus', DELETED_GUEST],
  ] as const)('%s : refus', async (_label, reader) => {
    for (const [, presented] of presentations(reader)) expect(await read({ sharedBackground: photo() }, presented)).toBeNull();
  });
});

describe('un fichier qui n’est pas le fond commun en cours', () => {
  it.each(NOT_CURRENT)('%s : ni un membre ni un invité ne le lisent', async (_label, sharedBackground) => {
    for (const reader of [MEMBER, GUEST, LINKED_MEMBER]) {
      for (const [, presented] of presentations(reader)) expect(await read({ sharedBackground }, presented)).toBeNull();
    }
  });

  it('le fond commun d’une AUTRE conversation n’ouvre rien : seule la conversation marquée compte', async () => {
    const conversations = [{ id: CONVERSATION, sharedBackground: null }, { id: ELSEWHERE, sharedBackground: photo() }];
    expect(await read({ conversations }, { userId: STRANGER.user! })).toBeNull();
    expect(await read({ conversations }, { userId: MEMBER.user! })).toBeNull();
  });

  it.each([
    ['a disparu', []],
    ['a été supprimée pour tous', [{ id: CONVERSATION, sharedBackground: photo(), isActive: false, closedAt: PAST, deletedAt: PAST }]],
  ])('la conversation %s : ni un membre ni un invité ne le lisent plus', async (_label, conversations) => {
    for (const reader of [MEMBER, GUEST]) {
      for (const [, presented] of presentations(reader)) expect(await read({ conversations }, presented)).toBeNull();
    }
  });

  it('la conversation est fermée : son fil se lit encore, son fond aussi', async () => {
    const conversations = [{ id: CONVERSATION, sharedBackground: photo(), isActive: false, closedAt: PAST }];
    expect(await read({ conversations }, { userId: MEMBER.user! })).toEqual({ participantId: MEMBER.seat });
  });

  it.each([
    ['sans marque', { wallpaperConversationId: null }],
    ['dont la marque n’a jamais été écrite', { wallpaperConversationId: undefined }],
    ['partie dans un message : c’est lui qui la gouverne', { messageId: '507f1f77bcf86cd799439e01' }],
  ])('une pièce %s : refus, même si le fond commun la désigne', async (_label, over) => {
    for (const reader of [SENDER, MEMBER]) {
      for (const [, presented] of presentations(reader)) expect(await read({ sharedBackground: photo() }, presented, backgroundPiece(over))).toBeNull();
    }
  });
});

describe('qui l’a envoyé', () => {
  it.each(NOT_CURRENT)('%s : il le lit toujours', async (_label, sharedBackground) => {
    for (const [, presented] of presentations(SENDER)) expect(await read({ sharedBackground }, presented)).toEqual({ participantId: SENDER.seat });
  });

  it.each([
    ['parti', { isActive: false }],
    ['banni', { isActive: false, bannedAt: new Date('2026-07-01T00:00:00Z') }],
  ])('même %s de la conversation', async (_label, over) => {
    const seats = { [SENDER.seat]: seatRow(SENDER, over) };
    for (const [, presented] of presentations(SENDER)) expect(await read({ seats }, presented)).toEqual({ participantId: SENDER.seat });
  });

  it('sans participation, il le lit par son compte ; une adresse signée n’a plus personne à nommer', async () => {
    const seats = { [SENDER.seat]: null };
    expect(await read({ seats }, { userId: SENDER.user! })).toEqual({ participantId: null });
    expect(await read({ seats }, { participantId: SENDER.seat })).toBeNull();
  });

  it('sa participation dans une AUTRE conversation ne le nomme pas', async () => {
    const seats = { [SENDER.seat]: seatRow(SENDER, { conversationId: ELSEWHERE }) };
    expect(await read({ seats }, { participantId: SENDER.seat })).toBeNull();
  });
});

describe('un lecteur sans identité', () => {
  it.each([
    ['un compte indéfini', { userId: undefined }], ['un compte vide', { userId: '' }],
    ['une participation indéfinie', { participantId: undefined }], ['une participation vide', { participantId: '' }],
  ])('%s : refus, jamais « le premier membre venu »', async (_label, reader) => {
    expect(await read({ sharedBackground: photo() }, reader as never)).toBeNull();
  });

  it.each([['sans expéditeur', undefined], ['à l’expéditeur vide', '']])('un fichier %s n’est à personne', async (_label, uploadedBy) => {
    const piece = backgroundPiece({ uploadedBy });
    expect(await read({}, { userId: MEMBER.user! }, piece)).toBeNull();
    expect(await read({}, { participantId: MEMBER.seat }, piece)).toBeNull();
    expect(await read({}, { userId: '' }, piece)).toBeNull();
  });
});
