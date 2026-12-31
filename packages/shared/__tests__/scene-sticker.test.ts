import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isSafeSceneLinkUrl, sceneLinkSlotIssues } from '../utils/scene-link';
import {
  nextSceneLinkStyle,
  nextSceneMentionVariant,
  SCENE_LINK_STYLES,
  SCENE_MENTION_VARIANTS,
  sceneLinkFromText,
  sceneMentionVariantOf,
  type SceneMentionLook,
} from '../utils/scene-sticker-style';
import {
  isSceneContentLink,
  SCENE_CONTENT_CARD,
  sceneContentOf,
  sceneContentSlots,
  type SceneContentSticker,
} from '../utils/scene-content-card';
import { sceneLinkPosedScale, sceneLinkShownTitle } from '../utils/scene-link-pose';
import type { ContentKind } from '../utils/content-link';

type Labelled = { readonly _label: string };
type Vectors = {
  readonly linkStyles: readonly string[];
  readonly nextLinkStyle: readonly { readonly input: string; readonly expected: string }[];
  readonly typedLinks: readonly (Labelled & { readonly input: string; readonly expected: unknown })[];
  readonly content: readonly (Labelled & SceneContentSticker & { readonly expected: unknown })[];
  readonly contentSlots: readonly (Labelled & {
    readonly origin: string;
    readonly type: ContentKind;
    readonly postId: string;
    readonly expected: unknown;
  })[];
  readonly mentionVariants: readonly { readonly id: string; readonly look: SceneMentionLook }[];
  readonly mentionCycle: readonly (Labelled & { readonly look: SceneMentionLook; readonly variant: string | null; readonly next: string })[];
  readonly contentCard: Readonly<Record<string, number>>;
  readonly linkTitles: readonly (Labelled & { readonly slots: Readonly<Record<string, string>>; readonly expected: string | null })[];
  readonly linkPosedScale: readonly (Labelled & { readonly slots: Readonly<Record<string, string>>; readonly expected: number })[];
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'scene-sticker', 'scene-sticker.vectors.json'), 'utf8'),
) as Vectors;

const labelled = <T extends Labelled>(rows: readonly T[]) => rows.map((row) => [row._label, row] as const);

describe('les formes d’un lien posé sur une scène (#26804)', () => {
  it('sont les six formes partagées, dans le même ordre', () => {
    expect([...SCENE_LINK_STYLES]).toEqual(VECTORS.linkStyles);
    expect(SCENE_LINK_STYLES).toHaveLength(6);
  });

  it.each(VECTORS.nextLinkStyle.map((row) => [row.input, row.expected] as const))('%s mène à %s', (input, expected) => {
    expect(nextSceneLinkStyle(input)).toBe(expected);
  });

  it('un tour complet revient à la forme de départ', () => {
    const tour = SCENE_LINK_STYLES.reduce<string>((style) => nextSceneLinkStyle(style), 'link.card');
    expect(tour).toBe('link.card');
  });
});

describe('le texte tapé est-il un lien ? (#26804)', () => {
  it.each(labelled(VECTORS.typedLinks))('%s', (_label, row) => {
    expect(sceneLinkFromText(row.input)).toEqual(row.expected);
  });

  it('ne rend jamais une adresse que l’écriture refuserait', () => {
    const urls = VECTORS.typedLinks.flatMap((row) => sceneLinkFromText(row.input)?.url ?? []);
    expect(urls.length).toBeGreaterThanOrEqual(10);
    expect(urls.every(isSafeSceneLinkUrl)).toBe(true);
  });

  it('refuse une adresse plus longue que ce qu’une scène accepte', () => {
    expect(sceneLinkFromText(`meeshy.me/${'a'.repeat(2048)}`)).toBeNull();
  });
});

describe('la carte d’une publication posée sur une scène (#26806)', () => {
  it.each(labelled(VECTORS.content))('%s', (_label, row) => {
    expect(sceneContentOf({ templateId: row.templateId, slots: row.slots })).toEqual(row.expected);
  });

  it.each(labelled(VECTORS.contentSlots))('emplacements : %s', (_label, row) => {
    const slots = sceneContentSlots({ origin: row.origin, type: row.type, postId: row.postId });
    expect(slots).toEqual(row.expected);
    expect(sceneLinkSlotIssues(slots)).toEqual([]);
    expect(sceneContentOf({ templateId: 'link.card', slots })).toEqual({ postId: row.postId, type: row.type });
  });

  it('ne pose que des chaînes : une seule valeur d’un autre type ferait tomber tous les emplacements en v3', () => {
    const slots = sceneContentSlots({ origin: 'https://meeshy.me', type: 'POST', postId: '66f0c0ffee0000000000c0de' });
    expect(Object.values(slots).every((value) => typeof value === 'string')).toBe(true);
  });

  it('garde sa marque quand le lien change de forme, pour retrouver la carte au tour suivant', () => {
    const slots = sceneContentSlots({ origin: 'https://meeshy.me', type: 'REEL', postId: '66f0c0ffee0000000000c0de' });
    expect(isSceneContentLink(slots)).toBe(true);
    expect(sceneContentOf({ templateId: 'link.note', slots })).toBeNull();
    expect(sceneContentOf({ templateId: nextSceneLinkStyle('link.note'), slots })).toEqual({
      postId: '66f0c0ffee0000000000c0de',
      type: 'REEL',
    });
  });

  it('a une taille connue avant le chargement, et la somme de ses parties', () => {
    expect(SCENE_CONTENT_CARD).toEqual(VECTORS.contentCard);
    const card = SCENE_CONTENT_CARD;
    const body = card.padding * 2 + card.descriptionLineHeight * card.descriptionLines + card.rowGap + card.countLineHeight;
    expect(card.height).toBe(card.coverHeight + body);
  });
});

describe('les variantes d’une mention posée sur une scène (#26805)', () => {
  it('sont les six variantes partagées, dans le même ordre', () => {
    expect(SCENE_MENTION_VARIANTS.map(({ id, look }) => ({ id, look }))).toEqual(VECTORS.mentionVariants);
  });

  it.each(labelled(VECTORS.mentionCycle))('%s', (_label, row) => {
    expect(sceneMentionVariantOf(row.look)?.id ?? null).toBe(row.variant);
    expect(nextSceneMentionVariant(row.look).id).toBe(row.next);
  });
});

describe('un lien se pose à une taille qui tient dans la scène (#26804)', () => {
  it.each(labelled(VECTORS.linkTitles))('titre montré : %s', (_label, { slots, expected }) => {
    expect(sceneLinkShownTitle(slots)).toBe(expected);
  });

  it.each(labelled(VECTORS.linkPosedScale))('échelle de pose : %s', (_label, { slots, expected }) => {
    expect(sceneLinkPosedScale(slots)).toBeCloseTo(expected, 6);
  });

  it('une valeur qui n’est pas une chaîne se lit comme absente', () => {
    expect(sceneLinkShownTitle({ linkTitle: 12 })).toBeNull();
    expect(sceneLinkPosedScale({ linkHost: null })).toBe(1);
  });
});
