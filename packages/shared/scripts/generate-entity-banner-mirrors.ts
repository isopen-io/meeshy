/**
 * Régénère les MIROIRS de la loi des bannières d'entité (#22624) depuis `utils/entity-banner.ts` :
 *
 *   - `packages/MeeshySDK/Sources/MeeshySDK/Appearance/EntityBanner.swift` (iOS)
 *   - `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/banner/EntityBanner.kt` (Android)
 *   - `packages/shared/design/appearance/entity-banner-fixtures.json` (rejoué par vitest, Swift ET Kotlin)
 *
 * Usage, depuis `packages/shared` :
 *
 *   bun run entity-banner:generate     # écrit les trois fichiers
 *   bun run entity-banner:check        # échoue si l'un a dérivé de la loi
 *
 * Même régime que les ornements d'avatar (`generate-avatar-adornments-mirrors.ts`) : constantes lues dans la loi,
 * gabarit de formule par langage refusé s'il se désaccorde, fraîcheur tenue par
 * `__tests__/entity-banner-mirrors.test.ts`.
 */
import {
  ENTITY_BANNER_LAW,
  ENTITY_BANNER_SURFACES,
  resolveEntityBanner,
  type EntityBannerInput,
} from '../utils/entity-banner.js';
import {
  assertTemplateMatchesLaw,
  decimal,
  lawConstants,
  renderFixtures,
  roundDeep,
  runMirrorCli,
  screamLawReferences,
  screaming,
  type GeneratedMirror,
} from './law-mirror-kit.js';

export const ENTITY_BANNER_SWIFT_PATH = 'packages/MeeshySDK/Sources/MeeshySDK/Appearance/EntityBanner.swift';
export const ENTITY_BANNER_KOTLIN_PATH = 'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/banner/EntityBanner.kt';
export const ENTITY_BANNER_FIXTURES_PATH = 'packages/shared/design/appearance/entity-banner-fixtures.json';

const constants = lawConstants(ENTITY_BANNER_LAW);

const matchesLaw = (language: string, template: string): void =>
  assertTemplateMatchesLaw({ law: 'ENTITY_BANNER_LAW', language, template, constants });

const HEADER_LINES = [
  'GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/entity-banner.ts',
  'Régénérer : `cd packages/shared && bun run entity-banner:generate`.',
  'Fraîcheur gardée par packages/shared/__tests__/entity-banner-mirrors.test.ts ;',
  'comportement gardé par packages/shared/design/appearance/entity-banner-fixtures.json (vitest, Swift ET Kotlin).',
];

const DOC_LINES = [
  'LA BANNIÈRE D\'UNE ENTITÉ A UNE HAUTEUR PAR SURFACE, ET C\'EST ICI QU\'ELLE SE DÉCIDE (#22624).',
  '',
  'Une personne, une communauté, une conversation se présentent sous une bannière, et elle s\'AFFICHE au rapport où',
  'elle est RECADRÉE, 3:1 (`EntityImageFormat`) : sa hauteur est le tiers de sa LARGEUR, et la surface ne fixe que les',
  'bornes entre lesquelles ce tiers reste lisible. `strip` : en-tête d\'une petite carte d\'entité ; `link` : carte de',
  'profil, de groupe ou de lien dans une conversation ; `card` : bannière d\'une fiche, posée en bloc. Aux deux bouts',
  'la bannière est un FOND, à hauteur fixe : `ribbon`, le ruban en tête d\'une ligne de liste, et `hero`, le héros',
  'immersif du profil, à la hauteur du kit. L\'avatar qui chevauche une bannière y mord de la moitié de son empreinte.',
];

const SWIFT_FORMULA = `    public static func resolve(surface: EntityBannerSurface, width: Double, avatar: Double? = nil) -> EntityBanner {
        let limits = bounds(of: surface)
        let ideal = usable(width) ? width / Law.frameAspect : limits.low
        let footprint = avatar ?? 0
        return EntityBanner(
            height: min(limits.high, max(limits.low, ideal)),
            minHeight: limits.low,
            maxHeight: limits.high,
            aspect: Law.frameAspect,
            avatarOverlap: usable(footprint) ? footprint * Law.avatarBite : 0
        )
    }

    private static func bounds(of surface: EntityBannerSurface) -> (low: Double, high: Double) {
        switch surface {
        case .ribbon: return (Law.ribbonMin, Law.ribbonMax)
        case .strip: return (Law.stripMin, Law.stripMax)
        case .link: return (Law.linkMin, Law.linkMax)
        case .card: return (Law.cardMin, Law.cardMax)
        case .hero: return (Law.heroMin, Law.heroMax)
        }
    }`;

const KOTLIN_FORMULA = `        public fun resolve(surface: EntityBannerSurface, width: Double, avatar: Double? = null): EntityBanner {
            val (low, high) = bounds(surface)
            val ideal = if (usable(width)) width / Law.frameAspect else low
            return EntityBanner(
                height = minOf(high, maxOf(low, ideal)),
                minHeight = low,
                maxHeight = high,
                aspect = Law.frameAspect,
                avatarOverlap = if (avatar != null && usable(avatar)) avatar * Law.avatarBite else 0.0,
            )
        }

        private fun bounds(surface: EntityBannerSurface): Pair<Double, Double> = when (surface) {
            EntityBannerSurface.RIBBON -> Law.ribbonMin to Law.ribbonMax
            EntityBannerSurface.STRIP -> Law.stripMin to Law.stripMax
            EntityBannerSurface.LINK -> Law.linkMin to Law.linkMax
            EntityBannerSurface.CARD -> Law.cardMin to Law.cardMax
            EntityBannerSurface.HERO -> Law.heroMin to Law.heroMax
        }`;

