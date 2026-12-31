import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentDefaults, message } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import {
  menuPiecesOf,
  pieceDeletable,
  pieceIdAt,
  pieceMenuItems,
  piecePreviewBox,
  piecesMayOpen,
  soleSaveablePieceOf,
  targetedPieceOf,
  withPieceRestored,
  withoutPiece,
} from './message-piece';
import { NO_MEDIA_OFFERS } from './viewer-page-offers';
import { messageActionsOf, type MenuViewer } from './message-action-scope';
import { menuScope } from '@/test-support/menu-viewer';

/**
 * #9907, #9908, #9906 — CHAQUE PIÈCE D'UN MESSAGE SE VISE SEULE. Ces témoins
 * gardent la LOI : la tuile touchée est la pièce visée, l'aperçu parcourt les
 * pièces visuelles d'un lot, le menu d'une pièce offre ce que la pièce
 * permet, et la suppression retire la pièce visée — la 3ᵉ d'un lot, jamais la
 * première.
 */

beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const piece = (id: string, mimeType = 'image/jpeg', partial: Partial<Attachment> = {}): Attachment =>
  ({
    ...attachmentDefaults,
    id,
    messageId: 'm-lot',
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType,
    fileSize: 1,
    fileUrl: `https://cdn.meeshy.me/${id}`,
    uploadedBy: 'u-moi',
    createdAt: '2026-10-10T09:00:00.000Z',
    ...partial,
  }) as Attachment;

const lot = (count: number, partial: Partial<Message> = {}): Message =>
  message({
    id: 'm-lot',
    senderId: 'u-moi',
    content: '',
    originalLanguage: 'fr',
    translations: [],
    createdAt: new Date('2026-10-10T09:00:00.000Z'),
    attachments: Array.from({ length: count }, (_, i) => piece(`a-${i + 1}`)),
    ...partial,
  });

describe('menuPiecesOf — les pièces que l’aperçu parcourt', () => {
  test('sept photos : les sept, dans l’ordre', () => {
    expect(menuPiecesOf(lot(7)).map((p) => p.id)).toEqual(['a-1', 'a-2', 'a-3', 'a-4', 'a-5', 'a-6', 'a-7']);
  });

  test('une pièce seule EST le message : aucun défilement', () => {
    expect(menuPiecesOf(lot(1))).toEqual([]);
  });

  test('un vocal et un document ne sont pas des pièces de l’aperçu', () => {
    const mixte = lot(0, { attachments: [piece('a-1'), piece('v', 'audio/mp4'), piece('d', 'application/pdf'), piece('a-2', 'video/mp4')] });
    expect(menuPiecesOf(mixte).map((p) => p.id)).toEqual(['a-1', 'a-2']);
  });
});

describe('pieceIdAt — la tuile que l’appui a touchée (#9907)', () => {
  const rowWithTiles = (): { readonly row: HTMLElement; readonly img: HTMLElement; readonly text: HTMLElement } => {
    const row = document.createElement('div');
    row.setAttribute('data-row', 'm-lot');
    row.innerHTML = '<p>légende</p><div data-piece="a-3"><button><img alt=""></button></div>';
    return { row, img: row.querySelector('img')!, text: row.querySelector('p')! };
  };

  test('un appui sur l’image d’une case vise sa pièce', () => {
    const { row, img } = rowWithTiles();
    expect(pieceIdAt(img, row)).toBe('a-3');
  });

  test('un appui hors tuile ne vise aucune pièce', () => {
    const { row, text } = rowWithTiles();
    expect(pieceIdAt(text, row)).toBeUndefined();
    expect(pieceIdAt(null, row)).toBeUndefined();
  });

  test('une case HORS de la rangée pressée ne compte pas', () => {
    const { row } = rowWithTiles();
    const ailleurs = document.createElement('div');
    ailleurs.setAttribute('data-piece', 'x');
    expect(pieceIdAt(ailleurs, row)).toBeUndefined();
  });
});

const NOW = new Date('2026-10-10T10:00:00.000Z').getTime();

describe('targetedPieceOf — la pièce visée et son rang', () => {
  test('la 3ᵉ d’un lot de sept', () => {
    expect(targetedPieceOf(lot(7), 'a-3', NOW)).toEqual({ pieces: menuPiecesOf(lot(7)), index: 2 });
  });

  test('une pièce disparue, ou un message à une pièce : rien', () => {
    expect(targetedPieceOf(lot(7), 'a-9', NOW)).toBeNull();
    expect(targetedPieceOf(lot(1), 'a-1', NOW)).toBeNull();
    expect(targetedPieceOf(lot(7), undefined, NOW)).toBeNull();
  });
});

