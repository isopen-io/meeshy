import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { Attachment, Message } from '@/lib/api/types';

import { quotedPreviewOf } from './quoted-preview';

/**
 * #7556 — UNE CITATION MONTRE CE QU'ELLE CITE.
 *
 * Deux défauts, un seul site. `Quote` (`components/message-blocks.tsx`) ne
 * rendait que `quote.content` : répondre à une photo SANS légende produisait
 * une citation VIDE (un filet, un nom, rien), et le texte cité restait en
 * langue d'ORIGINE pendant que le bandeau du composeur, lui, descendait le
 * Prisme (`use-reply-preview.ts`). Le plus trompeur est que la donnée
 * arrivait INTACTE — `decode.ts` décode `attachments` sur `replyTo` et un
 * témoin VERT le garde (`decode.test.ts`) : il prouve le TRANSPORT, pas le
 * PIXEL.
 *
 * Ce module est le SITE UNIQUE de la question « que montre une citation ? » —
 * le miroir de `ConversationViewModel+ReplyReference.swift:49-63`, où la
 * résolution vit elle aussi en un seul endroit. `Quote` et
 * `useReplyToPreview` en sont deux PROJECTIONS : deux descentes serviraient
 * deux langues pour un même message cité, exactement le défaut 2.
 */

const attachment = (partial: Partial<Attachment>): Attachment =>
  ({
    ...attachmentDefaults,
    id: 'a-1',
    messageId: 'm-quoted',
    fileName: 'piece.bin',
    originalName: 'piece.bin',
    mimeType: 'application/octet-stream',
    fileSize: 1024,
    fileUrl: 'https://cdn.meeshy.me/piece.bin',
    uploadedBy: 'u-amina',
    createdAt: '2026-09-23T09:00:00.000Z',
    ...partial,
  }) as Attachment;

const quoted = (partial: Partial<Message> = {}): Message =>
  ({
    id: 'm-quoted',
    conversationId: 'c-a',
    senderId: 'u-amina',
    content: '',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-09-23T09:00:00.000Z'),
    ...partial,
  }) as Message;

const preview = (message: Message, readerLanguages: readonly string[] = ['fr']) =>
  quotedPreviewOf({ quoted: message, readerLanguages, interfaceLanguage: 'fr', viewerId: 'u-viewer' });

const PHOTO = attachment({
  id: 'a-photo',
  mimeType: 'image/jpeg',
  fileName: 'plage.jpg',
  originalName: 'plage.jpg',
  fileUrl: 'https://cdn.meeshy.me/plage.jpg',
  thumbnailUrl: 'https://cdn.meeshy.me/plage-thumb.jpg',
  width: 1024,
  height: 768,
});

const VIDEO = attachment({
  id: 'a-video',
  mimeType: 'video/mp4',
  fileName: 'sortie.mp4',
  originalName: 'sortie.mp4',
  fileUrl: 'https://cdn.meeshy.me/sortie.mp4',
  thumbnailUrl: 'https://cdn.meeshy.me/sortie-thumb.jpg',
  duration: 42_000,
});

const VOCAL = attachment({
  id: 'a-vocal',
  mimeType: 'audio/mp4',
  fileName: 'note.m4a',
  originalName: 'note.m4a',
  fileUrl: 'https://cdn.meeshy.me/note.m4a',
  duration: 12_000,
});

const DOCUMENT = attachment({
  id: 'a-doc',
  mimeType: 'application/pdf',
  fileName: 'contrat.pdf',
  originalName: 'contrat.pdf',
  fileUrl: 'https://cdn.meeshy.me/contrat.pdf',
  pageCount: 4,
});

