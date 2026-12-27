import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import type { Attachment, Message } from '@/lib/api/types';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { Delivery } from './message';
import { composeMessageLabel, saysContent } from './message-a11y-label';

type Sender = NonNullable<Message['sender']>;

const senderOf = (name: string, type: 'user' | 'anonymous' = 'user'): Sender =>
  ({ userId: 'u-x', displayName: name, isOnline: false, type }) as unknown as Sender;

const message = (partial: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c-a',
    senderId: 'u-bruno',
    content: 'Bonjour',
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
    createdAt: new Date('2026-09-10T09:02:00.000Z'),
    sender: senderOf('Bruno Bêta'),
    ...partial,
  }) as Message;

/** Une variante SANS `sender` — jamais `sender: undefined` (`exactOptionalPropertyTypes`
 * refuse la valeur `undefined` sur une propriété optionnelle déjà typée sans elle). */
const messageWithoutSender = (partial: Partial<Message> = {}): Message => {
  const { sender: _drop, ...rest } = message(partial);
  return rest as Message;
};

const attachment = (partial: Partial<Attachment> = {}): Attachment =>
  ({
    id: 'a1',
    mimeType: 'image/jpeg',
    ...partial,
  }) as Attachment;

/**
 * LE TÉMOIN DE L'ORDRE — l'exemple exact de la spécification #5774 (travail
 * 2/3) : un message reçu avec citation, 2 images, 1 audio, modifié, épinglé,
 * 2 réactions rend UN SEUL libellé, dans l'ordre iOS.
 */
describe('composeMessageLabel — #11375, la modification d’un modérateur se prononce', () => {
  test('« modifié par un modérateur » à la place de « modifié »', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ isEdited: true, editedById: 'u-mod', editedByRole: 'MODERATOR' }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });
    expect(label).toBe('Bruno Bêta, Bonjour, 09:02, modifié par un modérateur');
  });
});

describe('composeMessageLabel — un message d’une intelligence artificielle le dit (#24282)', () => {
  const spoken = (partial: Partial<Message>, language: InterfaceLanguage, delivery: Delivery | null = null) =>
    composeMessageLabel({ message: message(partial), isMine: false, servedText: 'Bonjour', delivery, protection: 'standard', language });

  test('dans la langue du lecteur, et pour ces messages-là seulement', async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('en')]);
    expect(spoken({ messageSource: 'agent' }, 'fr')).toContain('Généré par IA');
    expect(spoken({ messageSource: 'agent' }, 'en')).toContain('AI-generated');
    expect(spoken({ messageSource: 'user' }, 'fr')).not.toContain('Généré par IA');
  });
});