export function renderEntityBannerSwift(): GeneratedMirror {
  matchesLaw('Swift', SWIFT_FORMULA);
  const content = [
    ...HEADER_LINES.map((line) => `// ${line}`),
    '',
    'import Foundation',
    '',
    '/// La classe de surface qui porte la bannière : elle ne fixe que les bornes de sa hauteur.',
    'public enum EntityBannerSurface: String, CaseIterable, Sendable {',
    ...ENTITY_BANNER_SURFACES.map((surface) => `    case ${surface}`),
    '}',
    '',
    ...DOC_LINES.map((line) => (line === '' ? '///' : `/// ${line}`)),
    'public struct EntityBanner: Equatable, Sendable {',
    '    public let height: Double',
    '    public let minHeight: Double',
    '    public let maxHeight: Double',
    '    /// Le rapport largeur / hauteur que la bannière vise entre ses bornes.',
    '    public let aspect: Double',
    '    /// De combien l\'avatar mord sur le bas de la bannière.',
    '    public let avatarOverlap: Double',
    '',
    '    /// Les constantes de la loi, lues dans `ENTITY_BANNER_LAW`.',
    '    public enum Law {',
    ...constants.map((constant) => `        public static let ${constant.name}: Double = ${decimal(constant.value)}`),
    '    }',
    '',
    SWIFT_FORMULA,
    '',
    '    private static func usable(_ value: Double) -> Bool { value.isFinite && value > 0 }',
    '}',
    '',
  ].join('\n');
  return { path: ENTITY_BANNER_SWIFT_PATH, content };
}

export function renderEntityBannerKotlin(): GeneratedMirror {
  matchesLaw('Kotlin', KOTLIN_FORMULA);
  const content = [
    ...HEADER_LINES.map((line) => `// ${line}`),
    '',
    'package me.meeshy.sdk.model.banner',
    '',
    '/** La classe de surface qui porte la bannière : elle ne fixe que les bornes de sa hauteur. */',
    'public enum class EntityBannerSurface(public val wire: String) {',
    ...ENTITY_BANNER_SURFACES.map((surface) => `    ${surface.toUpperCase()}("${surface}"),`),
    '}',
    '',
    '/**',
    ...DOC_LINES.map((line) => (line === '' ? ' *' : ` * ${line}`)),
    ' */',
    'public data class EntityBanner(',
    '    val height: Double,',
    '    val minHeight: Double,',
    '    val maxHeight: Double,',
    '    /** Le rapport largeur / hauteur que la bannière vise entre ses bornes. */',
    '    val aspect: Double,',
    '    /** De combien l\'avatar mord sur le bas de la bannière. */',
    '    val avatarOverlap: Double,',
    ') {',
    '    /** Les constantes de la loi, lues dans `ENTITY_BANNER_LAW`. */',
    '    public object Law {',
    ...constants.map((constant) => `        public const val ${screaming(constant.name)}: Double = ${decimal(constant.value)}`),
    '    }',
    '',
    '    public companion object {',
    screamLawReferences(KOTLIN_FORMULA),
    '',
    '        private fun usable(value: Double): Boolean = value.isFinite() && value > 0.0',
    '    }',
    '}',
    '',
  ].join('\n');
  return { path: ENTITY_BANNER_KOTLIN_PATH, content };
}

/** Les largeurs réelles (cartes de 150 à 170, bulles, téléphones de 320 à 430, tablettes) et celles qui touchent chaque borne. */
const FIXTURE_WIDTHS: readonly number[] = [
  90, 120, 132, 150, 160, 168, 192, 200, 240, 252, 288, 300, 320, 358, 360, 375, 390, 393, 412, 430, 528, 600, 768, 1024, 1200,
];
const UNKNOWN_WIDTHS: readonly number[] = [0, -10];
const OVERLAPPING_AVATARS: readonly number[] = [44, 72, 88, 90, 112, 160, 0, -4];

const fixtureInputs = (): readonly { readonly name: string; readonly input: EntityBannerInput }[] => [
  ...ENTITY_BANNER_SURFACES.flatMap((surface) =>
    FIXTURE_WIDTHS.map((width) => ({ name: `${surface} ${width}`, input: { surface, width } })),
  ),
  ...ENTITY_BANNER_SURFACES.flatMap((surface) =>
    UNKNOWN_WIDTHS.map((width) => ({ name: `largeur inconnue ${surface} ${width}`, input: { surface, width } })),
  ),
  ...OVERLAPPING_AVATARS.map((avatar) => ({
    name: `avatar qui chevauche ${avatar}`,
    input: { surface: 'card' as const, width: 390, avatar },
  })),
];

export function renderEntityBannerFixtures(): GeneratedMirror {
  const cases = fixtureInputs().map((entry) => ({ ...entry, expected: roundDeep(resolveEntityBanner(entry.input)) }));
  const content = renderFixtures({
    header: {
      law: 'packages/shared/utils/entity-banner.ts',
      generator: 'packages/shared/scripts/generate-entity-banner-mirrors.ts',
      units: 'px = pt = dp ; valeurs arrondies à 1e-4',
    },
    cases,
  });
  return { path: ENTITY_BANNER_FIXTURES_PATH, content };
}

export const renderEntityBannerMirrors = (): readonly GeneratedMirror[] => [
  renderEntityBannerSwift(),
  renderEntityBannerKotlin(),
  renderEntityBannerFixtures(),
];

runMirrorCli({ moduleUrl: import.meta.url, render: renderEntityBannerMirrors, command: 'bun run entity-banner:generate' });
