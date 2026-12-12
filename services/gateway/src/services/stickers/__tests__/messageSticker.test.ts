/**
 * Sticker de message (#4823) — validation d'entrée, relecture et hoist.
 *
 * Miroir de `sharedPlace.test.ts` : la même doctrine (« le client n'envoie
 * JAMAIS de `metadata` brut ») vaut pour le sticker, et les mêmes trois
 * fonctions la portent. Les bornes sont testées UNE par UNE parce que la
 * première qui tombe nomme la règle perdue.
 */
import { parseMessageSticker, stickerFromMetadata, hoistStickerOnto, writableMessageSticker, markAdmittedSticker, carriesStickerReference } from '../messageSticker';
import { previewStickerOf } from '../../../routes/conversations/utils/last-message-media';
import { MESSAGE_STICKER_ANIMATIONS } from '@meeshy/shared/types/message-sticker';

describe('parseMessageSticker', () => {
  it('accepte une décoration complète', () => {
    expect(parseMessageSticker({
      templateId: 'love.heart-01',
      slots: { title: ' Bravo ', name: 'Alice' },
      animation: 'heartbeat',
    })).toEqual({
      templateId: 'love.heart-01',
      slots: { title: 'Bravo', name: 'Alice' },
      animation: 'heartbeat',
    });
  });

  it('accepte un sticker de bibliothèque seul, désigné par son identifiant (#7938)', () => {
    expect(parseMessageSticker({ stickerId: ' 65f0c0ffee0000000000abcd ' })).toEqual({ stickerId: '65f0c0ffee0000000000abcd' });
  });

  it('rejette un stickerId qui n’est pas un ObjectId', () => {
    expect(parseMessageSticker({ stickerId: 'not-an-id' })).toBeNull();
    expect(parseMessageSticker({ stickerId: 42 })).toBeNull();
    expect(parseMessageSticker({ emoji: '🎉', stickerId: '65f0c0ffee0000000000abc' })).toBeNull();
  });

  it('accepte un emoji seul', () => {
    expect(parseMessageSticker({ emoji: ' 🎉 ' })).toEqual({ emoji: '🎉' });
  });

  it('rend null sans gabarit ni emoji', () => {
    expect(parseMessageSticker({ slots: { a: 'b' }, animation: 'pulse' })).toBeNull();
    expect(parseMessageSticker({ templateId: '   ', emoji: '' })).toBeNull();
    expect(parseMessageSticker({})).toBeNull();
    expect(parseMessageSticker(null)).toBeNull();
    expect(parseMessageSticker([])).toBeNull();
    expect(parseMessageSticker('🎉')).toBeNull();
  });

  it('rejette un templateId hors forme ou trop long', () => {
    expect(parseMessageSticker({ templateId: '.leading-dot' })).toBeNull();
    expect(parseMessageSticker({ templateId: 'has space' })).toBeNull();
    expect(parseMessageSticker({ templateId: 'a'.repeat(65) })).toBeNull();
    expect(parseMessageSticker({ templateId: 42 })).toBeNull();
  });

  it('rejette un emoji trop long ou non-chaîne', () => {
    expect(parseMessageSticker({ emoji: 'x'.repeat(17) })).toBeNull();
    expect(parseMessageSticker({ emoji: 42 })).toBeNull();
  });

  it('rejette trop de slots, une clé hors forme ou une valeur trop longue', () => {
    const tooMany = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, 'v']));
    expect(parseMessageSticker({ templateId: 't', slots: tooMany })).toBeNull();
    expect(parseMessageSticker({ templateId: 't', slots: { 'Bad-Key': 'v' } })).toBeNull();
    expect(parseMessageSticker({ templateId: 't', slots: { ok: 'x'.repeat(201) } })).toBeNull();
    expect(parseMessageSticker({ templateId: 't', slots: { ok: 42 } })).toBeNull();
    expect(parseMessageSticker({ templateId: 't', slots: ['a'] })).toBeNull();
  });

  it('omet des slots vides plutôt que de servir un objet vide', () => {
    expect(parseMessageSticker({ templateId: 't', slots: {} })).toEqual({ templateId: 't' });
    expect(parseMessageSticker({ templateId: 't', slots: { a: '   ' } })).toEqual({ templateId: 't' });
  });

  it('accepte les onze animations et rejette toute autre', () => {
    for (const animation of MESSAGE_STICKER_ANIMATIONS) {
      expect(parseMessageSticker({ emoji: '🎉', animation })).toEqual({ emoji: '🎉', animation });
    }
    expect(parseMessageSticker({ emoji: '🎉', animation: 'explode' })).toBeNull();
    expect(parseMessageSticker({ emoji: '🎉', animation: 7 })).toBeNull();
  });

  it('ignore tout champ inconnu — copie blanchie, jamais un spread', () => {
    const forged = {
      templateId: 't',
      postReplyTo: { id: 'volé' },
      trackingLinks: [{ url: 'x' }],
      __proto__: { polluted: true },
    };
    const parsed = parseMessageSticker(forged);
    expect(parsed).toEqual({ templateId: 't' });
    expect(Object.keys(parsed as object)).toEqual(['templateId']);
  });
});