describe('composeMessageLabel — l’ordre iOS', () => {
  test('reçu, citation, texte, médias, heure, modifié, épinglé, réactions', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({
        replyTo: message({ id: 'q1', sender: senderOf('Amina Diallo') }),
        isEdited: true,
        pinnedAt: new Date('2026-09-10T09:00:00.000Z'),
        reactionSummary: { '👍': 2 },
        attachments: [attachment(), attachment(), attachment({ id: 'a3', mimeType: 'audio/mpeg' })],
      }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).toBe('Bruno Bêta, réponse à Amina Diallo, Bonjour, 2 images, 1 audio, 09:02, modifié, épinglé, réactions : 👍 2');
  });

  test('un message à SOI : le nom est ABSENT, l’accusé est présent', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message(),
      isMine: true,
      servedText: 'Bonjour',
      delivery: 'read',
    });

    expect(label).toBe('Bonjour, 09:02, lu');
    expect(label).not.toContain('Bruno');
  });

  test('un envoi ÉCHOUÉ (`delivery: null`) ne porte AUCUN mot d’accusé', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message(),
      isMine: true,
      servedText: 'Bonjour',
      delivery: null,
    });

    expect(label).toBe('Bonjour, 09:02');
  });

  test('sans sender connu, sur un message d’autrui : « expéditeur inconnu » absent du libellé racine, mais présent en citation', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: messageWithoutSender({ replyTo: messageWithoutSender({ id: 'q2' }) }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    // Pas mien ⇒ AUCUN mot d'accusé, quel que soit `delivery` (iOS : « accusé
    // si à moi » seulement — `BubbleFooter.swift` ne peint jamais la coche
    // d'un message reçu). L'auteur de citation inconnu reprend « l'expéditeur »
    // (`quote.sender.unknown`, le même que le pied de citation) depuis 93w.
    expect(label).toBe('réponse à l’expéditeur, Bonjour, 09:02');
  });

  test('éphémère : le badge apparaît quand `expiresAt` est posé', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ expiresAt: new Date('2026-09-10T10:00:00.000Z') }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).toContain('éphémère');
  });

  /* #8635 — la protection se DIT au lecteur d'écran, dans la langue du
     lecteur : la flamme-œil n'a ni capsule ni décompte (son filigrane est
     muet), et le mot « éphémère » était du français en dur, gaté sur
     `expiresAt` seul — un éphémère à durée servi sans échéance se taisait. */
  const label = (partial: Partial<Message>, extra: Partial<Parameters<typeof composeMessageLabel>[0]> = {}) =>
    composeMessageLabel({ language: 'fr', protection: 'standard', message: message(partial), isMine: false, servedText: 'Bonjour', delivery: 'sent', ...extra });

  test('flamme-œil : « Message éphémère, disparaît après lecture »', () => {
    expect(label({ effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ })).toContain(
      'Message éphémère, disparaît après lecture',
    );
  });

  test('éphémère à durée, sans échéance servie : « Message éphémère »', () => {
    expect(label({ ephemeralDuration: 300 })).toContain('Message éphémère');
  });

  test('flou RÉVÉLÉ : « Flouté » ; vue unique RÉVÉLÉE : « Vue unique »', () => {
    const revealed = { phase: { phase: 'revealed', until: Number.MAX_SAFE_INTEGER } } as const;
    expect(label({ isBlurred: true }, { protection: 'veiled', ...revealed })).toContain('Flouté');
    expect(label({ isViewOnce: true }, { protection: 'viewOnce', ...revealed })).toContain('Vue unique');
  });

  test('flou AU REPOS : le substitut suffit, pas de doublon', () => {
    expect(label({ isBlurred: true }, { protection: 'veiled' })).not.toContain('Flouté');
  });

  test('dans la langue du lecteur', async () => {
    await loadInterfaceCatalog('en');
    const flame = MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ;
    expect(label({ effectFlags: flame }, { language: 'en' })).toContain('Ephemeral message, disappears after reading');
  });

  test('un texte SERVI vide (média-seul) n’ajoute AUCUN segment texte vide', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ attachments: [attachment({ mimeType: 'video/mp4' })] }),
      isMine: false,
      servedText: '',
      delivery: 'sent',
    });

    expect(label).toBe('Bruno Bêta, 1 vidéo, 09:02');
  });

  test('des réactions à ZÉRO sont filtrées (compte retombé à zéro après retrait)', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ reactionSummary: { '👍': 0 } }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).not.toContain('réactions');
  });
});

/**
 * 95w (#20326) — les DEUX derniers segments à PLURIEL (`attachmentSegments`,
 * `reactionsSegment`) descendent le catalogue. FR byte-identique ; un lecteur
 * EN/AR entend les comptes et les réactions dans SA langue.
 */