describe('pieceMenuItems — le menu d’une pièce (#9908)', () => {
  const all = { save: true, react: true, reply: true, compose: true, share: true };

  test('pièce ouverte, auteur : répondre, transférer, enregistrer, supprimer, puis tout le message — l’ordre d’iOS (#25205)', () => {
    expect(pieceMenuItems({ offers: all, deletable: true }).map((i) => i.id)).toEqual([
      'pieceReply',
      'pieceForward',
      'pieceSave',
      'pieceDelete',
      'wholeMessage',
    ]);
  });

  test('pièce protégée, lecteur : seul le message entier reste accessible', () => {
    expect(pieceMenuItems({ offers: NO_MEDIA_OFFERS, deletable: false }).map((i) => i.id)).toEqual(['wholeMessage']);
  });
});

describe('pieceDeletable — qui supprime une pièce après l’envoi (#9906, #11210)', () => {
  /** Les verdicts de la loi partagée (`messageActionsFor`) pour ce lecteur — jamais une règle d'auteur locale. */
  const verdictsFor = (subject: Message, viewer: Partial<MenuViewer> = {}) =>
    messageActionsOf(subject, menuScope({ id: 'u-moi', ...viewer }), { now: Date.parse('2026-10-10T10:00:00.000Z') }).verdicts;

  test('l’auteur, sur un message connu de la passerelle', () => {
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3)), piece: piece('a-3'), viewerId: 'u-moi' })).toBe(true);
  });

  test('ni un autre lecteur, ni un envoi encore local, ni un message supprimé, ni la pièce qu’un autre a déposée', () => {
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3), { id: 'u-autre' }), piece: piece('a-3'), viewerId: 'u-autre' })).toBe(false);
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3, { id: 'cid_123' })), piece: piece('a-3'), viewerId: 'u-moi' })).toBe(false);
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3, { deletedAt: new Date() })), piece: piece('a-3'), viewerId: 'u-moi' })).toBe(false);
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3)), piece: piece('a-3', 'image/jpeg', { uploadedBy: 'u-autre' }), viewerId: 'u-moi' })).toBe(false);
  });

  test('un modérateur de la conversation ne supprime pas la pièce d’un autre : la passerelle ne l’admet qu’à celui qui l’a déposée', () => {
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3), { id: 'u-autre', conversationRole: 'moderator' }), piece: piece('a-3'), viewerId: 'u-autre' })).toBe(false);
  });

  test('un lecteur sans compte ne supprime rien, même ce qu’il a envoyé', () => {
    expect(pieceDeletable({ verdicts: verdictsFor(lot(3), { hasAccount: false, isAnonymous: true }), piece: piece('a-3'), viewerId: 'u-moi' })).toBe(false);
  });
});

describe('withoutPiece / withPieceRestored — la 3ᵉ pièce d’un lot, et elle seule (#9906)', () => {
  test('supprimer la 3ᵉ retire la 3ᵉ, jamais la première', () => {
    expect(withoutPiece(lot(5), 'a-3').attachments?.map((p) => p.id)).toEqual(['a-1', 'a-2', 'a-4', 'a-5']);
  });

  test('le retour arrière la remet à SON rang', () => {
    const before = lot(5);
    const third = before.attachments![2]!;
    expect(withPieceRestored(withoutPiece(before, 'a-3'), third, 2).attachments?.map((p) => p.id)).toEqual(['a-1', 'a-2', 'a-3', 'a-4', 'a-5']);
  });

  test('une pièce déjà présente ne se double pas', () => {
    const before = lot(3);
    expect(withPieceRestored(before, before.attachments![0]!, 2).attachments?.length).toBe(3);
  });
});

describe('piecePreviewBox — une boîte stable pour tout le défilement (#9907)', () => {
  const viewport = { width: 390, height: 844 };

  test('la largeur offerte, la hauteur de la pièce la plus haute', () => {
    const box = piecePreviewBox({ pieces: [{ width: 1600, height: 900 }, { width: 900, height: 1200 }], viewport: { width: 390, height: 1000 }, sidePadding: 16 });
    expect(box).toEqual({ width: 358, height: Math.round(358 / (900 / 1200)) });
  });

  test('une pièce très haute est plafonnée à une part de l’écran', () => {
    const box = piecePreviewBox({ pieces: [{ width: 500, height: 4000 }, { width: 100, height: 100 }], viewport, sidePadding: 16 });
    expect(box.height).toBe(Math.round(844 * 0.55));
  });

  test('un grand écran ne dépasse pas la largeur maximale ; sans dimensions, un carré', () => {
    expect(piecePreviewBox({ pieces: [{}, {}], viewport: { width: 1440, height: 900 }, sidePadding: 16 })).toEqual({ width: 420, height: 420 });
  });
});

