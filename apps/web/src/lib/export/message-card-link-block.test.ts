import { describe, expect, test } from 'bun:test';

import { CARD_ASPECTS } from './message-card-frame';
import { layoutMessageCard, type CardLayout, type CardMediaOp, type CardOp, type CardPanelOp, type CardTextOp, type Measure, type MessageCardInput } from './message-card-layout';
import type { CardLinkInput } from './message-card-link-block';

const measure: Measure = (text, font) => Array.from(text).length * Number(/(\d+)px/.exec(font)?.[1] ?? '10') * 0.5;

const link = (overrides: Partial<CardLinkInput> = {}): CardLinkInput => ({
  form: 'card',
  place: 'below',
  host: 'lemonde.fr',
  address: 'lemonde.fr/article/42',
  preview: { title: 'Le titre de l’article', description: 'Un résumé court.' },
  image: 0,
  ...overrides,
});

const cardInput = (overrides: Partial<MessageCardInput> = {}): MessageCardInput => ({
  quoted: { author: 'Awa', text: 'Tu as lu ça ?' },
  reply: { author: 'Jacques', text: 'À lire absolument' },
  handle: 'jacques',
  template: 'aurore.rond.orbite',
  ...overrides,
});

const layoutOf = (overrides: Partial<MessageCardInput>): CardLayout => layoutMessageCard(cardInput(overrides), measure);
const texts = (ops: readonly CardOp[]) => ops.filter((op): op is CardTextOp => op.kind === 'text');
const textOf = (layout: CardLayout, text: string) => texts(layout.ops).find((op) => op.text === text);
const mediaOps = (layout: CardLayout) => layout.ops.filter((op): op is CardMediaOp => op.kind === 'media');
const panels = (layout: CardLayout) => layout.ops.filter((op): op is CardPanelOp => op.kind === 'panel');
const zone = (layout: CardLayout) => layout.regions.find((region) => region.part === 'webLink');

const extent = (op: CardOp): { readonly top: number; readonly bottom: number } => {
  switch (op.kind) {
    case 'text':
      return { top: op.y, bottom: op.y };
    case 'separator':
      return { top: op.y, bottom: op.y };
    case 'dot':
      return { top: op.y - op.radius, bottom: op.y + op.radius };
    case 'play':
    case 'chain':
      return { top: op.y - op.size / 2, bottom: op.y + op.size / 2 };
    default:
      return { top: op.y, bottom: op.y + op.height };
  }
};