describe('stickerFromMetadata', () => {
  it('extrait le bloc sticker', () => {
    expect(stickerFromMetadata({ sticker: { emoji: '🔥', animation: 'pulse' } }))
      .toEqual({ emoji: '🔥', animation: 'pulse' });
  });

  it('rend null quand le bloc est absent ou invalide', () => {
    expect(stickerFromMetadata({})).toBeNull();
    expect(stickerFromMetadata(null)).toBeNull();
    expect(stickerFromMetadata(undefined)).toBeNull();
    expect(stickerFromMetadata([])).toBeNull();
    expect(stickerFromMetadata({ sticker: { animation: 'pulse' } })).toBeNull();
  });
});

describe('hoistStickerOnto', () => {
  it('hisse metadata.sticker en champ racine sans muter l’entité', () => {
    const entity = { id: 'm1', metadata: { sticker: { emoji: '🔥' }, other: 1 } };
    const hoisted = hoistStickerOnto(entity);
    expect(hoisted.sticker).toEqual({ emoji: '🔥' });
    expect(hoisted.metadata).toEqual(entity.metadata);
    expect('sticker' in entity).toBe(false);
  });

  it('ne pose PAS la clé quand le sticker est absent', () => {
    const entity = { id: 'm1', metadata: { location: { latitude: 1, longitude: 2 } } };
    const hoisted = hoistStickerOnto(entity);
    expect('sticker' in hoisted).toBe(false);
    expect(hoisted).toBe(entity);
    const bare = { id: 'm2' };
    expect('sticker' in hoistStickerOnto(bare)).toBe(false);
  });
});

/**
 * #23142 — un sticker voyage par sa RÉFÉRENCE (`StickerRef`, #23141), sans
 * pièce jointe. La référence se lit par la loi partagée (`readStickerRef`) et
 * voyage DANS le champ `sticker`, ce qui lui donne d'un coup les trois
 * transports, le refus en clair d'une conversation chiffrée et chaque surface
 * de lecture. N'est admis que ce que la passerelle sait PROUVER aujourd'hui :
 * un emoji, dont la clé suffit. Un ancien lecteur lit le descripteur hérité :
 * la passerelle y projette le glyphe de l'emoji.
 */