describe('quotedPreviewOf — un média SANS légende se cite par son genre (#7556)', () => {
  test('une PHOTO sans légende cite « Photo », jamais le vide', () => {
    const result = preview(quoted({ attachments: [PHOTO] }));
    expect(result.text).toBe('Photo');
    expect(result.media?.kind).toBe('image');
  });

  test('une VIDÉO sans légende cite « Vidéo » ET sa durée', () => {
    const result = preview(quoted({ attachments: [VIDEO] }));
    expect(result.text).toBe('Vidéo');
    expect(result.media?.kind).toBe('video');
    expect(result.media?.durationLabel).toBe('0:42');
  });

  test('un VOCAL sans légende cite « Audio » ET sa durée', () => {
    const result = preview(quoted({ attachments: [VOCAL] }));
    expect(result.text).toBe('Audio');
    expect(result.media?.kind).toBe('audio');
    expect(result.media?.durationLabel).toBe('0:12');
  });

  test('un DOCUMENT sans légende cite son NOM (#6122), et n’invente aucune durée', () => {
    const result = preview(quoted({ attachments: [DOCUMENT] }));
    expect(result.text).toBe('contrat.pdf');
    expect(result.media?.kind).toBe('file');
    expect(result.media?.durationLabel).toBeNull();
  });

  test('la LÉGENDE gagne sur le genre — le libellé court est un REPLI, pas un préfixe', () => {
    const result = preview(quoted({ content: 'Regarde ça', attachments: [PHOTO] }));
    expect(result.text).toBe('Regarde ça');
  });

  /** `quotedThumbnailUrl` (`ConversationViewModel+ReplyReference.swift:171-173`). */
  test('la vignette d’une image SANS miniature serveur retombe sur le fichier lui-même', () => {
    const nue = attachment({ id: 'a-nue', mimeType: 'image/png', fileUrl: 'https://cdn.meeshy.me/nue.png' });
    expect(preview(quoted({ attachments: [nue] })).media?.thumbnailSrc).toContain('nue.png');
  });

  test('un VOCAL n’a pas de vignette — son fichier n’est pas une image', () => {
    expect(preview(quoted({ attachments: [VOCAL] })).media?.thumbnailSrc).toBeNull();
  });

  test('aucune pièce jointe ⇒ aucun média, et le texte reste le texte', () => {
    const result = preview(quoted({ content: 'Bonjour' }));
    expect(result.media).toBeNull();
    expect(result.text).toBe('Bonjour');
  });
});

/**
 * LE TÉMOIN DE RANG S'ÉCRIT SUR UN RANG AUTRE QUE LE PREMIER (CLAUDE.md
 * § Prisme, leçon 261) : au rang 1, le court-circuit interdit et la règle
 * juste rendent le MÊME verdict, donc un témoin posé là ne peut pas tomber.
 * Prisme `['de','fr']`, message ANGLAIS, traduction FRANÇAISE disponible ⇒
 * « Bonjour », jamais « Hello ».
 */
describe('quotedPreviewOf — le Prisme descend, la citation ne sert pas l’original (#7556)', () => {
  const anglais = quoted({
    content: 'Hello',
    originalLanguage: 'en',
    translations: [
      {
        id: 't-fr',
        messageId: 'm-quoted',
        sourceLanguage: 'en',
        targetLanguage: 'fr',
        translatedContent: 'Bonjour',
        translationModel: 'medium',
        createdAt: new Date('2026-09-23T09:00:00.000Z'),
      },
    ],
  });

  test('rang 2 servi : le texte cité est la traduction, pas le contenu d’origine', () => {
    const result = preview(anglais, ['de', 'fr']);
    expect(result.text).toBe('Bonjour');
    expect(result.language).toBe('fr');
  });

  test('aucune langue du lecteur n’est traduite ⇒ l’original, à son rang', () => {
    const result = preview(anglais, ['de', 'it']);
    expect(result.text).toBe('Hello');
    expect(result.language).toBe('en');
  });

  test('la langue d’origine concourt à son RANG — elle ne court-circuite pas le rang supérieur', () => {
    // Prisme `['fr','en']` sur un message ANGLAIS traduit en français : un
    // résolveur qui court-circuite sur « la langue d'origine est dans le
    // prisme » rendrait « Hello ».
    expect(preview(anglais, ['fr', 'en']).text).toBe('Bonjour');
  });
});

/**
 * UN MESSAGE CITÉ PROTÉGÉ NE SE TRADUIT PAS ET NE MONTRE RIEN.
 *
 * La passerelle masque déjà la charge (`servedQuotedMessage.ts` : placeholder
 * en `content`, traductions retirées, pièces réduites à leur discriminant) —
 * ce témoin garde le CLIENT, qui ne doit pas rendre ce qu'il reçoit sans le
 * vérifier : `firstAttachmentUrl` du cycle 125 partait, lui aussi, « à côté »
 * d'une garde parfaitement posée.
 */
