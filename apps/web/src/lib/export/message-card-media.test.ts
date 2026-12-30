import { describe, expect, test } from 'bun:test';

import { layoutMessageCard, type CardMediaOp, type CardOp, type Measure, type MessageCardInput } from './message-card-layout';
import { CARD_MEDIA_ARRANGEMENTS, CARD_MEDIA_LAYOUTS } from './message-card-arrangement';
import { CARD_AUDIO_STYLES, formatDuration, layoutCardMedia, normalizePeaks, shortName, type CardAudioWindow, type CardMedia } from './message-card-media';
import { templateOf } from './message-card-templates';
import { formatMediaTime } from '@/lib/view/seek-track';

const measure: Measure = (text, font) => {
  const size = Number(/(\d+)px/.exec(font)?.[1] ?? '10');
  return Array.from(text).length * size * 0.5;
};

const photo = (width = 1200, height = 900): CardMedia => ({ kind: 'image', width, height });
const clip: CardMedia = { kind: 'video', width: 1920, height: 1080 };
const voice: CardMedia = { kind: 'audio', durationMs: 67_000, name: 'note.m4a', peaks: [6, 12, 22, 9, 15] };

const input = (media: readonly CardMedia[], overrides: Partial<MessageCardInput> = {}): MessageCardInput => ({
  quoted: null,
  reply: { author: 'Jacques', text: 'Regarde ça !' },
  handle: 'jacques',
  template: 'aurore.rond.orbite',
  media,
  ...overrides,
});

const mediaOps = (ops: readonly CardOp[]): CardMediaOp[] => ops.filter((op): op is CardMediaOp => op.kind === 'media');
const kinds = (ops: readonly CardOp[]) => ops.map((op) => op.kind);

