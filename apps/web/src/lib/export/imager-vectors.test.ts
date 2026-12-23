import { describe, expect, test } from 'bun:test';

import clips from '../../../../../packages/shared/fixtures/imager/clip.vectors.json';
import facets from '../../../../../packages/shared/fixtures/imager/facets.vectors.json';
import framing from '../../../../../packages/shared/fixtures/imager/framing.vectors.json';
import identities from '../../../../../packages/shared/fixtures/imager/identity.vectors.json';
import kinds from '../../../../../packages/shared/fixtures/imager/kind.vectors.json';
import links from '../../../../../packages/shared/fixtures/imager/link.vectors.json';
import parts from '../../../../../packages/shared/fixtures/imager/parts.vectors.json';
import { clipLengths, clipWindow, defaultClipLength, trimClip, type CardClipLength, type CardClipOutput } from './imager-clip';
import { facetOfTouch, imagerSections, sectionOf, settledFacet, type ImagerFacet, type ImagerFacts, type ImagerTouch } from './imager-facets';
import { identityOfLegacy, maskParticles, offeredIdentities, paintedName, revealsAuthor, type CardIdentity } from './imager-identity';
import { cardKindOf, paintedKind, type CardKind, type CardKindBadge } from './imager-kind';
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

describe('nommer un auteur, ou le taire', () => {
  for (const vector of identities.offered) test(vector._label, () => expect(offeredIdentities(vector.handle) as unknown).toEqual(vector.expected));
  for (const vector of identities.names) {
    test(vector._label, () => {
      const painted = paintedName(vector, vector.identity as CardIdentity, identities.anonymousLabel);
      expect(painted as unknown).toEqual(vector.painted);
      expect(revealsAuthor(vector.identity as CardIdentity)).toBe(vector.reveals);
      if (!vector.reveals) expect(JSON.stringify(painted)).not.toContain(vector.name);
    });
  }
  for (const vector of identities.legacy) test(vector._label, () => expect(identityOfLegacy(vector) as string).toBe(vector.expected));
  test('les particules : le même semis à chaque peinture, dans leur cadre', () => {
    const { width, height, count, smallest, largest } = identities.particles;
    const grains = maskParticles(width, height);
    expect(grains.length).toBe(count);
    expect(maskParticles(width, height)).toEqual(grains);
    expect(grains.every((grain) => grain.x >= 0 && grain.x <= width && grain.y >= 0 && grain.y <= height)).toBe(true);
    expect(maskParticles(smallest.width, smallest.height).length).toBe(smallest.count);
    expect(maskParticles(largest.width, largest.height).length).toBe(largest.count);
  });
});

describe('dire le type du contenu', () => {
  for (const vector of kinds.kinds) test(vector._label, () => expect(cardKindOf(vector) as unknown).toBe(vector.expected));
  for (const vector of kinds.badges) test(vector._label, () => expect(paintedKind(vector.kind as CardKind | null, vector.badge as CardKindBadge) as unknown).toEqual(vector.expected));
});

describe('choisir le passage', () => {
  for (const vector of clips.lengths) {
    test(vector._label, () => {
      expect(clipLengths(vector.output as CardClipOutput, vector.total) as unknown).toEqual(vector.expected);
      expect(defaultClipLength(vector.output as CardClipOutput, vector.total) as string).toBe(vector.default);
    });
  }
  for (const vector of clips.windows) {
    test(vector._label, () => expect(clipWindow({ output: vector.output as CardClipOutput, total: vector.total, length: vector.length as CardClipLength, start: vector.start })).toEqual(vector.expected));
  }
  for (const vector of clips.trims) {
    test(vector._label, () => expect(trimClip(vector.window, vector.handle as 'start' | 'end', vector.to, { output: vector.output as CardClipOutput, total: vector.total })).toEqual(vector.expected));
  }
});