describe('quotedPreviewOf — une citation protégée ne décrit pas son secret (#7556)', () => {
  const secret = quoted({
    content: '👁️ 🖼️',
    isViewOnce: true,
    attachments: [PHOTO],
  });

  test('ni vignette, ni durée, ni dimensions — le placeholder seul', () => {
    const result = preview(secret);
    expect(result.text).toBe('👁️ 🖼️');
    expect(result.media?.thumbnailSrc).toBeNull();
    expect(result.media?.durationLabel).toBeNull();
  });

  /* Une citation SERVIE arrive déjà masquée ; le bandeau de réponse, lui, cite le message EN MÉMOIRE, texte entier. */
  const SECRET = 'Le code est 4821';
  const voiles: ReadonlyArray<readonly [string, Partial<Message>, string]> = [
    ['le champ « flouté »', { isBlurred: true }, '🌫️'],
    ['le bit « flouté » seul', { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }, '🌫️'],
    ['le champ « vue unique »', { isViewOnce: true }, '👁️'],
    ['le bit « vue unique » seul', { effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE }, '👁️'],
  ];
  for (const [dit, voile, icone] of voiles) {
    test(`un message en mémoire, masqué par ${dit}, ne livre ni son texte ni sa traduction`, () => {
      const nu = { isViewOnce: false, isBlurred: false, attachments: [], content: SECRET, translations: [{ language: 'fr', content: SECRET }] as unknown as Message['translations'] };
      const texte = preview(quoted({ ...nu, ...voile }));
      expect([texte.text, texte.language, texte.isProtected]).toEqual([`${icone} 💬`, '', true]);
      expect(preview(quoted({ ...nu, ...voile, attachments: [PHOTO] })).text).toBe(`${icone} 🖼️`);
    });
  }

  test('un texte qui IMITE un masque sans en être un ne passe pas', () => {
    expect(preview(quoted({ content: `👁️ 🖼️ ${SECRET}`, isBlurred: true })).text).not.toContain(SECRET);
    expect(preview(quoted({ content: '❤️', isBlurred: true })).text).not.toContain('❤️');
  });

  test('aucune langue déclarée sur un placeholder — ce n’est pas du contenu', () => {
    expect(preview(secret).language).toBe('');
  });

  test('le bitfield SEUL suffit à déclarer la protection (`effectFlags`)', () => {
    const parBitfield = quoted({
      content: '🌫️ 🖼️',
      effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED,
      attachments: [PHOTO],
    });
    expect(preview(parBitfield).media?.thumbnailSrc).toBeNull();
  });

  /** `mediaMayTravel` (passerelle) : les DEUX niveaux déclarent — le MESSAGE et la PIÈCE. */
  test('une PIÈCE à vue unique dans un message ordinaire retient aussi sa vignette', () => {
    const photoSecrete = attachment({ ...PHOTO, isViewOnce: true } as Partial<Attachment>);
    const result = preview(quoted({ content: 'Devine', attachments: [photoSecrete] }));
    expect(result.text).toBe('Devine');
    expect(result.media?.thumbnailSrc).toBeNull();
  });
});

/**
 * L'ÉTIQUETTE ACCESSIBLE RÉUTILISE `attachmentSegments`
 * (`message-a11y-label.ts`) — pas une seconde écriture : « un second
 * vocabulaire ferait dire deux choses différentes à l'œil et à l'oreille pour
 * un même état ».
 */
describe('quotedPreviewOf — l’inventaire parlé vient du site unique (#7556)', () => {
  test('une photo et une vidéo s’annoncent dans le vocabulaire de la rangée', () => {
    expect(preview(quoted({ attachments: [PHOTO, VIDEO] })).inventory).toEqual(['1 image', '1 vidéo']);
  });

  test('un message cité PROTÉGÉ n’annonce aucun inventaire — le voile le remplace', () => {
    expect(preview(quoted({ content: '👁️ 🖼️', isViewOnce: true, attachments: [PHOTO] })).inventory).toEqual([]);
  });
});

/**
 * LA PIÈCE NOMMÉE PRIME (#7881, #6164) — répondre au 2e vocal d'un message
 * qui en porte deux : la passerelle sert `replyTo.attachmentReplyTo =
 * { attachmentId, kind }` (`servedQuotedMessage.ts`), iOS l'élit
 * (`citing` prime sur le représentatif). Le web citait la PREMIÈRE pièce :
 * « Audio 0:09 » au-dessus d'une réponse au vocal de 0:12.
 */