describe('composeMessageLabel — comptes de pièces et réactions (95w, #20326)', () => {
  const withMedia = (language: InterfaceLanguage, mimeTypes: readonly string[], reactions?: Record<string, number>) =>
    composeMessageLabel({
      language,
      protection: 'standard',
      message: message({
        content: '',
        attachments: mimeTypes.map((mimeType, index) => attachment({ id: `a${index}`, mimeType })),
        ...(reactions ? { reactionSummary: reactions } : {}),
      }),
      isMine: false,
      servedText: '',
      delivery: 'sent',
    });

  test('FR byte-identique : « 2 images, 1 audio », « réactions : 👍 2 »', async () => {
    await loadInterfaceCatalog('fr');
    const label = withMedia('fr', ['image/jpeg', 'image/png', 'audio/mpeg'], { '👍': 2 });
    expect(label).toBe('Bruno Bêta, 2 images, 1 audio, 09:02, réactions : 👍 2');
  });

  test('FR : fichier et contact au singulier/pluriel', async () => {
    await loadInterfaceCatalog('fr');
    expect(withMedia('fr', ['application/pdf'])).toContain('1 fichier');
    expect(withMedia('fr', ['application/pdf', 'application/zip'])).toContain('2 fichiers');
  });

  test('EN : « 2 videos, 1 audio », jamais « vidéos » ; « reactions: 👍 2 »', async () => {
    await loadInterfaceCatalog('en');
    const label = withMedia('en', ['video/mp4', 'video/webm', 'audio/mpeg'], { '👍': 2 });
    expect(label).toContain('2 videos');
    expect(label).toContain('1 audio');
    expect(label).toContain('reactions: 👍 2');
    expect(label).not.toContain('vidéo');
    expect(label).not.toContain('réactions');
  });

  test('EN : « 1 image », « 2 files », « 1 contact »', async () => {
    await loadInterfaceCatalog('en');
    expect(withMedia('en', ['image/jpeg'])).toContain('1 image');
    expect(withMedia('en', ['application/pdf', 'application/zip'])).toContain('2 files');
    expect(withMedia('en', ['application/pdf'])).not.toContain('1 fichier');
  });

  test('AR : « 1 صورة » (pas « 1 image ») ; réactions « التفاعلات: 👍 2 »', async () => {
    await loadInterfaceCatalog('ar');
    const label = withMedia('ar', ['image/jpeg'], { '👍': 2 });
    expect(label).toContain('1 صورة');
    expect(label).toContain('التفاعلات: 👍 2');
    expect(label).not.toContain('réactions');
  });
});


/**
 * LA PROTECTION GOUVERNE LE LIBELLÉ (revue #5774) — le défaut mesuré sur
 * `/c/c-protection` : `aria-label="Amina Diallo, Le code du coffre est
 * 4817-2290., 10:14"` sur une rangée FLOUTÉE. Le nom accessible est une
 * charge comme une autre : ce que la protection retire au pixel, elle doit
 * le retirer là aussi (leçon 275 du CLAUDE.md racine).
 */
describe('composeMessageLabel — la protection', () => {
  const SECRET = 'Le code du coffre est 4817-2290.';

  test('voilé : le texte servi ne fuit JAMAIS, le placeholder le remplace', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ isBlurred: true, content: SECRET }),
      isMine: false,
      servedText: SECRET,
      delivery: null,
      protection: 'veiled',
    });
    expect(label.includes(SECRET)).toBe(false);
    expect(label).toBe('Bruno Bêta, Contenu masqué, 09:02');
  });

  test('voilé : l inventaire des pièces jointes ne fuit pas non plus', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ isViewOnce: true, attachments: [attachment()] }),
      isMine: false,
      servedText: '',
      delivery: null,
      protection: 'veiled',
    });
    expect(label.includes('image')).toBe(false);
  });

  test('vue unique : la phrase de sa puce, jamais son contenu ni ses pièces, jamais « supprimé » (#7580)', () => {
    const cases = [
      ['viewOnce', 'Bruno Bêta, Message à vue unique, touchez pour afficher, 09:02'],
      ['opened', 'Bruno Bêta, Message à vue unique, déjà ouvert, 09:02'],
    ] as const;
    for (const [protection, expected] of cases) {
      const label = composeMessageLabel({ language: 'fr',
        message: message({ isViewOnce: true, content: SECRET, attachments: [attachment()] }),
        isMine: false,
        servedText: SECRET,
        delivery: null,
        protection,
      });
      expect(label).toBe(expected);
    }
  });

  test('supprimé / expiré : le tombstone SEUL, rien de la rangée', () => {
    const cases = [
      ['deleted', 'Message supprimé'],
      ['expired', 'Message éphémère expiré'],
    ] as const;
    for (const [protection, expected] of cases) {
      const label = composeMessageLabel({ language: 'fr',
        message: message({ content: SECRET, attachments: [attachment()] }),
        isMine: false,
        servedText: SECRET,
        delivery: null,
        protection,
      });
      expect(label).toBe(expected);
    }
  });

  test('standard : le libellé reste celui de la spécification, inchangé', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message(),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toBe('Bruno Bêta, Bonjour, 09:02');
  });
});

