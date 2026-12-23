import { describe, expect, test } from 'bun:test';

import facets from '../../../../../packages/shared/fixtures/imager/facets.vectors.json';
import framing from '../../../../../packages/shared/fixtures/imager/framing.vectors.json';
import links from '../../../../../packages/shared/fixtures/imager/link.vectors.json';
import parts from '../../../../../packages/shared/fixtures/imager/parts.vectors.json';
import { facetOfTouch, imagerSections, sectionOf, settledFacet, type ImagerFacet, type ImagerFacts, type ImagerTouch } from './imager-facets';
import { cardLinkFace, cardLinkOf, offeredLinkForms, paintedLinkForm, paintedText, type CardLinkForm } from './imager-link';
import { offeredParts, pickVisual, togglePart, visibleParts, type ImagerPart } from './imager-parts';
import { framedBox, pannedFraming, zoomedFraming, type CardBox, type CardFraming } from './message-card-framing';

/**
 * Les lois de l'atelier Imager (#25964), rejouées sur les fichiers PARTAGÉS que
 * `MeeshySDKTests` et `:core:model` rejouent aussi : le même contenu offre les
 * mêmes réglages sur les trois plateformes.
 */
describe('ce que l’atelier offre à régler', () => {
  for (const vector of facets.sections) {
    test(vector._label, () => expect(imagerSections(vector.facts as ImagerFacts) as unknown).toEqual(vector.sections));
  }
  for (const vector of facets.touches) {
    test(`toucher — ${vector._label}`, () => expect(facetOfTouch(vector.part as ImagerTouch, vector.facts as ImagerFacts)).toBe(vector.facet as ImagerFacet));
  }
  for (const vector of facets.settles) {
    test(`changer — ${vector._label}`, () => expect(settledFacet(vector.current as ImagerFacet, vector.facts as ImagerFacts)).toBe(vector.facet as ImagerFacet));
  }
  test('jamais plus de cinq sections, et chaque facette dit la sienne', () => {
    const all = facets.sections.flatMap((vector) => vector.sections);
    expect(Math.max(...facets.sections.map((vector) => vector.sections.length))).toBe(5);
    for (const { section, facets: offered } of all) for (const facet of offered) expect(sectionOf(facet as ImagerFacet) as string).toBe(section);
  });
});

describe('exporter en tout ou partie', () => {
  for (const vector of parts.visibility) {
    test(vector._label, () => {
      expect(visibleParts(vector.present as ImagerPart[], vector.hidden as ImagerPart[]) as unknown).toEqual(vector.visible);
      expect(offeredParts(vector.present as ImagerPart[]) as unknown).toEqual(vector.offered);
    });
  }
  for (const vector of parts.toggles) {
    test(vector._label, () => expect(togglePart(vector.present as ImagerPart[], vector.hidden as ImagerPart[], vector.part as ImagerPart) as unknown).toEqual(vector.next));
  }
  for (const vector of parts.picks) {
    test(vector._label, () => expect(pickVisual(vector.ids, vector, { id: vector.tap, exclusive: vector.exclusive }) as unknown).toMatchObject(vector.next));
  }
});

describe('un lien s’image', () => {
  for (const vector of links.detections) {
    test(vector._label, () => expect(cardLinkOf(vector.text) as unknown).toEqual(vector.expected));
  }
  for (const vector of links.forms) {
    test(vector._label, () => {
      expect(offeredLinkForms(vector) as unknown).toEqual(vector.offered);
      expect(paintedLinkForm(vector.wanted as CardLinkForm, vector) as string).toBe(vector.painted);
    });
  }
  for (const vector of links.texts) {
    test(vector._label, () => expect(paintedText(vector.text, { form: vector.form as CardLinkForm, textHidden: vector.textHidden, linkHidden: vector.linkHidden })).toBe(vector.painted));
  }
  for (const vector of links.faces) {
    test(vector._label, () => {
      const link = cardLinkOf(vector.url);
      expect(link).not.toBeNull();
      if (link !== null) expect(cardLinkFace(link, vector.preview) as unknown).toEqual(vector.expected);
    });
  }
});

describe('cadrer un visuel', () => {
  const near = (actual: Readonly<Record<string, number>>, expected: Readonly<Record<string, number>>) => {
    for (const [key, value] of Object.entries(expected)) expect(Math.abs((actual[key] ?? Number.NaN) - value)).toBeLessThan(framing.tolerance);
  };
  for (const vector of framing.drawn) {
    test(vector._label, () => {
      const box: CardBox = framedBox(vector.framing, vector.pixels, vector.frame);
      near(box, vector.expected);
      expect(box.x).toBeLessThanOrEqual(vector.frame.x);
      expect(box.x + box.width).toBeGreaterThanOrEqual(vector.frame.x + vector.frame.width - framing.tolerance);
    });
  }
  const moved = (move: { readonly framing: CardFraming; readonly hitEdge: boolean }, vector: { readonly expected: CardFraming; readonly hitEdge: boolean }) => {
    near(move.framing, vector.expected);
    expect(move.hitEdge).toBe(vector.hitEdge);
  };
  for (const vector of framing.pans) test(vector._label, () => moved(pannedFraming(vector.framing, vector, vector.pixels, vector.frame), vector));
  for (const vector of framing.zooms) test(vector._label, () => moved(zoomedFraming(vector.framing, vector, vector.pixels, vector.frame), vector));
});