describe('quotedPreviewOf — la pièce NOMMÉE prime sur la première', () => {
  const twoPieces = (): Message =>
    Object.assign(
      quoted({
        attachments: [
          attachment({ id: 'a-1', mimeType: 'image/png', fileName: 'p.png', originalName: 'p.png' }),
          attachment({ id: 'a-2', mimeType: 'audio/wav', fileName: 'v.wav', originalName: 'v.wav', duration: 12_000 }),
        ],
      }),
      { attachmentReplyTo: { attachmentId: 'a-2', kind: 'audio' } },
    );

  test('la citation montre la pièce visée, pas la première', () => {
    const preview = quotedPreviewOf({ quoted: twoPieces(), readerLanguages: ['fr'], interfaceLanguage: 'fr', viewerId: 'u-viewer' });
    expect(preview.media?.kind).toBe('audio');
    expect(preview.media?.durationLabel).toBe('0:12');
  });

  /* #9911 — aligné sur iOS : une pièce nommée qui a disparu ne se remplace
     JAMAIS par sa voisine. La citation dit seulement sa NATURE, que
     l'instantané gravé par la passerelle garde (`attachmentReplyTo.kind`). */
  test('une pièce nommée ABSENTE ne retombe pas sur la première : seule sa nature reste', () => {
    const orphan = Object.assign(
      quoted({ attachments: [attachment({ id: 'a-1', mimeType: 'image/png', thumbnailUrl: 'https://cdn.meeshy.me/t.png' })] }),
      { attachmentReplyTo: { attachmentId: 'a-9', kind: 'audio' } },
    );
    const media = quotedPreviewOf({ quoted: orphan, readerLanguages: ['fr'], interfaceLanguage: 'fr', viewerId: 'u-viewer' }).media;
    expect(media?.kind).toBe('audio');
    expect(media?.label).toBe('Audio');
    expect(media?.thumbnailSrc).toBeNull();
    expect(media?.placeholderSrc).toBeNull();
    expect(media?.openable).toBeNull();
    expect(media?.fileSrc).toBeNull();
    expect(media?.frame).toBeNull();
    expect(media?.more).toBe(0);
  });

  test('une nature inconnue ou un lieu disparus se disent « Fichier »', () => {
    const orphan = Object.assign(quoted({ attachments: [PHOTO] }), { attachmentReplyTo: { attachmentId: 'a-9', kind: 'location' } });
    expect(quotedPreviewOf({ quoted: orphan, readerLanguages: ['fr'], interfaceLanguage: 'fr', viewerId: null }).media?.kind).toBe('file');
  });
});

/**
 * #9911 — LA CITATION DIT COMBIEN DE PIÈCES PORTE LE MESSAGE. Citer un message
 * de sept photos montrait la première, seule, comme si elle était tout le
 * message ; `more` compte les AUTRES pièces, que la peau affiche « +N ».
 */
describe('quotedPreviewOf — « +N » sur la citation d’un message à plusieurs pièces (#9911)', () => {
  const pieces = (count: number): readonly Attachment[] =>
    Array.from({ length: count }, (_, i) => ({ ...PHOTO, id: `a-${i + 1}` }));

  test('sept photos citées en entier : la première, et six de plus', () => {
    expect(preview(quoted({ attachments: pieces(7) })).media?.more).toBe(6);
  });

  test('une seule pièce : rien de plus', () => {
    expect(preview(quoted({ attachments: pieces(1) })).media?.more).toBe(0);
  });

  test('une pièce NOMMÉE vise une pièce, pas le lot : rien de plus', () => {
    const named = Object.assign(quoted({ attachments: pieces(7) }), { attachmentReplyTo: { attachmentId: 'a-3', kind: 'image' } });
    expect(preview(named).media?.more).toBe(0);
  });

  test('flouté ou chiffré : aucun « +N », aucune vignette', () => {
    for (const protection of [{ isBlurred: true }, { isEncrypted: true }] as const) {
      const media = preview(quoted({ content: '🔒', attachments: pieces(7), ...protection })).media;
      expect(media?.more).toBe(0);
      expect(media?.thumbnailSrc).toBeNull();
      expect(media?.openable).toBeNull();
    }
  });

  test('un message protégé ne dit pas combien de pièces il cache', () => {
    expect(preview(quoted({ content: '👁️ 🖼️', isViewOnce: true, attachments: pieces(7) })).media?.more).toBe(0);
  });

  /* #9915 — la passerelle ne sert que QUATRE pièces du message cité, et dit à
     côté combien de tuiles il porte en tout (`visualAttachmentCount`). */
  test('six photos servies par la passerelle (quatre pièces + le compte) : « +5 », pas « +3 »', () => {
    const served = Object.assign(quoted({ attachments: pieces(4) }), { visualAttachmentCount: 6 });
    expect(preview(served).media?.more).toBe(5);
  });

  test('sans compte servi (ancienne passerelle), les pièces servies font foi', () => {
    expect(preview(quoted({ attachments: pieces(4) })).media?.more).toBe(3);
  });

  test('un compte servi plus petit que les pièces ne les retranche pas', () => {
    const served = Object.assign(quoted({ attachments: pieces(4) }), { visualAttachmentCount: 2 });
    expect(preview(served).media?.more).toBe(3);
  });
});