/**
 * **UNE RANGÉE QUI NE PEINT PAS SA CITATION NE LA PRONONCE PAS** (#7092) —
 * le SECOND VOCABULAIRE que le doc-comment de `PROTECTED_LABEL` dit vouloir
 * éviter, pris en défaut sur le segment de citation : la rangée retenue rend
 * `ProtectionNotice` et la rangée voilée AU REPOS rend son substitut — ni
 * l'une ni l'autre ne monte le `Quote` (`protected-content.tsx`, la matrice
 * `rendersContent`) — pendant que le libellé annonçait « réponse à Amina
 * Diallo ». L'œil et l'oreille ne disaient pas la même chose.
 *
 * LA CONTRE-ÉPREUVE EST INDISPENSABLE, et c'est le dernier témoin de ce bloc :
 * un témoin écrit sur le SEUL cas au repos verdirait sur une suppression pure
 * et simple du segment. Le cas RÉVÉLÉ — la phase où `rendersContent` monte les
 * enfants — doit continuer de le porter.
 */
describe('saysContent — la rangée ne déclare la langue que d’un texte qu’elle dit (#26430)', () => {
  const says = (protection: Parameters<typeof saysContent>[0]['protection'], extra: Partial<Parameters<typeof saysContent>[0]> = {}) => saysContent({ message: message(), protection, ...extra });

  test('un message ordinaire, ou voilé puis révélé, dit son texte', () => {
    expect(says('standard')).toBe(true);
    expect(says('veiled', { phase: { phase: 'revealed', until: Number.MAX_SAFE_INTEGER } })).toBe(true);
  });

  test('voilé, à vue unique, supprimé, échu ou retenu : ni son texte ni sa langue', () => {
    for (const protection of ['veiled', 'viewOnce', 'opened', 'deleted', 'expired'] as const) expect(says(protection)).toBe(false);
    expect(says('standard', { contentWithheld: true })).toBe(false);
  });
});

describe('composeMessageLabel — la citation suit ce que la rangée PEINT (#7092)', () => {
  const quoted = () => message({ id: 'q1', sender: senderOf('Amina Diallo'), content: 'Le RDV est à 18h' });

  test('RETENU : la rangée rend un constat, pas un `Quote` — le libellé ne prononce aucune citation', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ replyTo: quoted() }),
      isMine: false,
      servedText: '',
      delivery: null,
      protection: 'standard',
      contentWithheld: true,
    });
    expect(label).not.toContain('réponse à');
    expect(label).not.toContain('Amina Diallo');
    expect(label).toBe('Bruno Bêta, Contenu retenu, 09:02');
  });

  test('RETENU sur une réponse à une STORY : « réponse à sa story » ne se prononce pas non plus', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        storyReplyToId: 's1',
        metadata: { postReplyTo: { id: 's1', previewText: 'Le lac', createdAt: '2026-09-10T08:00:00.000Z' } },
      } as Partial<Message>),
      isMine: false,
      servedText: '',
      delivery: null,
      protection: 'standard',
      contentWithheld: true,
    });
    expect(label).not.toContain('réponse à');
  });

  test('VOILÉ AU REPOS : le substitut est seul — la citation n’est ni peinte ni prononcée', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ isBlurred: true, replyTo: quoted() }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'veiled',
      phase: { phase: 'hidden' },
    });
    expect(label).not.toContain('réponse à');
    expect(label).not.toContain('Amina Diallo');
    expect(label).toBe('Bruno Bêta, Contenu masqué, 09:02');
  });

  /** LA CONTRE-ÉPREUVE — verte AVANT comme APRÈS le correctif. */
  test('VOILÉ RÉVÉLÉ : la rangée monte ses enfants, donc le libellé REPREND la citation', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ isBlurred: true, replyTo: quoted() }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'veiled',
      phase: { phase: 'revealed', until: Date.now() + 5000 },
    });
    expect(label).toContain('réponse à Amina Diallo');
  });

  test('STANDARD : rien ne change — la citation reste prononcée', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ replyTo: quoted() }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toBe('Bruno Bêta, réponse à Amina Diallo, Bonjour, 09:02');
  });
});

