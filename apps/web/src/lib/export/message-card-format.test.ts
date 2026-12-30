import { describe, expect, test } from 'bun:test';

import {
  INITIAL_MESSAGE_CARD_FORMAT,
  MESSAGE_CARD_FORMAT_KEY,
  parseMessageCardFormat,
  readDefaultMessageCardFormat,
  sameMessageCardFormat,
  writeDefaultMessageCardFormat,
} from './message-card-format';

const legacyToggles = { template: 'manuscrit.plume.fil', showConversationTitle: false, showAuthors: true, showDate: false, anonymizeQuoted: false, anonymizeReply: false };

describe('le format par défaut d’une carte d’export', () => {
  test('s’écrit puis se relit à l’identique', () => {
    const entries = new Map<string, string>();
    const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => void entries.set(key, value) };
    const format = {
      ...INITIAL_MESSAGE_CARD_FORMAT,
      template: 'manuscrit.plume.fil',
      showConversationTitle: true,
      showDate: true,
      quotedIdentity: 'particles',
      aspect: 'landscape',
      header: 'letters',
      authorsAt: 'end',
      tilt: 'left',
      showTimes: true,
      replyIdentity: 'strike',
      kindBadge: 'icon',
      mediaLayout: 'right',
      mediaArrangement: 'hero',
      showsMediaAuthor: true,
      audioStyle: 'spectre',
    } as const;
    writeDefaultMessageCardFormat(storage, format);
    expect(entries.has(MESSAGE_CARD_FORMAT_KEY)).toBe(true);
    expect(readDefaultMessageCardFormat(storage)).toEqual(format);
  });

  test('aucun défaut enregistré ⇒ null, jamais un format inventé', () => {
    expect(readDefaultMessageCardFormat({ getItem: () => null })).toBeNull();
  });

  test('une valeur abîmée ou d’un autre âge retombe sur « aucun défaut »', () => {
    expect(parseMessageCardFormat('{pas du json')).toBeNull();
    expect(parseMessageCardFormat('"aurore"')).toBeNull();
    expect(parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, template: 'neon.rond.orbite' }))).toBeNull();
    expect(parseMessageCardFormat(JSON.stringify({ style: 'aurore', showConversationTitle: false, showAuthors: true, showDate: false }))).toBeNull();
    expect(parseMessageCardFormat(JSON.stringify({ ...legacyToggles, anonymizeReply: 'oui' }))).toBeNull();
  });

  test('un défaut enregistré AVANT l’onglet Frame se relit, complété des réglages par défaut', () => {
    const before = { template: 'manuscrit.plume.fil', showConversationTitle: true, showAuthors: true, showDate: false, anonymizeQuoted: false, anonymizeReply: true };
    expect(parseMessageCardFormat(JSON.stringify(before))).toEqual({ ...INITIAL_MESSAGE_CARD_FORMAT, template: 'manuscrit.plume.fil', showConversationTitle: true, replyIdentity: 'anonymous' });
  });

  test('un masque inconnu se relit « Anonyme » : un format abîmé ne dévoile personne', () => {
    expect(parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, replyIdentity: 'pixels' }))?.replyIdentity).toBe('anonymous');
  });

  test('un réglage de cadre inconnu retombe sur sa valeur par défaut, sans perdre le reste', () => {
    const parsed = parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, aspect: 'cinema', tilt: 12, showDate: true }));
    expect(parsed?.aspect).toBe('auto');
    expect(parsed?.tilt).toBe('none');
    expect(parsed?.showDate).toBe(true);
  });

  test('une disposition d’avant #9236 se relit : la pleine largeur est « une seule », la bande « en vague », au-dessus de la réponse', () => {
    const before = (mediaStyle: string) => parseMessageCardFormat(JSON.stringify({ ...legacyToggles, mediaStyle }));
    expect([before('mosaique'), before('pleine'), before('bande')].map((format) => [format?.mediaLayout, format?.mediaArrangement])).toEqual([
      ['above', 'mosaic'],
      ['above', 'single'],
      ['above', 'wave'],
    ]);
    expect(before('pleine')?.showsMediaAuthor).toBe(false);
  });

  test('les clés d’iOS se relisent — et l’ancienne POSITION « mosaic » d’iOS se relit au-dessus, en mosaïque', () => {
    const ios = parseMessageCardFormat(JSON.stringify({ ...legacyToggles, mediaLayout: 'left', mediaArrangement: 'sine', showsMediaAuthor: true }));
    expect([ios?.mediaLayout, ios?.mediaArrangement, ios?.showsMediaAuthor]).toEqual(['left', 'sine', true]);
    const older = parseMessageCardFormat(JSON.stringify({ ...legacyToggles, mediaLayout: 'mosaic' }));
    expect([older?.mediaLayout, older?.mediaArrangement]).toEqual(['above', 'mosaic']);
  });

  test('le visuel choisi n’est pas un réglage du format : il ne s’enregistre pas', () => {
    expect(Object.keys(INITIAL_MESSAGE_CARD_FORMAT).some((key) => key.startsWith('featured'))).toBe(false);
    expect(Object.keys(INITIAL_MESSAGE_CARD_FORMAT)).not.toContain('mediaStyle');
  });

  test('deux formats égaux champ à champ sont le même format', () => {
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, mediaLayout: 'backdrop' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, mediaArrangement: 'wave' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, showsMediaAuthor: true })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, aspect: 'story' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, kindBadge: 'full' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT })).toBe(true);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, showDate: true })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, quotedIdentity: 'blur' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, template: 'minuit.affiche.fleche' })).toBe(false);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, null)).toBe(false);
  });

  test('la forme et la place du lien se relisent ; un défaut d’avant prend la carte du contenu, sous le texte', () => {
    const kept = parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, linkForm: 'banner', linkPlace: 'above' }));
    expect([kept?.linkForm, kept?.linkPlace]).toEqual(['banner', 'above']);
    const { linkForm: _form, linkPlace: _place, ...before } = INITIAL_MESSAGE_CARD_FORMAT;
    const older = parseMessageCardFormat(JSON.stringify(before));
    expect([older?.linkForm, older?.linkPlace]).toEqual(['content', 'below']);
    expect(sameMessageCardFormat(INITIAL_MESSAGE_CARD_FORMAT, { ...INITIAL_MESSAGE_CARD_FORMAT, linkForm: 'chip' })).toBe(false);
  });

  test('par défaut, les auteurs sont nommés et personne n’est anonymisé', () => {
    expect([INITIAL_MESSAGE_CARD_FORMAT.replyIdentity, INITIAL_MESSAGE_CARD_FORMAT.quotedIdentity]).toEqual(['name', 'name']);
    expect(INITIAL_MESSAGE_CARD_FORMAT.kindBadge).toBe('none');
  });
});