/**
 * #7929 (complément porteur du 2026-09-25) — LA RÉPONSE À UNE PIÈCE UNIQUE
 * montre une MINIATURE aussi large que la carte de story, dont la hauteur
 * suit le rapport d'aspect ORIGINAL du média. `frame` est la moitié DONNÉE de
 * cette règle : le cadre existe pour une image ou une vidéo seule (ou la pièce
 * NOMMÉE d'un carrousel), jamais pour un média protégé — ses dimensions
 * décrivent un contenu que le lecteur n'a pas le droit de voir.
 */
describe('quotedPreviewOf — le cadre d’une pièce unique citée (#7929)', () => {
  const photo = (dims: { readonly width?: number; readonly height?: number; readonly id?: string } = {}) =>
    attachment({
      id: dims.id ?? 'a-photo',
      mimeType: 'image/jpeg',
      fileUrl: `https://cdn.meeshy.me/${dims.id ?? 'a-photo'}.jpg`,
      ...(dims.width === undefined ? {} : { width: dims.width }),
      ...(dims.height === undefined ? {} : { height: dims.height }),
    });

  test('une photo PAYSAGE seule : le rapport largeur / hauteur du média, mesuré', () => {
    expect(preview(quoted({ attachments: [photo({ width: 1200, height: 900 })] })).media?.frame).toEqual({
      aspectRatio: 1200 / 900,
      measured: true,
    });
  });

  test('une photo PORTRAIT seule : le rapport du média, mesuré', () => {
    expect(preview(quoted({ attachments: [photo({ width: 900, height: 1600 })] })).media?.frame).toEqual({
      aspectRatio: 900 / 1600,
      measured: true,
    });
  });

  test('une vidéo seule : le cadre existe aussi, même sans vignette servie', () => {
    const clip = attachment({ id: 'a-clip', mimeType: 'video/mp4', fileUrl: 'https://cdn.meeshy.me/c.mp4', width: 160, height: 90 });
    expect(preview(quoted({ attachments: [clip] })).media?.frame).toEqual({ aspectRatio: 160 / 90, measured: true });
  });

  test('sans dimensions : repli CARRÉ, déclaré non mesuré', () => {
    expect(preview(quoted({ attachments: [photo()] })).media?.frame).toEqual({ aspectRatio: 1, measured: false });
  });

  test('la pièce NOMMÉE d’un carrousel est une pièce unique : son propre rapport', () => {
    const carrousel = Object.assign(
      quoted({ attachments: [photo({ width: 1200, height: 900, id: 'a-1' }), photo({ width: 900, height: 1600, id: 'a-2' })] }),
      { attachmentReplyTo: { attachmentId: 'a-2', kind: 'image' } },
    );
    expect(preview(carrousel).media?.frame).toEqual({ aspectRatio: 900 / 1600, measured: true });
  });

  test('un carrousel cité EN ENTIER garde la petite vignette : aucun cadre', () => {
    const carrousel = quoted({ attachments: [photo({ width: 1200, height: 900, id: 'a-1' }), photo({ id: 'a-2' })] });
    expect(preview(carrousel).media?.frame).toBeNull();
  });

  test('un vocal n’a pas de cadre', () => {
    const vocal = attachment({ id: 'a-v', mimeType: 'audio/mp4', fileUrl: 'https://cdn.meeshy.me/v.m4a' });
    expect(preview(quoted({ attachments: [vocal] })).media?.frame).toBeNull();
  });

  test('un média PROTÉGÉ ne livre ni cadre ni rapport, au niveau du message comme de la pièce', () => {
    expect(preview(quoted({ isViewOnce: true, attachments: [photo({ width: 1200, height: 900 })] })).media?.frame).toBeNull();
    const floue = { ...photo({ width: 1200, height: 900 }), isBlurred: true } as Attachment;
    expect(preview(quoted({ attachments: [floue] })).media?.frame).toBeNull();
  });

  test('un rapport extrême est borné : jamais plus haut que la scène de story (9:16), jamais plus plat que 3:1', () => {
    expect(preview(quoted({ attachments: [photo({ width: 100, height: 1000 })] })).media?.frame?.aspectRatio).toBe(9 / 16);
    expect(preview(quoted({ attachments: [photo({ width: 4000, height: 500 })] })).media?.frame?.aspectRatio).toBe(3);
  });
});

/**
 * #7926 — UNE CITATION D'UN MESSAGE SUPPRIMÉ NE DIT PLUS CE QU'IL DISAIT.
 * `message:deleted` pose `deletedAt` sur la citation embarquée
 * (`realtime-message-mutations.ts`) ; la citation rend alors le libellé du
 * catalogue — jamais l'ancien texte, ni sa traduction, ni sa pièce jointe,
 * même si une charge en garde encore une trace.
 */