/**
 * « SANS COMPTE » DANS LE LIBELLÉ (revue #5935, défauts majeurs 1/4) — le
 * masque `aria-hidden` posé sur `[data-identity]` (`focal-row.tsx`) retire
 * du sous-arbre le glyphe qui portait seul cette information
 * (`role="img"` / `aria-label="Sans compte"`, `GlyphSvg`) : le libellé
 * composé doit donc la porter lui-même, dans l'ordre visuel iOS — AVANT le
 * nom, jamais après (« le fantôme précède le nom », `FocalIdentityHeader
 * .swift:125-128`).
 */
describe('composeMessageLabel — « Sans compte »', () => {
  test('un participant anonymous porte « Sans compte » AVANT son nom', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ sender: senderOf('Invité', 'anonymous') }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).toBe('Sans compte, Invité, Bonjour, 09:02');
  });

  /* 94w (#20326) — le marqueur anonyme descend le catalogue : un lecteur EN
     n'entend plus « Sans compte » en français, mais « Without an account »
     (repris de `linkDetail.stats.anonymous`). */
  test('en anglais : « Without an account », jamais « Sans compte »', async () => {
    await loadInterfaceCatalog('en');
    const label = composeMessageLabel({ language: 'en', protection: 'standard',
      message: message({ sender: senderOf('Invité', 'anonymous') }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).toContain('Without an account');
    expect(label).not.toContain('Sans compte');
  });

  test('un participant `user` ordinaire ne porte JAMAIS « Sans compte »', () => {
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message(),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });

    expect(label).not.toContain('Sans compte');
  });

  test('un message à SOI ne porte jamais « Sans compte », même si `sender.type` est `anonymous`', () => {
    // Cas impossible en pratique (on n'est jamais anonyme de soi-même), mais
    // la garde `!isMine` doit tenir : le segment ne doit dépendre que de
    // `isMine`, jamais uniquement du type du sender.
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ sender: senderOf('Invité', 'anonymous') }),
      isMine: true,
      servedText: 'Bonjour',
      delivery: 'read',
    });

    expect(label).not.toContain('Sans compte');
  });
});

/**
 * T14 — LES ÉTATS DU LOT (#5936) ENTRENT DANS LE LIBELLÉ, sans doubler la
 * lecture : système ⇒ le texte de la notice SEUL ; sticker ⇒ un segment à la
 * place du texte ; lieu ⇒ après les pièces ; story citée ⇒ à la place de
 * « réponse à X » ; transféré ⇒ après épinglé (écart assumé, § 9 Q8).
 */
