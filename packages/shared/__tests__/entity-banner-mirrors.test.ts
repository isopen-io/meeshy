import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ENTITY_BANNER_FIXTURES_PATH,
  ENTITY_BANNER_KOTLIN_PATH,
  ENTITY_BANNER_SWIFT_PATH,
  renderEntityBannerMirrors,
} from '../scripts/generate-entity-banner-mirrors';
import { LAW_MIRROR_REPO_ROOT, assertTemplateMatchesLaw, lawConstants } from '../scripts/law-mirror-kit';
import { ENTITY_BANNER_LAW, ENTITY_BANNER_SURFACES, resolveEntityBanner } from '../utils/entity-banner';

const read = (path: string): string => readFileSync(join(LAW_MIRROR_REPO_ROOT, path), 'utf8');

const SWIFT_REPLAY = 'packages/MeeshySDK/Tests/MeeshySDKTests/Appearance/EntityBannerVectorTests.swift';
const KOTLIN_REPLAY = 'apps/android/core/model/src/test/kotlin/me/meeshy/sdk/model/banner/EntityBannerVectorsTest.kt';

/** Les trois recettes du kit K27 : leurs hauteurs nommées sont des POINTS de la loi, pas une seconde table. */
const KIT_WEB = 'apps/web/src/components/kit/meeshy-living-banner-recipe.ts';
const KIT_SWIFT = 'packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyLivingBannerRecipe.swift';
const KIT_KOTLIN = 'apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyLivingBannerRecipe.kt';

/** La largeur d'un téléphone de référence, celle sur laquelle la planche et le kit sont cotés. */
const REFERENCE_WIDTH = 390;

const numberAfter = (source: string, pattern: RegExp): number => Number(source.match(pattern)?.[1]);

describe('la loi des bannières d’entité — ses miroirs Swift et Kotlin sont GÉNÉRÉS (#22624)', () => {
  it('chaque miroir committé est identique au rendu de la loi : un écart se corrige par `bun run entity-banner:generate`', () => {
    renderEntityBannerMirrors().forEach((mirror) => {
      expect(read(mirror.path), mirror.path).toBe(mirror.content);
    });
  });

  it('chaque constante de la loi est déclarée dans les deux miroirs', () => {
    const count = lawConstants(ENTITY_BANNER_LAW).length;
    expect(read(ENTITY_BANNER_SWIFT_PATH).match(/public static let \w+: Double = /g)?.length).toBe(count);
    expect(read(ENTITY_BANNER_KOTLIN_PATH).match(/public const val \w+: Double = /g)?.length).toBe(count);
  });

  it('chaque surface de la loi a son cas dans les deux miroirs', () => {
    const swift = read(ENTITY_BANNER_SWIFT_PATH);
    const kotlin = read(ENTITY_BANNER_KOTLIN_PATH);
    ENTITY_BANNER_SURFACES.forEach((surface) => {
      expect(swift, surface).toContain(`    case ${surface}\n`);
      expect(kotlin, surface).toContain(`${surface.toUpperCase()}("${surface}")`);
    });
  });

  it('les fixtures couvrent chaque surface, les largeurs inconnues et l’avatar qui chevauche', () => {
    const names: readonly string[] = JSON.parse(read(ENTITY_BANNER_FIXTURES_PATH)).cases.map((entry: { name: string }) => entry.name);
    ENTITY_BANNER_SURFACES.forEach((surface) => {
      expect(names.filter((name) => name.startsWith(`${surface} `)).length, surface).toBeGreaterThanOrEqual(20);
      expect(names.filter((name) => name.startsWith(`largeur inconnue ${surface}`)).length, surface).toBeGreaterThanOrEqual(2);
    });
    expect(names.filter((name) => name.startsWith('avatar qui chevauche')).length).toBeGreaterThanOrEqual(8);
  });

  it('un témoin natif rejoue les fixtures sur chaque plateforme : sans lui, un miroir pourrait mentir en silence', () => {
    [SWIFT_REPLAY, KOTLIN_REPLAY].forEach((path) => {
      expect(existsSync(join(LAW_MIRROR_REPO_ROOT, path)), path).toBe(true);
      expect(read(path), path).toContain('entity-banner-fixtures.json');
    });
  });

  it('un gabarit qui cite une constante absente de la loi, ou en oublie une, est refusé : le garde-fou PEUT tomber', () => {
    const constants = lawConstants(ENTITY_BANNER_LAW);
    const complete = constants.map((constant) => `Law.${constant.name}`).join(' ');
    const refuse = (template: string) => () => assertTemplateMatchesLaw({ law: 'ENTITY_BANNER_LAW', language: 'témoin', template, constants });
    expect(refuse(complete)).not.toThrow();
    expect(refuse(`${complete} Law.cardMedian`)).toThrow(/constantes inconnues : \[cardMedian\]/);
    expect(refuse(complete.replace('Law.avatarBite', ''))).toThrow(/constantes non lues : \[avatarBite\]/);
  });
});

describe('les hauteurs nommées du kit K27 sont des points de la loi, sur les trois clients (#22624)', () => {
  const law = {
    bar: ENTITY_BANNER_LAW.card.min,
    card: resolveEntityBanner({ surface: 'card', width: REFERENCE_WIDTH }).height,
    hero: resolveEntityBanner({ surface: 'hero', width: REFERENCE_WIDTH }).height,
  };

  it('la barre repliée est le plancher d’une fiche, la carte est une fiche à la largeur de référence, le héros est le héros', () => {
    expect(law).toEqual({ bar: 96, card: 130, hero: 318 });
  });

  it('web : MEESHY_LIVING_BANNER_HEIGHT', () => {
    const source = read(KIT_WEB);
    expect({
      bar: numberAfter(source, /MEESHY_LIVING_BANNER_HEIGHT = \{ bar: (\d+)/),
      card: numberAfter(source, /MEESHY_LIVING_BANNER_HEIGHT = \{[^}]*card: (\d+)/),
      hero: numberAfter(source, /MEESHY_LIVING_BANNER_HEIGHT = \{[^}]*hero: (\d+)/),
    }).toEqual(law);
  });

  it('iOS : MeeshyLivingBannerHeight', () => {
    const source = read(KIT_SWIFT);
    expect({
      bar: numberAfter(source, /static let bar: Double = (\d+)/),
      card: numberAfter(source, /static let card: Double = (\d+)/),
      hero: numberAfter(source, /static let hero: Double = (\d+)/),
    }).toEqual(law);
  });

  it('Android : HEIGHT_BAR, HEIGHT_CARD, HEIGHT_HERO', () => {
    const source = read(KIT_KOTLIN);
    expect({
      bar: numberAfter(source, /const val HEIGHT_BAR: Double = (\d+)/),
      card: numberAfter(source, /const val HEIGHT_CARD: Double = (\d+)/),
      hero: numberAfter(source, /const val HEIGHT_HERO: Double = (\d+)/),
    }).toEqual(law);
  });
});