describe('quotedPreviewOf — un message cité SUPPRIMÉ', () => {
  const gone = quoted({
    content: 'Le code est 4521',
    translations: [{ targetLanguage: 'en', translatedContent: 'The code is 4521' } as unknown as Message['translations'][number]],
    attachments: [PHOTO],
    deletedAt: '2026-09-25T10:00:00.000Z' as unknown as Date,
  });

  test('le libellé « Message supprimé » remplace le texte', () => {
    expect(preview(gone).text).toBe('Message supprimé');
  });

  test('ni traduction, ni vignette, ni inventaire ne voyagent', () => {
    const shown = preview(gone, ['en', 'fr']);
    expect(shown.text).toBe('Message supprimé');
    expect(shown.media).toBeNull();
    expect(shown.inventory).toEqual([]);
  });
});

/**
 * #8631 — UNE CITATION SCELLÉE PARCE QUE L'ÉPHÉMÈRE A EXPIRÉ POUR SON LECTEUR
 * n'a pas été SUPPRIMÉE. La passerelle la sert sous la forme d'une suppression
 * datée de l'échéance du lecteur, et y joint `expiresAt` = cette même date
 * (`sealedQuotedMessage`) ; le scellement local (`tombstoneQuotesOf`, à
 * l'expiration ou à la consommation d'une flamme-œil) en fait autant.
 */
describe('quotedPreviewOf — un éphémère cité ÉCHU pour son lecteur', () => {
  const sealedAt = '2026-09-25T10:00:00.000Z' as unknown as Date;
  const lapsed = quoted({ content: '', translations: [], attachments: [], deletedAt: sealedAt, expiresAt: sealedAt });

  test('dit « Message éphémère expiré », pas « Message supprimé »', () => {
    expect(preview(lapsed).text).toBe('Message éphémère expiré');
  });

  test('dans la langue du lecteur', async () => {
    await loadInterfaceCatalog('en');
    expect(quotedPreviewOf({ quoted: lapsed, readerLanguages: ['en'], interfaceLanguage: 'en', viewerId: null }).text).toBe('Ephemeral message expired');
  });

  test('rien ne voyage, comme une suppression', () => {
    const shown = preview(lapsed);
    expect(shown.media).toBeNull();
    expect(shown.inventory).toEqual([]);
    expect(shown.isProtected).toBe(true);
  });

  test('une suppression AVANT l’échéance reste « Message supprimé »', () => {
    const deletedEarly = quoted({ deletedAt: sealedAt, expiresAt: '2026-09-25T11:00:00.000Z' as unknown as Date });
    expect(preview(deletedEarly).text).toBe('Message supprimé');
  });
});

/**
 * #8233 (jumelle web de #8230) — UNE CITATION D'AUDIO OU DE VIDÉO MONTRE SON
 * APERÇU ET S'OUVRE. Deux faits de plus sortent du site unique : le FICHIER
 * (`fileSrc`, pour la première image d'une vidéo sans vignette et la lecture
 * d'un vocal) et la PIÈCE qu'on ouvre (`openable`). Tous deux retenus par la
 * MÊME protection que la vignette : une pièce protégée ne livre ni l'un ni
 * l'autre, au niveau du message comme de la pièce.
 */
describe('quotedPreviewOf — le fichier et la pièce ouvrable d’une citation (#8233)', () => {
  const sansVignette = attachment({ ...VIDEO, thumbnailUrl: '' });

  test('une vidéo SANS vignette serveur livre son fichier, pour en tirer la première image', () => {
    const media = preview(quoted({ attachments: [sansVignette] })).media;
    expect(media?.thumbnailSrc).toBeNull();
    expect(media?.fileSrc).toContain('sortie.mp4');
  });

  test('un vocal livre son fichier, pour se jouer depuis la citation', () => {
    expect(preview(quoted({ attachments: [VOCAL] })).media?.fileSrc).toContain('note.m4a');
  });

  test('une image et un document ne livrent aucun fichier : la vignette suffit, un PDF ne se lit pas', () => {
    expect(preview(quoted({ attachments: [PHOTO] })).media?.fileSrc).toBeNull();
    expect(preview(quoted({ attachments: [DOCUMENT] })).media?.fileSrc).toBeNull();
  });

  test('image, vidéo et vocal s’ouvrent — la pièce citée elle-même', () => {
    for (const piece of [PHOTO, VIDEO, VOCAL]) {
      expect(preview(quoted({ attachments: [piece] })).media?.openable?.id).toBe(piece.id);
    }
  });

  test('un document ne s’ouvre pas depuis la citation : il n’a pas d’aperçu', () => {
    expect(preview(quoted({ attachments: [DOCUMENT] })).media?.openable).toBeNull();
  });

  test('une pièce sans fichier ne promet aucune ouverture', () => {
    expect(preview(quoted({ attachments: [attachment({ ...VIDEO, fileUrl: '' })] })).media?.openable).toBeNull();
  });

  test('un message cité PROTÉGÉ ne livre ni fichier ni pièce ouvrable', () => {
    const media = preview(quoted({ content: '👁️ 🎬', isViewOnce: true, attachments: [sansVignette] })).media;
    expect(media?.fileSrc).toBeNull();
    expect(media?.openable).toBeNull();
  });

  test('une PIÈCE protégée dans un message ordinaire ne livre ni fichier ni pièce ouvrable', () => {
    const floute = attachment({ ...VOCAL, isBlurred: true } as Partial<Attachment>);
    const media = preview(quoted({ content: 'Écoute', attachments: [floute] })).media;
    expect(media?.fileSrc).toBeNull();
    expect(media?.openable).toBeNull();
  });
});