describe('les médias d’une carte', () => {
  test('une image est posée au-dessus du texte de la réponse, dans la colonne du texte', () => {
    const layout = layoutMessageCard(input([photo()]), measure);
    const [image] = mediaOps(layout.ops);
    const caption = layout.ops.find((op) => op.kind === 'text' && op.text === 'Regarde ça !');
    expect(image?.index).toBe(0);
    expect(image?.x).toBe(96);
    expect(image?.width).toBe(1080 - 2 * 96);
    expect(caption?.kind === 'text' && image !== undefined && caption.y > image.y + image.height).toBe(true);
    expect(layout.regions.map((region) => region.part)).toContain('media');
  });

  test('une vidéo est sa PREMIÈRE IMAGE, marquée du triangle de lecture', () => {
    const layout = layoutMessageCard(input([clip]), measure);
    expect(mediaOps(layout.ops)[0]?.video).toBe(true);
    expect(kinds(layout.ops)).toContain('play');
  });

  test('la MOSAÏQUE range quatre images en deux colonnes ; la cinquième se dit « +1 »', () => {
    const layout = layoutMessageCard(input([photo(), photo(), photo(), photo(), photo()], { mediaArrangement: 'mosaic' }), measure);
    const tiles = mediaOps(layout.ops);
    expect(tiles).toHaveLength(4);
    expect(new Set(tiles.map((tile) => tile.x)).size).toBe(2);
    expect(layout.ops.some((op) => op.kind === 'text' && op.text === '+1')).toBe(true);
  });

  test('UNE SEULE ne montre que la première pièce, en pleine largeur', () => {
    const tiles = mediaOps(layoutMessageCard(input([photo(), photo()], { mediaArrangement: 'single' }), measure).ops);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.width).toBe(1080 - 2 * 96);
  });

  test('chaque place et chaque disposition gardent les médias dans la carte', () => {
    for (const mediaLayout of CARD_MEDIA_LAYOUTS) {
      for (const mediaArrangement of CARD_MEDIA_ARRANGEMENTS) {
        const layout = layoutMessageCard(input([photo(400, 4000), clip, photo()], { mediaLayout, mediaArrangement }), measure);
        const inside = mediaOps(layout.ops).every((tile) => tile.x >= 0 && tile.y >= 0 && tile.y + tile.height <= layout.height && tile.x + tile.width <= layout.width);
        expect({ mediaLayout, mediaArrangement, inside }).toEqual({ mediaLayout, mediaArrangement, inside: true });
      }
    }
  });

  test('l’audio a QUATRE représentations, chacune distincte, toutes avec sa durée ou son onde', () => {
    const shapes = CARD_AUDIO_STYLES.map((audioStyle) => kinds(layoutMessageCard(input([voice], { audioStyle }), measure).ops).join(','));
    expect(new Set(shapes).size).toBe(CARD_AUDIO_STYLES.length);
    for (const audioStyle of CARD_AUDIO_STYLES) {
      const ops = layoutMessageCard(input([voice], { audioStyle }), measure).ops;
      expect(ops.some((op) => op.kind === 'wave' || (op.kind === 'text' && op.text.includes('1:07')))).toBe(true);
    }
  });

  test('un message SANS texte mais avec un média s’image quand même', () => {
    const layout = layoutMessageCard(input([photo()], { reply: { author: 'Jacques', text: '' } }), measure);
    expect(mediaOps(layout.ops)).toHaveLength(1);
    expect(layout.ops.some((op) => op.kind === 'text' && op.text === '')).toBe(false);
  });

  test('en arabe, la vague part de la DROITE', () => {
    const tiles = mediaOps(layoutMessageCard(input([photo(), photo()], { mediaArrangement: 'wave', reply: { author: 'ج', text: 'انظر' } }), measure).ops);
    expect((tiles[0]?.x ?? 0) > (tiles[1]?.x ?? 0)).toBe(true);
  });

  describe('formatDuration — même horloge plancher que le socle (parité iOS, #20606)', () => {
    test('plancher, jamais arrondi au supérieur : une fraction ≥ .5 s ne gagne pas une seconde', () => {
      expect(formatDuration(1_500)).toBe('0:01');
      expect(formatDuration(4_600)).toBe('0:04');
      expect(formatDuration(90_500)).toBe('1:30');
      expect(formatDuration(59_900)).toBe('0:59');
    });

    test('accord byte-à-byte avec le socle formatMediaTime sur tout l’échantillon', () => {
      for (const ms of [0, 400, 500, 999, 1_000, 1_500, 4_400, 4_600, 59_999, 60_000, 90_500, 125_000]) {
        expect(formatDuration(ms)).toBe(formatMediaTime(ms / 1000));
      }
    });

    test('durée non finie ou négative rend « 0:00 », jamais « NaN:NaN »', () => {
      expect(formatDuration(Number.NaN)).toBe('0:00');
      expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
      expect(formatDuration(-1_000)).toBe('0:00');
      expect(formatDuration(0)).toBe('0:00');
    });

    test('minutes sans plafond, secondes toujours sur deux chiffres', () => {
      expect(formatDuration(67_000)).toBe('1:07');
      expect(formatDuration(4_400)).toBe('0:04');
      expect(formatDuration(600_000)).toBe('10:00');
    });
  });

  test('outils : durée lisible, onde normalisée, nom raccourci au milieu', () => {
    expect(formatDuration(67_000)).toBe('1:07');
    expect(formatDuration(4_400)).toBe('0:04');
    expect(Math.max(...normalizePeaks([2, 4, 8]))).toBe(1);
    expect(normalizePeaks([0, 0])).toEqual([0.3, 0.3]);
    const name = shortName('un-tres-long-nom-de-fichier-enregistre-hier.m4a');
    expect(Array.from(name).length).toBeLessThanOrEqual(32);
    expect(name.endsWith('hier.m4a')).toBe(true);
  });
});