describe('le vocal imagé (#8997) — transcription, minuteur, police et échelles', () => {
  test('par défaut : transcription et minuteur allumés, police du template, échelles identité', () => {
    expect(INITIAL_MESSAGE_CARD_FORMAT.showsTranscript).toBe(true);
    expect(INITIAL_MESSAGE_CARD_FORMAT.showsTimer).toBe(true);
    expect(INITIAL_MESSAGE_CARD_FORMAT.transcriptTypeface).toBeNull();
    expect(INITIAL_MESSAGE_CARD_FORMAT.scales).toEqual({});
  });

  test('un format enregistré AVANT #8997 se relit à l’identique : toggles allumés, police du template, échelles identité', () => {
    const parsed = parseMessageCardFormat(JSON.stringify({ ...legacyToggles, audioStyle: 'spectre' }));
    expect(parsed).toEqual({ ...INITIAL_MESSAGE_CARD_FORMAT, audioStyle: 'spectre' });
    expect([parsed?.showsTranscript, parsed?.showsTimer, parsed?.transcriptTypeface, parsed?.scales]).toEqual([true, true, null, {}]);
  });

  test('les bascules éteintes se relisent éteintes, et la police de transcription choisie se relit', () => {
    const parsed = parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, showsTranscript: false, showsTimer: false, transcriptTypeface: 'affiche' }));
    expect([parsed?.showsTranscript, parsed?.showsTimer, parsed?.transcriptTypeface]).toEqual([false, false, 'affiche']);
  });

  test('une police de transcription inconnue relit le template (null), sans perdre le reste', () => {
    const parsed = parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, transcriptTypeface: 'pixels', showDate: true }));
    expect([parsed?.transcriptTypeface, parsed?.showDate]).toEqual([null, true]);
  });

  test('les échelles se relisent bornées et sans les parties à 100 % ; une clé inconnue est ignorée', () => {
    const parsed = parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, scales: { header: 1.5, media: 3, quote: 1.01, background: 2, reply: 'grand' } }));
    expect(parsed?.scales).toEqual({ header: 1.5, media: 2 });
  });

  test('une forme d’échelles abîmée relit l’identité', () => {
    expect(parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, scales: 'reply' }))?.scales).toEqual({});
    expect(parseMessageCardFormat(JSON.stringify({ ...INITIAL_MESSAGE_CARD_FORMAT, scales: null }))?.scales).toEqual({});
  });

  test('les échelles identité ne s’enregistrent pas ; les autres, sans les parties à 100 %', () => {
    const entries = new Map<string, string>();
    const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => void entries.set(key, value) };
    writeDefaultMessageCardFormat(storage, INITIAL_MESSAGE_CARD_FORMAT);
    const identity = JSON.parse(entries.get(MESSAGE_CARD_FORMAT_KEY) ?? '{}') as Record<string, unknown>;
    expect('scales' in identity).toBe(false);
    writeDefaultMessageCardFormat(storage, { ...INITIAL_MESSAGE_CARD_FORMAT, scales: { reply: 1.5, quote: 1 } });
    const stored = JSON.parse(entries.get(MESSAGE_CARD_FORMAT_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored['scales']).toEqual({ reply: 1.5 });
    expect(readDefaultMessageCardFormat(storage)).toEqual({ ...INITIAL_MESSAGE_CARD_FORMAT, scales: { reply: 1.5 } });
  });

  test('deux formats ne sont pas le même quand seule la transcription, le minuteur, sa police ou une échelle diffère', () => {
    const base = INITIAL_MESSAGE_CARD_FORMAT;
    expect(sameMessageCardFormat(base, { ...base, showsTranscript: false })).toBe(false);
    expect(sameMessageCardFormat(base, { ...base, showsTimer: false })).toBe(false);
    expect(sameMessageCardFormat(base, { ...base, transcriptTypeface: 'didone' })).toBe(false);
    expect(sameMessageCardFormat(base, { ...base, scales: { media: 1.5 } })).toBe(false);
    expect(sameMessageCardFormat(base, { ...base, scales: {} })).toBe(true);
  });
});