describe('#17441 — la citation d’un avis se dit dans la langue du lecteur', () => {
  const missedCall = { kind: 'call', callId: 'c-1', initiatorId: 'u-ama', callType: 'audio', outcome: 'missed', durationSeconds: 0, bytesTotal: null, bytesEstimated: false, networkQuality: null };
  const cite = (message: Message, viewerId: string | null = 'u-viewer') =>
    quotedPreviewOf({ quoted: message, readerLanguages: ['en'], interfaceLanguage: 'en', viewerId });

  test('un appel cité depuis le fil (métadonnée) dit son issue, vue du lecteur — jamais le repli français', () => {
    const notice = quoted({ messageType: 'system', messageSource: 'system', content: 'Appel manqué', metadata: missedCall } as Partial<Message>);
    expect(cite(notice).text).toBe('Missed call');
    expect(cite(notice, 'u-ama').text).toBe('Unanswered call');
    expect(cite(notice).language).toBe('');
    expect(cite(notice).media).toBeNull();
  });

  test('une citation servie par la passerelle porte l’avis sous `notice` : même texte', () => {
    const served = quoted({ messageType: 'system', content: 'Bob a quitté la conversation', notice: { kind: 'member-left', actor: { participantId: 'p-b', displayName: 'Bob' } } } as Partial<Message>);
    expect(cite(served).text).toBe('Bob left the conversation');
  });

  test('sans métadonnée lisible (ancienne passerelle), la citation retombe sur le texte servi', () => {
    const legacy = quoted({ messageType: 'system', content: 'Appel manqué' } as Partial<Message>);
    expect(cite(legacy).text).toBe('Appel manqué');
  });

  test('un message ordinaire qui porterait une clé d’avis n’est pas un avis', () => {
    const text = quoted({ messageType: 'text', content: 'Salut', originalLanguage: 'en', notice: { kind: 'member-left', actor: { participantId: 'p-b', displayName: 'Bob' } } } as Partial<Message>);
    expect(cite(text).text).toBe('Salut');
  });
});

/**
 * #6122 — UNE CITATION SANS TEXTE DIT CE QUE LA PIÈCE PORTE : le nom d'un
 * fichier, la transcription d'un vocal dans la langue du lecteur. Jamais
 * pour une pièce protégée : ni nom, ni durée, ni transcription.
 */
