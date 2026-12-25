import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  AVATAR_ADORNMENTS_FIXTURES_PATH,
  AVATAR_ADORNMENTS_KOTLIN_PATH,
  AVATAR_ADORNMENTS_REPO_ROOT,
  AVATAR_ADORNMENTS_SWIFT_PATH,
  renderAvatarAdornmentsMirrors,
} from '../scripts/generate-avatar-adornments-mirrors';
import { assertTemplateMatchesLaw, lawConstants } from '../scripts/law-mirror-kit';
import { AVATAR_ADORNMENT_LAW } from '../utils/avatar-adornments';

const read = (path: string): string => readFileSync(join(AVATAR_ADORNMENTS_REPO_ROOT, path), 'utf8');

const SWIFT_REPLAY = 'packages/MeeshySDK/Tests/MeeshySDKTests/Appearance/AvatarAdornmentsVectorTests.swift';
const KOTLIN_REPLAY = 'apps/android/core/model/src/test/kotlin/me/meeshy/sdk/model/avatar/AvatarAdornmentsVectorsTest.kt';

describe('la loi des ornements d’avatar — ses miroirs Swift et Kotlin sont GÉNÉRÉS (#22621)', () => {
  it('chaque miroir committé est identique au rendu de la loi : un écart se corrige par `bun run avatar-adornments:generate`', () => {
    renderAvatarAdornmentsMirrors().forEach((mirror) => {
      expect(read(mirror.path), mirror.path).toBe(mirror.content);
    });
  });

  it('chaque constante de la loi est déclarée dans les deux miroirs, à sa valeur', () => {
    const swift = read(AVATAR_ADORNMENTS_SWIFT_PATH);
    const kotlin = read(AVATAR_ADORNMENTS_KOTLIN_PATH);
    const count = Object.values(AVATAR_ADORNMENT_LAW).flatMap((group) => Object.keys(group)).length;
    expect(swift.match(/public static let \w+: Double = /g)?.length).toBe(count);
    expect(kotlin.match(/public const val \w+: Double = /g)?.length).toBe(count);
  });

  it('les fixtures couvrent chaque entier jusqu’à 72, les décorations qui débordent, « ici » et les tailles invalides', () => {
    const names: readonly string[] = JSON.parse(read(AVATAR_ADORNMENTS_FIXTURES_PATH)).cases.map((entry: { name: string }) => entry.name);
    const missing = Array.from({ length: 72 }, (_, index) => `nu ${index + 1}`).filter((name) => !names.includes(name));
    expect(missing).toEqual([]);
    expect(names.filter((name) => name.startsWith('décoration qui déborde')).length).toBeGreaterThanOrEqual(12);
    expect(names.filter((name) => name.startsWith('ici')).length).toBeGreaterThanOrEqual(9);
    expect(names.filter((name) => name.startsWith('taille invalide')).length).toBeGreaterThanOrEqual(2);
  });

  it('dans les fixtures régénérées, une décoration qui déborde sort présence, cercle et humeur de son rayon peint (#20532)', () => {
    const cases: readonly { readonly name: string; readonly input: { readonly nominal: number; readonly outerRadius?: number }; readonly expected: { readonly presence: { readonly center: { readonly x: number; readonly y: number } }; readonly circle: { readonly center: { readonly x: number; readonly y: number } }; readonly mood: { readonly overhang: number } } }[] =
      JSON.parse(read(AVATAR_ADORNMENTS_FIXTURES_PATH)).cases;
    const bare = new Map(cases.filter((entry) => entry.input.outerRadius === undefined).map((entry) => [entry.input.nominal, entry]));
    const framed = cases.filter((entry) => entry.input.outerRadius !== undefined && entry.input.outerRadius > entry.input.nominal / 2);
    expect(framed.length).toBeGreaterThanOrEqual(12);
    framed.forEach((entry) => {
      const { nominal, outerRadius } = entry.input;
      const distance = (center: { readonly x: number; readonly y: number }): number =>
        Math.hypot(center.x - nominal / 2, center.y - nominal / 2);
      expect(distance(entry.expected.presence.center), entry.name).toBeGreaterThanOrEqual(outerRadius! - 0.001);
      expect(distance(entry.expected.circle.center), entry.name).toBeGreaterThanOrEqual(outerRadius! - 0.001);
      expect(entry.expected.mood.overhang, entry.name).toBeGreaterThan(bare.get(nominal)!.expected.mood.overhang);
    });
  });

  it('un témoin natif rejoue les fixtures sur chaque plateforme : sans lui, un miroir pourrait mentir en silence', () => {
    [SWIFT_REPLAY, KOTLIN_REPLAY].forEach((path) => {
      expect(existsSync(join(AVATAR_ADORNMENTS_REPO_ROOT, path)), path).toBe(true);
      expect(read(path), path).toContain('avatar-adornments-fixtures.json');
    });
  });

  it('un gabarit qui cite une constante absente de la loi, ou en oublie une, est refusé : le garde-fou PEUT tomber', () => {
    const constants = lawConstants(AVATAR_ADORNMENT_LAW);
    const complete = constants.map((constant) => `Law.${constant.name}`).join(' ');
    const refuse = (template: string) => () => assertTemplateMatchesLaw({ law: 'AVATAR_ADORNMENT_LAW', language: 'témoin', template, constants });
    expect(refuse(complete)).not.toThrow();
    expect(refuse(`${complete} Law.moodMaxSide`)).toThrow(/constantes inconnues : \[moodMaxSide\]/);
    expect(refuse(complete.replace('Law.rimRatio', ''))).toThrow(/constantes non lues : \[rimRatio\]/);
  });
});