describe('le vocal imagé (#8997) — transcription qui défile, minuteur, onde et spectre', () => {
  const segments = [
    { startMs: 0, endMs: 2000, text: 'Un' },
    { startMs: 2000, endMs: 4000, text: 'Deux' },
    { startMs: 4000, endMs: 6000, text: 'Trois' },
    { startMs: 6000, endMs: 8000, text: 'Quatre' },
    { startMs: 8000, endMs: 10000, text: 'Cinq' },
  ];
  const transcribed: CardMedia = { kind: 'audio', durationMs: 67_000, name: 'note.m4a', peaks: [6, 12, 22, 9, 15], transcript: { segments } };
  const texts = (ops: readonly CardOp[]) => ops.filter((op): op is Extract<CardOp, { kind: 'text' }> => op.kind === 'text');
  const transcriptTexts = (ops: readonly CardOp[]) => texts(ops).filter((op) => segments.some((segment) => segment.text === op.text));
  const bold = (op: Extract<CardOp, { kind: 'text' }>) => op.font.startsWith('700 ');
  const window: CardAudioWindow = { startMs: 0, durationMs: 10_000 };

  test('image fixe : les trois premières phrases, aucune active', () => {
    const ops = layoutMessageCard(input([transcribed], { audioStyle: 'onde' }), measure).ops;
    expect(transcriptTexts(ops).map((op) => op.text)).toEqual(['Un', 'Deux', 'Trois']);
    expect(transcriptTexts(ops).every((op) => !bold(op))).toBe(true);
  });

  test('animé : la phrase prononcée à l’instant de l’extrait est active et la fenêtre défile', () => {
    const ops = layoutMessageCard(input([transcribed], { audioStyle: 'onde', audioInstantMs: 5000, audioWindow: window }), measure).ops;
    const shown = transcriptTexts(ops);
    expect(shown.map((op) => op.text)).toEqual(['Deux', 'Trois', 'Quatre']);
    expect(bold(shown.find((op) => op.text === 'Trois') as Extract<CardOp, { kind: 'text' }>)).toBe(true);
    expect(shown.filter((op) => op.text !== 'Trois').every((op) => !bold(op))).toBe(true);
  });

  test('animé : la fenêtre se colle à la fin de la piste, la dernière phrase reste visible', () => {
    const ops = layoutMessageCard(input([transcribed], { audioStyle: 'onde', audioInstantMs: 9500, audioWindow: window }), measure).ops;
    expect(transcriptTexts(ops).map((op) => op.text)).toEqual(['Trois', 'Quatre', 'Cinq']);
  });

  test('animé : un trou de silence garde la phrase précédente active', () => {
    const gapped: CardMedia = {
      kind: 'audio',
      durationMs: 10_000,
      name: 'note.m4a',
      peaks: [1, 2],
      transcript: {
        segments: [
          { startMs: 0, endMs: 2000, text: 'Un' },
          { startMs: 4000, endMs: 6000, text: 'Deux' },
        ],
      },
    };
    const ops = layoutMessageCard(input([gapped], { audioStyle: 'onde', audioInstantMs: 3000, audioWindow: window }), measure).ops;
    const shown = transcriptTexts(ops);
    expect(shown.map((op) => op.text)).toEqual(['Un', 'Deux']);
    expect(bold(shown.find((op) => op.text === 'Un') as Extract<CardOp, { kind: 'text' }>)).toBe(true);
  });

  test('sans transcription, aucun bloc ne se peint — et la bascule masquée ne peint rien non plus', () => {
    expect(transcriptTexts(layoutMessageCard(input([voice], { audioStyle: 'onde' }), measure).ops)).toEqual([]);
    expect(transcriptTexts(layoutMessageCard(input([transcribed], { audioStyle: 'onde', showsTranscript: false }), measure).ops)).toEqual([]);
  });

  test('le minuteur animé dit écoulé / durée de l’extrait ; l’image fixe dit la durée totale', () => {
    const animated = layoutMessageCard(input([transcribed], { audioStyle: 'onde', audioInstantMs: 12_000, audioWindow: { startMs: 0, durationMs: 45_000 } }), measure).ops;
    expect(texts(animated).some((op) => op.text === '0:12 / 0:45')).toBe(true);
    expect(texts(animated).some((op) => op.text === '1:07')).toBe(false);
    const fixed = layoutMessageCard(input([transcribed], { audioStyle: 'onde' }), measure).ops;
    expect(texts(fixed).some((op) => op.text === '1:07')).toBe(true);
    expect(texts(fixed).some((op) => op.text.includes(' / '))).toBe(false);
  });

  test('minuteur masqué : ni écoulé, ni durée totale', () => {
    const ops = layoutMessageCard(input([transcribed], { audioStyle: 'onde', showsTimer: false }), measure).ops;
    expect(texts(ops).some((op) => op.text === '1:07' || op.text.includes(' / '))).toBe(false);
  });

  test('une fenêtre inconnue ne fabrique pas de minuteur animé : la durée totale reste', () => {
    const ops = layoutMessageCard(input([transcribed], { audioStyle: 'onde', audioInstantMs: 12_000 }), measure).ops;
    expect(texts(ops).some((op) => op.text === '1:07')).toBe(true);
  });

  test('la transcription réserve ses trois lignes sous la représentation, et disparaît du bloc quand elle est masquée', () => {
    const { palette } = templateOf('aurore.rond.orbite');
    const block = (showsTranscript: boolean) =>
      layoutCardMedia({
        media: [transcribed],
        painted: [],
        arrangement: 'single',
        audioStyle: 'onde',
        width: 888,
        maxHeight: 2000,
        column: false,
        creditAt: null,
        showsTranscript,
        measure,
        palette,
        rtl: false,
        font: (size, weight) => `${weight} ${size}px sans`,
      });
    expect(block(false).height).toBe(150);
    expect(block(true).height).toBeGreaterThan(150);
  });

  test('la police de transcription suit le choix, et le template quand il est null', () => {
    const chosen = transcriptTexts(layoutMessageCard(input([transcribed], { audioStyle: 'onde', transcriptTypeface: 'affiche' }), measure).ops);
    expect(chosen).toHaveLength(3);
    expect(chosen.every((op) => op.font.includes('Anton'))).toBe(true);
    const template = transcriptTexts(layoutMessageCard(input([transcribed], { audioStyle: 'onde', transcriptTypeface: null }), measure).ops);
    expect(template).toHaveLength(3);
    expect(template.every((op) => op.font.includes('Fredoka'))).toBe(true);
  });

  test('l’échelle de la transcription grandit et rapetisse sa police', () => {
    const doubled = transcriptTexts(layoutMessageCard(input([transcribed], { audioStyle: 'onde', scales: { transcript: 2 } }), measure).ops);
    expect(doubled).toHaveLength(3);
    expect(doubled.every((op) => op.font.includes(' 56px '))).toBe(true);
    const halved = transcriptTexts(layoutMessageCard(input([transcribed], { audioStyle: 'onde', scales: { transcript: 0.5 } }), measure).ops);
    expect(halved).toHaveLength(3);
    expect(halved.every((op) => op.font.includes(' 14px '))).toBe(true);
  });

  describe('onde et spectre restent distincts', () => {
    test('« onde » peint une vague en miroir ; « spectre » peint vingt-quatre bandes, jamais la vague', () => {
      const wave = layoutMessageCard(input([voice], { audioStyle: 'onde' }), measure).ops;
      expect(wave.some((op) => op.kind === 'wave' && op.mirror)).toBe(true);
      expect(wave.some((op) => op.kind === 'spectrum')).toBe(false);
      const spectrum = layoutMessageCard(input([voice], { audioStyle: 'spectre' }), measure).ops;
      const op = spectrum.find((item): item is Extract<CardOp, { kind: 'spectrum' }> => item.kind === 'spectrum');
      expect(op?.bands).toHaveLength(24);
      expect(op?.progress).toBeNull();
      expect(spectrum.some((item) => item.kind === 'wave')).toBe(false);
    });

    test('le spectre animé porte la règle de progression de l’extrait', () => {
      const ops = layoutMessageCard(input([voice], { audioStyle: 'spectre', audioInstantMs: 5000, audioWindow: { startMs: 0, durationMs: 10_000 } }), measure).ops;
      const op = ops.find((item): item is Extract<CardOp, { kind: 'spectrum' }> => item.kind === 'spectrum');
      expect(op?.progress).toBe(0.5);
    });

  });
});