describe('parseMessageSticker — la référence d’un sticker (#23142)', () => {
  const party = { kind: 'emoji', key: '1f389' } as const;

  it('admet une référence d’emoji seule et projette son glyphe pour les anciens lecteurs', () => {
    expect(parseMessageSticker({ ref: party })).toEqual({ emoji: '🎉', ref: { kind: 'emoji', key: '1f389' } });
  });

  it('admet un emoji hérité qui désigne le même emoji, et écrit celui de la référence', () => {
    expect(parseMessageSticker({ emoji: '❤️', ref: { kind: 'emoji', key: '2764-fe0f' } }))
      .toEqual({ emoji: '❤️', ref: { kind: 'emoji', key: '2764-fe0f' } });
    expect(parseMessageSticker({ emoji: '❤', ref: { kind: 'emoji', key: '2764-fe0f' } }))
      .toEqual({ emoji: '❤️', ref: { kind: 'emoji', key: '2764-fe0f' } });
  });

  it('refuse un emoji hérité qui montrerait AUTRE CHOSE que la référence', () => {
    expect(parseMessageSticker({ emoji: '🔥', ref: party })).toBeNull();
  });

  it('refuse une référence d’emoji posée sur un gabarit, des textes ou un sticker de bibliothèque', () => {
    expect(parseMessageSticker({ templateId: 'mee.hello', ref: party })).toBeNull();
    expect(parseMessageSticker({ templateId: 't', slots: { a: 'b' }, ref: party })).toBeNull();
    expect(parseMessageSticker({ stickerId: '65f0c0ffee0000000000abcd', ref: party })).toBeNull();
  });

  it('refuse une référence malformée plutôt que de la tronquer', () => {
    expect(parseMessageSticker({ emoji: '🎉', ref: { kind: 'emoji', key: 'zz' } })).toBeNull();
    expect(parseMessageSticker({ emoji: '🎉', ref: { kind: 'emoji', key: '41' } })).toBeNull();
    expect(parseMessageSticker({ emoji: '🎉', ref: 'emoji/1f389' })).toBeNull();
    expect(parseMessageSticker({ emoji: '🎉', ref: [party] })).toBeNull();
  });

  it('copie la référence champ par champ : rien de ce qui l’accompagne n’atteint la base', () => {
    const parsed = parseMessageSticker({ ref: { ...party, url: 'https://evil.example/x.png', sha256: 'ab' } });
    expect(parsed).toEqual({ emoji: '🎉', ref: { kind: 'emoji', key: '1f389' } });
    expect(Object.keys(parsed?.ref ?? {})).toEqual(['kind', 'key']);
  });

  it.each([
    ['pack', { kind: 'pack', pack: 'mee', rev: 1, key: 'hello', alt: '👋' }],
    ['user', { kind: 'user', id: 'a'.repeat(32), alt: '🙂' }],
    ['provider', { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'abc', title: 'Bravo', width: 200, height: 150 }],
  ])('ne retient pas encore une référence « %s », que rien ne prouve, mais garde le descripteur qui la porte', (_kind, ref) => {
    expect(parseMessageSticker({ emoji: '👋', ref })).toEqual({ emoji: '👋' });
    expect(parseMessageSticker({ templateId: 'mee.hello', emoji: '👋', ref })).toEqual({ templateId: 'mee.hello', emoji: '👋' });
  });

  it('un sticker dont la seule référence n’est pas encore retenue n’existe pas', () => {
    expect(parseMessageSticker({ ref: { kind: 'user', id: 'a'.repeat(32), alt: '🙂' } })).toBeNull();
  });

  it('la relecture de la base rejoue la même loi', () => {
    expect(stickerFromMetadata({ sticker: { ref: party } })).toEqual({ emoji: '🎉', ref: { kind: 'emoji', key: '1f389' } });
    expect(stickerFromMetadata({ sticker: { emoji: '🔥', ref: party } })).toBeNull();
  });
  it('writes the legacy emoji FROM the reference, never the variant the client sent (#23142)', () => {
    expect(parseMessageSticker({ ref: { kind: 'emoji', key: '2764-fe0f' }, emoji: '\u2764\uFE0E' })?.emoji).toBe('\u2764\uFE0F');
  });
});

describe('la référence ADMISE (#23142) : relue en base, jamais forgée par une charge', () => {
  const packRef = { kind: 'pack', pack: 'mee', rev: 3, key: 'coucou', alt: '👋' } as const;

  it('la relecture de la base rend une référence de pack, de bibliothèque ou de fournisseur, seule', () => {
    expect(stickerFromMetadata({ sticker: { ref: packRef } })).toEqual({ emoji: '👋', ref: packRef });
    expect(stickerFromMetadata({ sticker: { emoji: '👋', ref: packRef } })).toEqual({ emoji: '👋', ref: packRef });
    const provider = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'chat', title: 'Chat', width: 10, height: 10 };
    expect(stickerFromMetadata({ sticker: { ref: provider, animation: 'pulse' } })).toEqual({ ref: provider });
  });

  it('une référence stockée à côté d’un descripteur hérité ne se relit pas', () => {
    expect(stickerFromMetadata({ sticker: { ref: packRef, templateId: 'cadre' } })).toBeNull();
    expect(stickerFromMetadata({ sticker: { ref: packRef, emoji: '💩' } })).toBeNull();
  });

  it('une entrée client de pack n’est pas écrite sans être admise, même déguisée', () => {
    expect(writableMessageSticker({ ref: packRef })).toBeNull();
    expect(writableMessageSticker(JSON.parse(JSON.stringify({ ref: packRef, admitted: true })))).toBeNull();
  });

  it('un descripteur marqué par l’admission s’écrit tel quel', () => {
    const admitted = markAdmittedSticker({ ref: packRef });
    expect(writableMessageSticker(admitted)).toBe(admitted);
    expect(writableMessageSticker({ ...admitted })).toBeNull();
  });

  it('une référence bien formée de tout genre est portée ; une malformée ne l’est pas', () => {
    expect(carriesStickerReference({ ref: packRef })).toBe(true);
    expect(carriesStickerReference({ ref: { kind: 'pack', pack: 'mee' } })).toBe(false);
    expect(carriesStickerReference({ templateId: 'cadre' })).toBe(false);
  });

  it('l’aperçu de liste sert la référence d’un message sticker', () => {
    expect(previewStickerOf({ sticker: { ref: packRef } }, { messageWithheld: false, attachments: [] })).toEqual({ emoji: '👋', ref: packRef });
    expect(previewStickerOf({ sticker: { ref: packRef } }, { messageWithheld: true, attachments: [] })).toBeNull();
  });
});
