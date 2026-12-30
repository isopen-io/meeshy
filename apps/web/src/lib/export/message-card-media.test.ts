import { describe, expect, test } from 'bun:test';

import { layoutMessageCard, type CardMediaOp, type CardOp, type Measure, type MessageCardInput } from './message-card-layout';
import { CARD_MEDIA_ARRANGEMENTS, CARD_MEDIA_LAYOUTS } from './message-card-arrangement';
import { CARD_AUDIO_STYLES, formatDuration, normalizePeaks, shortName, type CardMedia } from './message-card-media';
import { formatMediaTime } from '@/lib/view/seek-track';

const measure: Measure = (text, font) => {
  const size = Number(/(\d+)px/.exec(font)?.[1] ?? '10');
  return Array.from(text).length * size * 0.5;
};

const photo = (width = 1200, height = 900): CardMedia => ({ kind: 'image', width, height });
const clip: CardMedia = { kind: 'video', width: 1920, height: 1080 };
const voice: CardMedia = { kind: 'audio', durationMs: 67_000, name: 'note.m4a', peaks: [6, 12, 22, 9, 15] };
/** Cinq phrases horodatées, dix secondes chacune — de quoi voir la fenêtre bouger. */
const spoken: CardMedia = {
  kind: 'audio',
  durationMs: 50_000,
  name: 'note.m4a',
  peaks: [6, 12, 22, 9, 15],
  transcript: {
    segments: [
      { startMs: 0, endMs: 10_000, text: 'Première phrase.' },
      { startMs: 10_000, endMs: 20_000, text: 'Deuxième phrase.' },
      { startMs: 20_000, endMs: 30_000, text: 'Troisième phrase.' },
      { startMs: 30_000, endMs: 40_000, text: 'Quatrième phrase.' },
      { startMs: 40_000, endMs: 50_000, text: 'Cinquième phrase.' },
    ],
  },
};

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

  const textsOf = (ops: readonly CardOp[]): readonly string[] => ops.flatMap((op) => (op.kind === 'text' ? [op.text] : []));
  const textOpOf = (ops: readonly CardOp[], text: string) => ops.find((op): op is Extract<CardOp, { kind: 'text' }> => op.kind === 'text' && op.text === text);

  test('le spectre n’est pas une onde : vingt-quatre bandes, une progression, jamais l’op « wave »', () => {
    const spectrumOps = layoutMessageCard(input([voice], { audioStyle: 'spectre' }), measure).ops;
    const waveOps = layoutMessageCard(input([voice], { audioStyle: 'onde' }), measure).ops;
    expect(waveOps.some((op) => op.kind === 'wave')).toBe(true);
    expect(waveOps.some((op) => op.kind === 'spectrum')).toBe(false);
    expect(spectrumOps.some((op) => op.kind === 'wave')).toBe(false);
    const spectrum = spectrumOps.find((op) => op.kind === 'spectrum') as unknown as { readonly bands?: unknown; readonly progress?: unknown } | undefined;
    expect(spectrum).toBeDefined();
    expect(Array.isArray(spectrum?.bands) && spectrum.bands.length).toBe(24);
    expect(spectrum?.progress).toBeNull();
    const animated = layoutMessageCard(input([voice], { audioStyle: 'spectre', audioInstantMs: 12_000, audioWindow: { startMs: 0, durationMs: 45_000 } }), measure).ops;
    const animatedSpectrum = animated.find((op) => op.kind === 'spectrum') as unknown as { readonly progress?: unknown } | undefined;
    expect(typeof animatedSpectrum?.progress === 'number' ? animatedSpectrum.progress : null).toBeCloseTo(12 / 45, 2);
  });

  test('image fixe : les trois premières phrases de la transcription servie, pas la suite', () => {
    const texts = textsOf(layoutMessageCard(input([spoken]), measure).ops);
    expect(texts).toContain('Première phrase.');
    expect(texts).toContain('Deuxième phrase.');
    expect(texts).toContain('Troisième phrase.');
    expect(texts).not.toContain('Quatrième phrase.');
    expect(texts).not.toContain('Cinquième phrase.');
  });

  test('la bascule transcription coupée retire tout le bloc, le son restant peint', () => {
    const ops = layoutMessageCard(input([spoken], { showsTranscript: false }), measure).ops;
    expect(textsOf(ops)).not.toContain('Première phrase.');
    expect(ops.some((op) => op.kind === 'wave')).toBe(true);
  });

  test('sans transcription, aucun bloc ne s’invente sous le son', () => {
    const texts = textsOf(layoutMessageCard(input([voice]), measure).ops);
    expect(texts.some((text) => text.includes('phrase'))).toBe(false);
  });

  test('le minuteur animé dit écoulé / durée de l’extrait ; en fixe, la durée seule', () => {
    const animated = textsOf(layoutMessageCard(input([voice], { audioInstantMs: 12_000, audioWindow: { startMs: 0, durationMs: 45_000 } }), measure).ops);
    expect(animated).toContain('0:12 / 0:45');
    const still = textsOf(layoutMessageCard(input([voice]), measure).ops);
    expect(still).toContain('1:07');
    expect(still.some((text) => text.includes(' / '))).toBe(false);
  });

  test('le minuteur masqué ne peint ni durée, ni écoulé', () => {
    const texts = textsOf(layoutMessageCard(input([voice], { showsTimer: false }), measure).ops);
    expect(texts).not.toContain('1:07');
    expect(texts.some((text) => text.includes(' / '))).toBe(false);
  });

  test('en animé, la fenêtre de transcription suit le segment actif et la ligne active ressort', () => {
    const windowOf = { startMs: 0, durationMs: 50_000 };
    const early = layoutMessageCard(input([spoken], { audioInstantMs: 0, audioWindow: windowOf }), measure).ops;
    const late = layoutMessageCard(input([spoken], { audioInstantMs: 30_000, audioWindow: windowOf }), measure).ops;
    expect(textsOf(early)).toContain('Première phrase.');
    expect(textsOf(early)).not.toContain('Quatrième phrase.');
    expect(textsOf(late)).toContain('Quatrième phrase.');
    expect(textsOf(late)).not.toContain('Première phrase.');
    const active = textOpOf(late, 'Quatrième phrase.');
    const following = textOpOf(late, 'Cinquième phrase.');
    expect(active?.color).not.toBe(following?.color);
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