describe('quotedPreviewOf — une citation sans texte dit ce que la pièce porte (#6122)', () => {
  const vocalTraduit = attachment({
    id: 'a-vocal-fr',
    mimeType: 'audio/mp4',
    fileName: 'note.m4a',
    originalName: 'note.m4a',
    fileUrl: 'https://cdn.meeshy.me/note.m4a',
    duration: 12_000,
    transcription: {
      type: 'audio',
      transcribedText: 'Hello world',
      language: 'en',
      confidence: 0.9,
      source: 'whisper',
    },
    translations: {
      fr: {
        type: 'audio',
        transcription: 'Bonjour le monde',
        createdAt: new Date('2026-09-23T09:00:00.000Z'),
      },
    },
  });

  test('un vocal cité sans texte montre sa transcription française pour un lecteur [de, fr] — rang ≠ 1', () => {
    const result = preview(quoted({ attachments: [vocalTraduit] }), ['de', 'fr']);
    expect(result.text).toBe('Bonjour le monde');
    expect(result.media?.kind).toBe('audio');
    expect(result.media?.durationLabel).toBe('0:12');
  });

  test('un fichier sans aucun nom retombe sur « Fichier »', () => {
    const piece = attachment({ id: 'a-anonyme', mimeType: 'application/pdf', fileName: '', originalName: '' });
    expect(preview(quoted({ attachments: [piece] })).text).toBe('Fichier');
  });

  test('sans originalName, le nom servi est fileName', () => {
    const piece = attachment({
      id: 'a-note',
      mimeType: 'application/pdf',
      fileName: 'note.pdf',
      originalName: '',
      fileUrl: 'https://cdn.meeshy.me/note.pdf',
    });
    expect(preview(quoted({ attachments: [piece] })).text).toBe('note.pdf');
  });

  test('une pièce protégée ne fuit ni nom, ni durée, ni transcription', () => {
    const secret = attachment({
      ...vocalTraduit,
      id: 'a-vocal-secret',
      isViewOnce: true,
    } as Partial<Attachment>);
    const result = preview(quoted({ attachments: [secret] }));
    expect(result.text).toBe('Audio');
    expect(result.text).not.toContain('Bonjour');
    expect(result.media?.durationLabel).toBeNull();
    expect(result.media?.thumbnailSrc).toBeNull();

    const fichierSecret = attachment({ ...DOCUMENT, isViewOnce: true } as Partial<Attachment>);
    expect(preview(quoted({ attachments: [fichierSecret] })).text).toBe('Fichier');
  });

  /* La loi de sortie (`contentExitLaw`) dit la nature, pas la date : l'échéance servie est ABSENTE tant que le
     décompte du lecteur n'a pas démarré, et la transcription est une copie durable qui survivrait au message. */
  const { EPHEMERAL, EPHEMERAL_AFTER_READ } = MESSAGE_EFFECT_FLAGS;
  const flames: ReadonlyArray<readonly [string, Partial<Message>]> = [
    ['le bit éphémère seul', { effectFlags: EPHEMERAL }],
    ['le bit « après lecture » seul', { effectFlags: EPHEMERAL_AFTER_READ }],
    ['une durée sans échéance', { ephemeralDuration: 30 }],
    ['une échéance à venir', { expiresAt: new Date('2099-01-01T00:00:00.000Z') }],
    ['une échéance illisible', { expiresAt: 'bientôt' as unknown as Date }],
  ];

  for (const [dit, flame] of flames) {
    test(`un message éphémère, dit par ${dit}, ne livre ni transcription ni nom de fichier`, () => {
      expect(preview(quoted({ attachments: [vocalTraduit], ...flame })).text).toBe('Audio');
      expect(preview(quoted({ attachments: [DOCUMENT], ...flame })).text).toBe('Fichier');
    });
  }

  test('les bits éphémères portés par la SEULE pièce la font taire aussi', () => {
    const flamme = (piece: Attachment) => attachment({ ...piece, effectFlags: EPHEMERAL_AFTER_READ } as Partial<Attachment>);
    expect(preview(quoted({ attachments: [flamme(vocalTraduit)] })).text).toBe('Audio');
    expect(preview(quoted({ attachments: [flamme(DOCUMENT)] })).text).toBe('Fichier');
  });

  /* Le nom d'un contact est le contenu même de sa carte : retenu avec le reste, il ne se dit ni en texte ni à côté. */
  const CARTE = attachment({ id: 'a-carte', mimeType: 'text/vcard', fileName: 'contact_0E9D_Awa Diop.vcf', originalName: 'contact_0E9D8F4C-1111-4222-8333-944455556666_Awa Diop.vcf' });
  const retenues: ReadonlyArray<readonly [string, Partial<Message>]> = [...flames, ['une vue unique', { isViewOnce: true }], ['un flou', { isBlurred: true }]];
  for (const [dit, retenue] of retenues) {
    test(`une carte de visite citée, retenue par ${dit}, ne nomme pas le contact`, () => {
      const result = preview(quoted({ attachments: [CARTE], ...retenue }));
      expect(result.media?.label).toBe('Contact partagé');
      expect(result.text).not.toContain('Awa');
    });
  }

  test('une carte de visite ordinaire dit toujours son contact', () => {
    const result = preview(quoted({ attachments: [CARTE] }));
    expect([result.text, result.media?.label]).toEqual(['Awa Diop', 'Awa Diop']);
  });

  test('le texte ÉCRIT d’un éphémère reste cité : il meurt avec le fil', () => {
    expect(preview(quoted({ content: 'à tout de suite', attachments: [vocalTraduit], effectFlags: EPHEMERAL })).text).toBe('à tout de suite');
  });
});