describe('piecesMayOpen — un contenu protégé n’ouvre pas l’aperçu par pièce (fail-closed)', () => {
  test('un lot ordinaire s’ouvre', () => {
    expect(piecesMayOpen(lot(3), NOW)).toBe(true);
  });

  test('la protection du MESSAGE ferme, même sans drapeau sur les pièces', () => {
    expect(piecesMayOpen(lot(3, { isBlurred: true }), NOW)).toBe(false);
    expect(piecesMayOpen(lot(3, { isViewOnce: true }), NOW)).toBe(false);
    expect(piecesMayOpen(lot(3, { isEncrypted: true }), NOW)).toBe(false);
    expect(piecesMayOpen(lot(3, { expiresAt: new Date(NOW + 3_600_000) }), NOW)).toBe(false);
    expect(piecesMayOpen(lot(3, { deletedAt: new Date(NOW - 1000) }), NOW)).toBe(false);
  });

  test('UNE pièce protégée ferme tout le lot', () => {
    const one = lot(3);
    expect(piecesMayOpen({ ...one, attachments: one.attachments!.map((a, i) => (i === 2 ? { ...a, isBlurred: true } : a)) }, NOW)).toBe(false);
  });
});

describe('soleSaveablePieceOf — « Enregistrer » au menu d’un message à UNE pièce (#10599)', () => {
  test('une photo seule s’enregistre depuis le menu du message', () => {
    expect(soleSaveablePieceOf(lot(1), NOW)?.id).toBe('a-1');
  });

  test('un vocal ou un fichier seul aussi — iOS compte toute pièce', () => {
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1', 'audio/mp4')] }, NOW)?.id).toBe('a-1');
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1', 'application/pdf')] }, NOW)?.id).toBe('a-1');
  });

  test('zéro ou deux pièces : rien — un lot s’enregistre pièce par pièce', () => {
    expect(soleSaveablePieceOf(lot(0), NOW)).toBeNull();
    expect(soleSaveablePieceOf(lot(2), NOW)).toBeNull();
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1'), piece('a-2', 'audio/mp4')] }, NOW)).toBeNull();
  });

  test('jamais sur une vue unique, un flou (même révélé), un chiffré, un éphémère ou un supprimé', () => {
    expect(soleSaveablePieceOf(lot(1, { isViewOnce: true }), NOW)).toBeNull();
    expect(soleSaveablePieceOf(lot(1, { isBlurred: true }), NOW)).toBeNull();
    expect(soleSaveablePieceOf(lot(1, { isEncrypted: true }), NOW)).toBeNull();
    expect(soleSaveablePieceOf(lot(1, { expiresAt: new Date(NOW + 3_600_000) }), NOW)).toBeNull();
    expect(soleSaveablePieceOf(lot(1, { deletedAt: new Date(NOW - 1000) }), NOW)).toBeNull();
  });

  test('la protection se lit aussi sur la PIÈCE', () => {
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1', 'image/jpeg', { isBlurred: true })] }, NOW)).toBeNull();
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1', 'image/jpeg', { isViewOnce: true })] }, NOW)).toBeNull();
  });

  test('un envoi encore local, ou une pièce sans fichier, ne s’enregistre pas', () => {
    expect(soleSaveablePieceOf(lot(1, { id: 'cid_123' }), NOW)).toBeNull();
    expect(soleSaveablePieceOf({ ...lot(1), attachments: [piece('a-1', 'image/jpeg', { fileUrl: '' })] }, NOW)).toBeNull();
  });
});

describe('« Ajouter au Kernel » (#22603)', () => {
  const offers = { save: true, react: true, reply: true, compose: false, share: true };
  const idsOf = (offered: typeof offers, keeps: boolean) => pieceMenuItems({ offers: offered, deletable: false, keeps }).map(({ id }) => id);

  test('juste après « Enregistrer », quand la passerelle sert le Kernel à ce compte', () => {
    expect(idsOf(offers, true)).toEqual(['pieceReply', 'pieceForward', 'pieceSave', 'pieceKeep', 'wholeMessage']);
    expect(idsOf(offers, false)).not.toContain('pieceKeep');
  });

  test('jamais sur une pièce que la loi de sortie retient', () => {
    expect(idsOf({ ...offers, save: false }, true)).not.toContain('pieceKeep');
  });
});
