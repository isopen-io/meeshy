import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { attachmentDefaults, message, minutesAgo } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { postMenuEntries } from '@/lib/feed/publication-menu';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog, translateMessagePieces } from '@/lib/i18n-message-pieces-catalog';
import { loadSceneExportCatalog, translateSceneExport } from '@/lib/i18n-scene-export-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { menuScope } from '@/test-support/menu-viewer';

import { inMediaOrder, MEDIA_ACTIONS, PUBLICATION_ACTIONS, type MediaActionId } from './media-actions';
import { messageMenuContextOf, messageMenuItems, type MessageMenuContext, type MessageMenuItem } from './message-actions';
import { pieceMenuItems, type PieceMenuItem } from './message-piece';

/**
 * UN MÉDIA OFFRE LES MÊMES ACTES, SOUS LES MÊMES MOTS (#25205) — partout où on
 * le touche, et comme sur l'iPhone (`MediaPieceActionLaw`,
 * `MessageActionVerb`). Le visualiseur et la carte d'un post se lisent à
 * l'écran dans `media-actions-surfaces.test.tsx`.
 */
const LANGUAGES: readonly { readonly web: InterfaceLanguage; readonly ios: string }[] = [
  { web: 'fr', ios: 'fr' },
  { web: 'en', ios: 'en' },
  { web: 'es', ios: 'es' },
  { web: 'pt', ios: 'pt-BR' },
  { web: 'de', ios: 'de' },
  { web: 'it', ios: 'it' },
  { web: 'ar', ios: 'ar' },
];

type IosCatalog = { readonly strings: Readonly<Record<string, { readonly localizations: Readonly<Record<string, { readonly stringUnit: { readonly value: string } }>> }>> };
const ios = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../../ios/Meeshy/Localizable.xcstrings'), 'utf8')) as IosCatalog;
const iosWord = (key: string, language: string): string | undefined => ios.strings[key]?.localizations[language]?.stringUnit.value;

beforeAll(async () => {
  await Promise.all(LANGUAGES.flatMap(({ web }) => [loadInterfaceCatalog(web), loadMessagePiecesCatalog(web), loadSceneExportCatalog(web)]));
});

const IOS_ORDER: readonly MediaActionId[] = ['react', 'reply', 'forward', 'imager', 'save', 'keep', 'postIt'];

/** La clé du catalogue d'iOS qui porte le mot de chaque acte. */
const IOS_KEYS: Readonly<Record<MediaActionId, string>> = {
  react: 'media.react.title',
  reply: 'action.reply',
  forward: 'forward.title',
  imager: 'message.menu.export',
  save: 'media.save.title',
  keep: 'kernel.keep.action',
  postIt: 'message.postIt.title',
};

const wordOf = (id: MediaActionId, language: InterfaceLanguage): string => {
  const act = MEDIA_ACTIONS[id];
  return act.catalog === 'pieces' ? translateMessagePieces(language, act.labelKey) : translate(language, act.labelKey);
};

const isMediaAction = (id: string): id is MediaActionId => id in MEDIA_ACTIONS;

const PHOTO = { ...attachmentDefaults, id: 'a-1', messageId: 'm-1', mimeType: 'image/jpeg', fileName: 'p.jpg', originalName: 'p.jpg', fileUrl: '/f/p.jpg', fileSize: 1024, uploadedBy: 'u-autre', createdAt: '2026-10-20T09:00:00.000Z' } as Attachment;
const photoMessage = message({ id: 'm-1', senderId: 'u-autre', content: '', originalLanguage: 'fr', translations: [], attachments: [PHOTO], createdAt: minutesAgo(5) });

/** Le menu d'un message à UNE photo, tout offert ; l'acte de chaque entrée, `imager` s'y appelle `export`. */
const messageMenu = (overrides: Partial<MessageMenuContext> = {}) =>
  messageMenuItems({ ...messageMenuContextOf(photoMessage, { now: Date.now(), scope: menuScope() }), canSave: true, canKeep: true, piecesLabels: true, ...overrides });
const actOfMessageItem = (id: string): string => (id === 'export' ? 'imager' : id);

const ALL = { save: true, react: true, reply: true, compose: true, share: true };
const pieceMenu = (keeps = true) => pieceMenuItems({ offers: ALL, deletable: true, keeps });
const PIECE_ACTS: Readonly<Record<string, MediaActionId>> = { pieceReply: 'reply', pieceForward: 'forward', pieceSave: 'save', pieceKeep: 'keep' };