describe('composeMessageLabel — les états du lot (#5936)', () => {
  test('système : le libellé est le TEXTE de la notice seul, jamais l’auteur', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        messageType: 'system',
        messageSource: 'system',
        content: 'Le chiffrement de bout en bout est activé',
      }),
      isMine: false,
      servedText: 'Le chiffrement de bout en bout est activé',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toBe('Le chiffrement de bout en bout est activé');
    expect(label).not.toContain('Bruno');
  });

  /* LE MASQUE NE SE VOIT PAS À L'OREILLE (#10101) — la pastille « sans compte »
     a quitté l'avis d'arrivée d'un invité, le masque suffit à l'œil ; le
     libellé de la rangée la dit, lui, pour le lecteur d'écran. */
  const joinNotice = (isAnonymous: boolean) =>
    message({
      messageType: 'system',
      messageSource: 'system',
      content: 'Emma a rejoint la conversation',
      metadata: { kind: 'member-joined', participantId: 'p-emma', displayName: 'Emma', isAnonymous, viaShareLink: true },
    });

  test('avis d’arrivée d’un invité : « sans compte » se dit après la phrase', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr',
      message: joinNotice(true),
      isMine: false,
      servedText: 'Emma a rejoint la conversation',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toBe('Emma a rejoint la conversation, sans compte');
  });

  test('avis d’arrivée d’un compte : la phrase seule', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr',
      message: joinNotice(false),
      isMine: false,
      servedText: 'Emma a rejoint la conversation',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toBe('Emma a rejoint la conversation');
  });

  test('sticker : un segment « sticker 🔥 » remplace le texte', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr',
      message: message({ content: '🔥', metadata: { sticker: { emoji: '🔥' } } }),
      isMine: false,
      servedText: '🔥',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('sticker 🔥');
  });

  /* 94w (#20326) — « sticker » descend le catalogue. Le mot ne diffère du
     français qu'en arabe : un lecteur AR entend « ملصق », jamais « sticker ». */
  test('en arabe : « ملصق 🔥 », jamais « sticker »', async () => {
    await loadInterfaceCatalog('ar');
    const label = composeMessageLabel({ language: 'ar',
      message: message({ content: '🔥', metadata: { sticker: { emoji: '🔥' } } }),
      isMine: false,
      servedText: '🔥',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('ملصق 🔥');
    expect(label).not.toContain('sticker');
  });

  test('lieu : « Position : Tour Eiffel » après les pièces jointes', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        content: '',
        messageType: 'location',
        attachments: [attachment()],
        metadata: { location: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel' } },
      }),
      isMine: false,
      servedText: '',
      delivery: 'sent',
      protection: 'standard',
    });
    const attachmentsIndex = label.indexOf('1 image');
    const positionIndex = label.indexOf('Position : Tour Eiffel');
    expect(attachmentsIndex).toBeGreaterThan(-1);
    expect(positionIndex).toBeGreaterThan(attachmentsIndex);
  });

  /* 94w (#20326) — le lieu descend le catalogue. Un lecteur EN entend
     « shared location: Tour Eiffel » (étiquette iOS `a11y.message.location`),
     jamais « Position ». */
  test('en anglais : « shared location: Tour Eiffel », jamais « Position »', async () => {
    await loadInterfaceCatalog('en');
    const label = composeMessageLabel({ language: 'en',
      message: message({
        content: '',
        messageType: 'location',
        metadata: { location: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel' } },
      }),
      isMine: false,
      servedText: '',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('shared location: Tour Eiffel');
    expect(label).not.toContain('Position');
  });

  /* 94w — un lieu SANS nom servi rend le repli seul : FR « lieu partagé »,
     EN « shared location » — jamais « Position :  » tronqué. */
  test('lieu sans nom : repli « lieu partagé » (fr) / « shared location » (en)', async () => {
    const locationNoName = () =>
      message({
        content: '',
        messageType: 'location',
        metadata: { location: { latitude: 48.8584, longitude: 2.2945 } },
      });
    await loadInterfaceCatalog('fr');
    const fr = composeMessageLabel({ language: 'fr', message: locationNoName(),
      isMine: false, servedText: '', delivery: 'sent', protection: 'standard' });
    expect(fr).toContain('lieu partagé');
    expect(fr).not.toContain('Position : ');
    await loadInterfaceCatalog('en');
    const en = composeMessageLabel({ language: 'en', message: locationNoName(),
      isMine: false, servedText: '', delivery: 'sent', protection: 'standard' });
    expect(en).toContain('shared location');
  });

  test('story citée : « réponse à sa story » remplace « réponse à X »', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        storyReplyToId: 'p1',
        metadata: { postReplyTo: { id: 'p1', type: 'STORY', moodEmoji: null, previewText: '', thumbnailUrl: null, createdAt: '' } },
      }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('réponse à sa story');
    expect(label).not.toContain('réponse à Bruno');
  });

  test('story citée : le libellé vient du CATALOGUE — un lecteur anglophone n’entend pas du français (#7881)', async () => {
    await loadInterfaceCatalog('en');
    const label = composeMessageLabel({ language: 'en',
      message: message({
        storyReplyToId: 'p1',
        metadata: { postReplyTo: { id: 'p1', type: 'STORY', moodEmoji: null, previewText: '', thumbnailUrl: null, createdAt: '' } },
      }),
      isMine: false,
      servedText: 'Hello',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('reply to their story');
    expect(label).not.toContain('réponse à sa story');
  });

  test('transféré : « transféré depuis Salon » après « épinglé »', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        pinnedAt: new Date('2026-09-10T09:00:00.000Z'),
        forwardedFromId: 'm-far',
        forwardedFromConversation: { id: 'c1', title: 'Salon', type: 'public' },
      }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
      protection: 'standard',
    });
    const pinnedIndex = label.indexOf('épinglé');
    const forwardedIndex = label.indexOf('transféré depuis Salon');
    expect(pinnedIndex).toBeGreaterThan(-1);
    expect(forwardedIndex).toBeGreaterThan(pinnedIndex);
  });

  test('emoji seul : le texte brut, jamais une traduction', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ content: '👍' }),
      isMine: false,
      servedText: 'pouce levé',
      delivery: 'sent',
      protection: 'standard',
    });
    expect(label).toContain('👍');
    expect(label).not.toContain('pouce levé');
  });
});