describe('un lien peint à part', () => {
  test('sans lien, aucune zone de lien', () => {
    expect(zone(layoutOf({}))).toBeUndefined();
  });

  test('la carte : 184 de haut, sur la largeur de la réponse, sous le texte, à 28 de lui', () => {
    const layout = layoutOf({ webLink: link() });
    const region = zone(layout);
    expect(region).toMatchObject({ x: 96, width: 888, height: 184 });
    const reply = textOf(layout, 'À lire absolument');
    const alone = textOf(layoutOf({ webLink: link({ place: 'above' }) }), 'À lire absolument');
    expect(region!.y).toBeGreaterThan(reply!.y);
    expect(alone!.y).toBeGreaterThan(zone(layoutOf({ webLink: link({ place: 'above' }) }))!.y + 184);
  });

  test('la carte montre l’image au départ, le titre, le résumé et l’hôte', () => {
    const layout = layoutOf({ webLink: link() });
    const region = zone(layout)!;
    expect(mediaOps(layout)).toEqual([expect.objectContaining({ index: 0, x: region.x, y: region.y, width: 184, height: 184, corners: [32, 0, 0, 32] })]);
    expect(textOf(layout, 'Le titre de l’article')?.x).toBe(region.x + 184 + 28);
    expect(textOf(layout, 'Un résumé court.')).toBeDefined();
    expect(textOf(layout, 'lemonde.fr')).toBeDefined();
  });

  test('sans image, un monogramme prend la place du visuel', () => {
    const layout = layoutOf({ webLink: link({ image: null }) });
    expect(mediaOps(layout)).toEqual([]);
    expect(textOf(layout, 'L')).toMatchObject({ align: 'center', x: zone(layout)!.x + 92 });
  });

  test('sans aperçu, l’hôte est le titre et ne se répète pas', () => {
    const layout = layoutOf({ webLink: link({ preview: null, image: null }) });
    expect(texts(layout.ops).filter((op) => op.text === 'lemonde.fr')).toHaveLength(1);
    expect(textOf(layout, 'lemonde.fr/article/42')).toBeDefined();
  });

  test('la pastille tient sur une ligne, au plus juste, jamais plus large que la réponse', () => {
    const short = zone(layoutOf({ webLink: link({ form: 'chip' }) }))!;
    expect(short.height).toBe(76);
    expect(short.width).toBeLessThan(888);
    const long = zone(layoutOf({ webLink: link({ form: 'chip', preview: { title: 'Un titre '.repeat(40), description: null } }) }))!;
    expect(long.width).toBeLessThanOrEqual(888);
  });

  test('la bannière pose son image en tête, puis l’hôte, le titre et le résumé', () => {
    const layout = layoutOf({ webLink: link({ form: 'banner' }) });
    const region = zone(layout)!;
    const [image] = mediaOps(layout);
    expect(image).toMatchObject({ x: region.x, y: region.y, width: 888, height: Math.round(888 * 0.525), corners: [32, 32, 0, 0] });
    const order = ['lemonde.fr', 'Le titre de l’article', 'Un résumé court.'].map((text) => textOf(layout, text)!.y);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(image!.y + image!.height);
  });

  test('en fond, l’image couvre la carte sous le voile et la pastille reste dans la colonne', () => {
    const layout = layoutOf({ webLink: link({ form: 'backdrop' }) });
    expect(layout.backdrop).toMatchObject({ index: 0, video: false });
    expect(zone(layout)?.height).toBe(76);
    expect(mediaOps(layout)).toEqual([]);
  });

  test('un fond choisi l’emporte sur le lien en fond', () => {
    expect(layoutOf({ webLink: link({ form: 'backdrop', image: 1 }), chosenBackdrop: { video: false, veil: 0.4 } }).backdrop?.index).toBe(0);
  });

  test('les médias restent à l’extérieur : au-dessus du lien posé au-dessus, sous le lien posé dessous', () => {
    const media = [{ kind: 'image' as const, width: 1200, height: 800 }];
    const above = layoutOf({ media, webLink: link({ place: 'above', image: 1 }) });
    expect(above.regions.find((region) => region.part === 'media')!.y).toBeLessThan(zone(above)!.y);
    const below = layoutOf({ media, mediaLayout: 'below', webLink: link({ image: 1 }) });
    expect(below.regions.find((region) => region.part === 'media')!.y).toBeGreaterThan(zone(below)!.y);
  });

  test('à côté d’une colonne de médias, le lien prend la largeur de la réponse resserrée', () => {
    const layout = layoutOf({ media: [{ kind: 'image', width: 800, height: 1200 }], mediaLayout: 'left', webLink: link({ image: 1 }) });
    const media = layout.regions.find((region) => region.part === 'media')!;
    expect(zone(layout)!.x).toBeGreaterThanOrEqual(media.x + media.width);
    expect(zone(layout)!.x + zone(layout)!.width).toBeLessThanOrEqual(984);
  });

  test('en arabe tout se retourne', () => {
    const layout = layoutOf({ reply: { author: 'ليلى', text: 'اقرأ هذا' }, webLink: link({ preview: { title: 'عنوان المقال', description: null } }) });
    const region = zone(layout)!;
    expect(mediaOps(layout)[0]).toMatchObject({ x: region.x + region.width - 184, corners: [0, 32, 32, 0] });
    expect(textOf(layout, 'عنوان المقال')).toMatchObject({ align: 'right', x: region.x + region.width - 184 - 28 });
  });

  test('une carte faite du seul lien se peint', () => {
    const layout = layoutOf({ quoted: null, reply: { author: 'Jacques', text: '' }, showAuthors: false, webLink: link() });
    expect(zone(layout)?.height).toBe(184);
    expect(layout.regions.filter((region) => region.part === 'reply')).toHaveLength(1);
  });

  test('une maquette centrée centre la pastille et laisse le texte de la carte au départ', () => {
    const decor = { alignment: 'center', frame: 'none', ornament: 'none' } as const;
    const chip = zone(layoutOf({ decor, webLink: link({ form: 'chip' }) }))!;
    expect(chip.x + chip.width / 2).toBeCloseTo(540, 0);
    const card = layoutOf({ decor, webLink: link() });
    expect(textOf(card, 'Le titre de l’article')).toMatchObject({ align: 'left', x: zone(card)!.x + 184 + 28 });
  });
});

describe('le lien ne pousse jamais le texte hors de la carte', () => {
  const media = [{ kind: 'image' as const, width: 1200, height: 800 }];
  const long = 'Un texte qui s’étire sur plusieurs lignes pour remplir la carte. '.repeat(12);
  const cases = CARD_ASPECTS.flatMap((aspect) => (['chip', 'card', 'banner', 'backdrop'] as const).map((form) => ({ aspect, form })));

  for (const { aspect, form } of cases) {
    test(`${aspect} · ${form} : citation, médias et long texte tiennent`, () => {
      const layout = layoutOf({ aspect, media, title: 'La conversation', date: '22 décembre', quoted: { author: 'Awa', text: long }, reply: { author: 'Jacques', text: long }, webLink: link({ form, image: 1 }) });
      const extents = layout.ops.map(extent);
      expect(Math.min(...extents.map((one) => one.top))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...extents.map((one) => one.bottom))).toBeLessThanOrEqual(layout.height);
      expect(zone(layout)).toBeDefined();
    });
  }
});

describe('le cadrage voyage avec le visuel', () => {
  test('chaque visuel peint porte son cadrage, le fond aussi', () => {
    const framing = { zoom: 2, focusX: 0.2, focusY: 0.8 };
    const layout = layoutOf({ media: [{ kind: 'image', width: 1200, height: 800 }], framings: { 0: framing } });
    expect(mediaOps(layout)[0]?.framing).toEqual(framing);
    expect(layoutOf({ media: [{ kind: 'image', width: 1200, height: 800 }], mediaLayout: 'backdrop', framings: { 0: framing } }).backdrop?.framing).toEqual(framing);
  });

  test('un visuel non cadré n’en porte pas', () => {
    expect(mediaOps(layoutOf({ media: [{ kind: 'image', width: 1200, height: 800 }] }))[0]?.framing).toBeUndefined();
  });
});