const labelOf = (item: MessageMenuItem | PieceMenuItem, language: InterfaceLanguage): string =>
  item.catalog === 'pieces' ? translateMessagePieces(language, item.labelKey) : translate(language, item.labelKey);

describe('la table des actes d’un média', () => {
  test('l’ordre est celui de l’iPhone, quel que soit l’ordre où une surface remet ses entrées', () => {
    expect(inMediaOrder({ postIt: 'postIt', keep: 'keep', save: 'save', imager: 'imager', forward: 'forward', reply: 'reply', react: 'react' })).toEqual([...IOS_ORDER]);
  });

  test('un acte sans effet est absent', () => {
    expect(inMediaOrder({ save: 'save', keep: undefined, reply: 'reply' })).toEqual(['reply', 'save']);
  });

  test('chaque mot est celui du catalogue d’iOS, à la lettre, dans les sept langues', () => {
    for (const { web, ios: code } of LANGUAGES) {
      expect({ web, words: IOS_ORDER.map((id) => wordOf(id, web)) }).toEqual({ web, words: IOS_ORDER.map((id) => iosWord(IOS_KEYS[id], code) ?? 'ABSENT') });
    }
  });

  test('une publication s’envoie et son média se sauvegarde, avec les mots du fil d’iOS', () => {
    for (const { web, ios: code } of LANGUAGES) {
      expect({ web, words: [translate(web, PUBLICATION_ACTIONS.send), translateSceneExport(web, PUBLICATION_ACTIONS.save)] }).toEqual({ web, words: [iosWord('feed.post.send', code) ?? 'ABSENT', iosWord('feed.reel.save_media', code) ?? 'ABSENT'] });
    }
  });
});

describe('les menus lisent la table', () => {
  test('le menu d’un message et celui d’une pièce offrent les mêmes actes d’une photo, dans le même ordre', () => {
    const ofMessage = messageMenu().map(({ id }) => actOfMessageItem(id)).filter(isMediaAction);
    const ofPiece = pieceMenu().flatMap(({ id }) => PIECE_ACTS[id] ?? []);
    expect(ofMessage).toEqual(['reply', 'forward', 'imager', 'save', 'keep']);
    // « Imager » fait une carte du message, jamais d'une seule de ses pièces : comme sur l'iPhone, elle n'est pas au menu d'une pièce.
    expect(ofPiece).toEqual(ofMessage.filter((id) => id !== 'imager'));
  });

  test('un même acte y porte le même mot, dans les sept langues', () => {
    for (const { web } of LANGUAGES) {
      const ofMessage = messageMenu().flatMap((item) => {
        const id = actOfMessageItem(item.id);
        return isMediaAction(id) ? [[id, labelOf(item, web)]] : [];
      });
      const ofPiece = pieceMenu().flatMap((item) => {
        const id = PIECE_ACTS[item.id];
        return id === undefined ? [] : [[id, labelOf(item, web)]];
      });
      expect({ web, words: ofMessage }).toEqual({ web, words: ofMessage.map(([id]) => [id, wordOf(id as MediaActionId, web)]) });
      expect({ web, words: ofPiece }).toEqual({ web, words: ofPiece.map(([id]) => [id, wordOf(id as MediaActionId, web)]) });
    }
  });

  test('« Supprimer le média » et « Tout le message » d’une pièce sont ceux de l’iPhone', () => {
    const [remove, whole] = pieceMenu().slice(-2);
    for (const { web, ios: code } of LANGUAGES) {
      expect({ web, words: [labelOf(remove!, web), labelOf(whole!, web)] }).toEqual({ web, words: [iosWord('action.delete_media', code) ?? 'ABSENT', iosWord('message.piece.wholeMessage', code) ?? 'ABSENT'] });
    }
  });

  test('le menu d’un post range ses actes dans le même ordre', () => {
    const POST_ACTS: Readonly<Record<string, MediaActionId>> = { share: 'forward', imager: 'imager', saveMedia: 'save', keep: 'keep' };
    const entries = postMenuEntries({ viewerId: 'u-me', authorId: 'u-other', isDetail: false, hasText: true, canShare: true, canSave: true, viewerIsAdministrator: false, canSaveScene: true, canImage: true, canKeep: true });
    expect(entries.flatMap((entry) => POST_ACTS[entry] ?? [])).toEqual(['forward', 'imager', 'save', 'keep']);
  });

  test('sans Kernel, aucun menu ne le propose', () => {
    expect(messageMenu({ canKeep: false }).map(({ id }) => id)).not.toContain('keep');
    expect(pieceMenu(false).map(({ id }) => id)).not.toContain('pieceKeep');
  });
});