/**
 * LES EFFETS DÉCORATIFS (#6175, revue-correction défaut majeur 1) — même
 * discipline que « modifié »/« épinglé » : le badge visuel
 * (`EffectsIndicator`) est `aria-hidden`, ce segment est le SEUL endroit qui
 * les prononce.
 */
describe('composeMessageLabel — les effets décoratifs (#6175)', () => {
  test('aucun effet ⇒ aucun segment « effets »', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({}),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'standard',
    });
    expect(label).not.toContain('effets');
  });

  test('un bit de cycle de vie seul (BLURRED) ⇒ aucun segment « effets »', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({ effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'standard',
    });
    expect(label).not.toContain('effets');
  });

  test('des effets actifs ne s’ÉNUMÈRENT pas (#7596) : ils s’exécutent, l’éphémère reste dit', () => {
    const label = composeMessageLabel({ language: 'fr',
      message: message({
        effectFlags: MESSAGE_EFFECT_FLAGS.CONFETTI | MESSAGE_EFFECT_FLAGS.SPARKLE | MESSAGE_EFFECT_FLAGS.SHAKE,
        expiresAt: new Date('2026-09-10T09:10:00.000Z'),
      }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
      protection: 'standard',
    });
    expect(label).toContain('éphémère');
    expect(label).not.toMatch(/effets|confettis|secousse|scintillant/);
  });
});

/**
 * L'ACCUSÉ SE DIT DANS LA LANGUE DU LECTEUR (92w, a11y/i18n) — `deliveryWord`,
 * une JUMELLE EN DUR EN FRANÇAIS, cède au vocabulaire TRADUIT et PARTAGÉ du pied
 * de rangée (`statusLabel`, `message-status-label`). Un lecteur d'écran
 * anglophone (hispanophone, arabophone…) entendait « lu »/« envoyé » sur SES
 * propres messages pendant que tout le reste du libellé descendait le catalogue ;
 * et la jumelle avait même divergé EN français — « distribué » là où le pied dit
 * « remis » pour l'état `delivered`.
 */
describe('composeMessageLabel — l’accusé reprend le vocabulaire traduit du pied (92w)', () => {
  const mine = (delivery: Delivery | null, language: InterfaceLanguage): string =>
    composeMessageLabel({ language, protection: 'standard', message: message(), isMine: true, servedText: 'Bonjour', delivery });

  test('dans la langue du lecteur : l’anglais entend « read »/« sent », jamais « lu »/« envoyé »', async () => {
    await loadInterfaceCatalog('en');
    expect(mine('read', 'en')).toBe('Bonjour, 09:02, read');
    expect(mine('read', 'en')).not.toContain('lu');
    expect(mine('sent', 'en')).toBe('Bonjour, 09:02, sent');
  });

  test('en français, `delivered` reprend « remis » du pied (fini la jumelle « distribué »)', async () => {
    await loadInterfaceCatalog('fr');
    expect(mine('delivered', 'fr')).toBe('Bonjour, 09:02, remis');
    expect(mine('delivered', 'fr')).not.toContain('distribué');
  });

  test('non-régression française : pending/sent/read inchangés ; rien sur un message d’autrui', async () => {
    await loadInterfaceCatalog('fr');
    expect(mine('pending', 'fr')).toBe('Bonjour, 09:02, en cours d’envoi');
    expect(mine('sent', 'fr')).toBe('Bonjour, 09:02, envoyé');
    expect(mine('read', 'fr')).toBe('Bonjour, 09:02, lu');
    const received = composeMessageLabel({ language: 'fr', protection: 'standard', message: message(), isMine: false, servedText: 'Bonjour', delivery: 'read' });
    expect(received).toBe('Bruno Bêta, Bonjour, 09:02');
  });
});

/**
 * « RÉPONSE À », « MODIFIÉ », « ÉPINGLÉ » DESCENDENT LE CATALOGUE (93w,
 * a11y/i18n — suite de 92w, issue #20326) — trois segments restaient EN DUR EN
 * FRANÇAIS dans `composeMessageLabel`, invisibles pour un francophone mais
 * entendus en français par un lecteur d'écran EN/ES/PT/DE/IT/AR sur SES propres
 * messages. Ils réutilisent le vocabulaire déjà traduit :
 *  - « réponse à {auteur} » → `message.replyTo.a11y`, l'auteur inconnu reprenant
 *    `quote.sender.unknown` (= « l'expéditeur »), le MÊME que le « sauter vers »
 *    du pied de citation (`message-blocks.tsx:744`) ;
 *  - « modifié » / « épinglé » → `message.edited.a11y` / `message.pinned.a11y`,
 *    FR byte-identique, les six autres langues portées de l'iOS déjà relu
 *    (`a11y.message.edited` / `a11y.message.pinned`).
 */
describe('composeMessageLabel — réponse/modifié/épinglé descendent le catalogue (93w)', () => {
  const quoted = (): Message => message({ id: 'q', sender: senderOf('Amina Diallo') });

  test('FR byte-identique : « réponse à Amina Diallo », « modifié », « épinglé »', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: message({ replyTo: quoted(), isEdited: true, pinnedAt: new Date('2026-09-10T09:00:00.000Z') }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
    });
    expect(label).toBe('Bruno Bêta, réponse à Amina Diallo, Bonjour, 09:02, modifié, épinglé');
  });

  test('en anglais, les trois segments se disent dans la langue du lecteur', async () => {
    await loadInterfaceCatalog('en');
    const label = composeMessageLabel({ language: 'en', protection: 'standard',
      message: message({ replyTo: quoted(), isEdited: true, pinnedAt: new Date('2026-09-10T09:00:00.000Z') }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
    });
    expect(label).toBe('Bruno Bêta, replying to Amina Diallo, Bonjour, 09:02, edited, pinned');
    expect(label).not.toContain('modifié');
    expect(label).not.toContain('épinglé');
    expect(label).not.toContain('réponse à');
  });

  test('auteur de citation inconnu : reprend « l’expéditeur » (quote.sender.unknown), plus jamais « expéditeur inconnu » en dur', async () => {
    await loadInterfaceCatalog('fr');
    const label = composeMessageLabel({ language: 'fr', protection: 'standard',
      message: messageWithoutSender({ replyTo: messageWithoutSender({ id: 'q2' }) }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: 'sent',
    });
    expect(label).toBe('réponse à l’expéditeur, Bonjour, 09:02');
    expect(label).not.toContain('expéditeur inconnu');
  });

  test('un modérateur garde « modifié par un modérateur » (inchangé), jamais le simple « modifié »', async () => {
    await loadInterfaceCatalog('en');
    const label = composeMessageLabel({ language: 'en', protection: 'standard',
      message: message({ isEdited: true, editedById: 'u-mod', editedByRole: 'MODERATOR' }),
      isMine: false,
      servedText: 'Bonjour',
      delivery: null,
    });
    expect(label).toContain('edited by a moderator');
    expect(label).not.toBe('Bruno Bêta, Bonjour, 09:02, edited');
  });
});
