/**
 * Régénère les MIROIRS de la loi des ornements d'avatar (#22621) depuis `utils/avatar-adornments.ts` :
 *
 *   - `packages/MeeshySDK/Sources/MeeshySDK/Appearance/AvatarAdornments.swift` (iOS, #22622)
 *   - `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/avatar/AvatarAdornments.kt` (Android, #22623)
 *   - `packages/shared/design/appearance/avatar-adornments-fixtures.json` (rejoué par vitest, Swift ET Kotlin)
 *
 * Usage, depuis `packages/shared` :
 *
 *   bun run avatar-adornments:generate     # écrit les trois fichiers
 *   bun run avatar-adornments:check        # échoue si l'un a dérivé de la loi
 *
 * Les CONSTANTES des miroirs sont lues dans `AVATAR_ADORNMENT_LAW` : aucune n'est recopiée à la main. La FORMULE est
 * un gabarit par langage, et le générateur refuse d'écrire si le gabarit cite une constante que la loi n'a pas ou en
 * oublie une. `__tests__/avatar-adornments-mirrors.test.ts` exige que les fichiers committés soient égaux au rendu ;
 * les fixtures prouvent que les trois formules rendent les mêmes nombres. Modèle : `generate-lens-format-swift.ts`.
 */
import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments, type AvatarAdornmentInput } from '../utils/avatar-adornments.js';
import {
  LAW_MIRROR_REPO_ROOT,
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

export type { GeneratedMirror };

export const AVATAR_ADORNMENTS_REPO_ROOT = LAW_MIRROR_REPO_ROOT;

export const AVATAR_ADORNMENTS_SWIFT_PATH = 'packages/MeeshySDK/Sources/MeeshySDK/Appearance/AvatarAdornments.swift';
export const AVATAR_ADORNMENTS_KOTLIN_PATH = 'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/avatar/AvatarAdornments.kt';
export const AVATAR_ADORNMENTS_FIXTURES_PATH = 'packages/shared/design/appearance/avatar-adornments-fixtures.json';

const constants = lawConstants(AVATAR_ADORNMENT_LAW);

const matchesLaw = (language: string, template: string): void =>
  assertTemplateMatchesLaw({ law: 'AVATAR_ADORNMENT_LAW', language, template, constants });

const HEADER_LINES = [
  'GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/avatar-adornments.ts',
  'Régénérer : `cd packages/shared && bun run avatar-adornments:generate`.',
  'Fraîcheur gardée par packages/shared/__tests__/avatar-adornments-mirrors.test.ts ;',
  'comportement gardé par packages/shared/design/appearance/avatar-adornments-fixtures.json (vitest, Swift ET Kotlin).',
];

const DOC_LINES = [
  'CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS (#22621) : point de présence, humeur, pastille de',
  'cercle, batterie (et le téléphone injoignable qui prend son coin), 👀 d\'épiage (#26255), orbite d\'écoute.',
  '',
  'UNE grandeur décide des TAILLES : `nominal`, la taille que l\'hôte DEMANDE (44 dans une liste), l\'EMPREINTE de',
  'l\'avatar, jamais le visage tel qu\'il est peint.',
  '',
  'LES BADGES SE POSENT HORS DE LA DÉCORATION, JAMAIS SUR ELLE (#20532). `outerRadius` est le rayon de ce qu\'un contour ou',
  'un cadre illustré peint autour du visage : chaque badge glisse le long de la diagonale de son coin jusqu\'à être entier',
  'hors de ce cercle, au liseré près ; l\'orbite d\'écoute aussi. Sans décoration, les badges sont sur le cercle de',
  'l\'empreinte, à 45°. L\'anneau de story ne déplace rien.',
  '',
  'Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l\'empreinte.',
];

const SWIFT_FORMULA = `    /// La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne.
    public static func badgeScale(_ nominal: Double) -> Double {
        nominal <= Law.scaleKnee ? nominal : Law.scaleKnee + (nominal - Law.scaleKnee) * Law.scaleSlopeBeyond
    }

    /// De combien un badge s'écarte, sur chaque axe, le long de la diagonale de son coin, pour que son centre rond tienne
    /// \`reach\` : \`x\` et \`y\` sont ses distances au centre de l'avatar, comptées vers son coin.
    private static func outward(_ x: Double, _ y: Double, reach: Double) -> Double {
        max(0, (max(0, 2 * reach * reach - (x - y) * (x - y)).squareRoot() - x - y) / 2)
    }

    public static func resolve(nominal: Double, outerRadius: Double? = nil, here: Bool = false) -> AvatarAdornments {
        let size = usable(nominal) ? nominal : 0
        let painted = outerRadius.map { usable($0) ? $0 : 0 } ?? 0
        let shown = size > 0
        let scale = badgeScale(size)
        func sized(_ value: Double) -> Double { shown ? value : 0 }

        let rim = sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax))
        let half = size / 2
        func push(_ x: Double, _ y: Double, _ radius: Double) -> Double {
            painted > 0 && shown ? outward(x, y, reach: painted + rim + radius) : 0
        }
        let onCircle = half * (0.5).squareRoot()

        let presenceDiameter = sized(max(Law.presenceMinDiameter, scale * (here ? Law.presenceHereRatio : Law.presenceRatio)))
        let presencePush = push(onCircle, onCircle, presenceDiameter / 2)
        let circleDrawn = size >= Law.circleMinAvatar
        let circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
        let circlePush = push(onCircle, onCircle, circleDiameter / 2)
        let moodSide = sized(max(Law.moodMinSide, scale * Law.moodRatio, circleDrawn ? circleDiameter : 0))
        let moodOverhang = scale * Law.moodOverhangRatio
        let moodReach = half + moodOverhang - moodSide / 2
        let peekDiameter = sized(clamp(scale * Law.peekRatio, Law.peekMinDiameter, Law.peekMaxDiameter))
        let peekPush = push(onCircle, onCircle, peekDiameter / 2)

        let iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
        let iconHeight = iconWidth / Law.batteryBodyAspect
        let phoneGlyph = sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph))
        let cornerX = sized(scale * Law.batteryOffsetXRatio)
        let cornerY = sized(scale * Law.batteryOffsetYRatio)
        let cornerDrawn = size >= Law.batteryMinAvatar
        let capsuleEnd = iconHeight / 2 + rim * Law.plateBatteryYRims
        let capsuleWidth = iconWidth + 2 * rim * Law.plateBatteryXRims
        let batteryPush = push(half - (cornerX + capsuleWidth - capsuleEnd), half - (cornerY + capsuleEnd), capsuleEnd)
        let discRadius = phoneGlyph / 2 + rim * Law.plateDiscRims
        let phonePush = push(half - (cornerX + discRadius), half - (cornerY + discRadius), discRadius)

        let fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
        let radius = max(half + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2

        return AvatarAdornments(
            rim: rim,
            presence: Presence(
                diameter: presenceDiameter,
                center: AvatarAdornmentPoint(x: size * farAnchor + presencePush, y: size * farAnchor + presencePush)
            ),
            mood: Mood(
                drawn: shown,
                side: moodSide,
                glyph: moodSide * Law.moodGlyphRatio,
                overhang: moodOverhang + push(moodReach, moodReach, moodSide / 2)
            ),
            circle: CircleBadge(
                drawn: circleDrawn,
                diameter: circleDiameter,
                glyph: circleDiameter * Law.circleGlyphRatio,
                center: AvatarAdornmentPoint(x: size * nearAnchor - circlePush, y: size * farAnchor + circlePush)
            ),
            peek: Peek(
                drawn: size >= Law.peekMinAvatar,
                diameter: peekDiameter,
                glyph: peekDiameter * Law.peekGlyphRatio,
                center: AvatarAdornmentPoint(x: size * farAnchor + peekPush, y: size * nearAnchor - peekPush)
            ),
            battery: Battery(
                drawn: cornerDrawn,
                iconWidth: iconWidth,
                iconHeight: iconHeight,
                showsLevel: cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                offset: AvatarAdornmentPoint(x: cornerX - batteryPush, y: cornerY - batteryPush)
            ),
            phone: Phone(
                drawn: cornerDrawn,
                glyph: phoneGlyph,
                offset: AvatarAdornmentPoint(x: cornerX - phonePush, y: cornerY - phonePush)
            ),
            orbit: Orbit(
                drawn: size >= Law.orbitMinAvatar,
                fontSize: fontSize,
                radius: sized(radius),
                side: sized(2 * (radius + fontSize)),
                reach: sized(radius + fontSize / 2 - half)
            )
        )
    }`;

const KOTLIN_FORMULA = `        /** La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne. */
        public fun badgeScale(nominal: Double): Double =
            if (nominal <= Law.scaleKnee) nominal else Law.scaleKnee + (nominal - Law.scaleKnee) * Law.scaleSlopeBeyond

        /**
         * De combien un badge s'écarte, sur chaque axe, le long de la diagonale de son coin, pour que son centre rond tienne
         * [reach] : [x] et [y] sont ses distances au centre de l'avatar, comptées vers son coin.
         */
        private fun outward(x: Double, y: Double, reach: Double): Double =
            maxOf(0.0, (sqrt(maxOf(0.0, 2 * reach * reach - (x - y) * (x - y))) - x - y) / 2)

        public fun resolve(nominal: Double, outerRadius: Double? = null, here: Boolean = false): AvatarAdornments {
            val size = if (usable(nominal)) nominal else 0.0
            val painted = if (outerRadius != null && usable(outerRadius)) outerRadius else 0.0
            val shown = size > 0.0
            val scale = badgeScale(size)
            fun sized(value: Double): Double = if (shown) value else 0.0

            val rim = sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax))
            val half = size / 2
            fun push(x: Double, y: Double, radius: Double): Double =
                if (painted > 0.0 && shown) outward(x, y, reach = painted + rim + radius) else 0.0
            val onCircle = half * sqrt(0.5)

            val presenceDiameter = sized(maxOf(Law.presenceMinDiameter, scale * (if (here) Law.presenceHereRatio else Law.presenceRatio)))
            val presencePush = push(onCircle, onCircle, presenceDiameter / 2)
            val circleDrawn = size >= Law.circleMinAvatar
            val circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
            val circlePush = push(onCircle, onCircle, circleDiameter / 2)
            val moodSide = sized(maxOf(Law.moodMinSide, scale * Law.moodRatio, if (circleDrawn) circleDiameter else 0.0))
            val moodOverhang = scale * Law.moodOverhangRatio
            val moodReach = half + moodOverhang - moodSide / 2
            val peekDiameter = sized(clamp(scale * Law.peekRatio, Law.peekMinDiameter, Law.peekMaxDiameter))
            val peekPush = push(onCircle, onCircle, peekDiameter / 2)

            val iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
            val iconHeight = iconWidth / Law.batteryBodyAspect
            val phoneGlyph = sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph))
            val cornerX = sized(scale * Law.batteryOffsetXRatio)
            val cornerY = sized(scale * Law.batteryOffsetYRatio)
            val cornerDrawn = size >= Law.batteryMinAvatar
            val capsuleEnd = iconHeight / 2 + rim * Law.plateBatteryYRims
            val capsuleWidth = iconWidth + 2 * rim * Law.plateBatteryXRims
            val batteryPush = push(half - (cornerX + capsuleWidth - capsuleEnd), half - (cornerY + capsuleEnd), capsuleEnd)
            val discRadius = phoneGlyph / 2 + rim * Law.plateDiscRims
            val phonePush = push(half - (cornerX + discRadius), half - (cornerY + discRadius), discRadius)

            val fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
            val radius = maxOf(half + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2

            return AvatarAdornments(
                rim = rim,
                presence = Presence(
                    diameter = presenceDiameter,
                    center = AvatarAdornmentPoint(size * FAR_ANCHOR + presencePush, size * FAR_ANCHOR + presencePush),
                ),
                mood = Mood(
                    drawn = shown,
                    side = moodSide,
                    glyph = moodSide * Law.moodGlyphRatio,
                    overhang = moodOverhang + push(moodReach, moodReach, moodSide / 2),
                ),
                circle = CircleBadge(
                    drawn = circleDrawn,
                    diameter = circleDiameter,
                    glyph = circleDiameter * Law.circleGlyphRatio,
                    center = AvatarAdornmentPoint(size * NEAR_ANCHOR - circlePush, size * FAR_ANCHOR + circlePush),
                ),
                peek = Peek(
                    drawn = size >= Law.peekMinAvatar,
                    diameter = peekDiameter,
                    glyph = peekDiameter * Law.peekGlyphRatio,
                    center = AvatarAdornmentPoint(size * FAR_ANCHOR + peekPush, size * NEAR_ANCHOR - peekPush),
                ),
                battery = Battery(
                    drawn = cornerDrawn,
                    iconWidth = iconWidth,
                    iconHeight = iconHeight,
                    showsLevel = cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                    offset = AvatarAdornmentPoint(cornerX - batteryPush, cornerY - batteryPush),
                ),
                phone = Phone(
                    drawn = cornerDrawn,
                    glyph = phoneGlyph,
                    offset = AvatarAdornmentPoint(cornerX - phonePush, cornerY - phonePush),
                ),
                orbit = Orbit(
                    drawn = size >= Law.orbitMinAvatar,
                    fontSize = fontSize,
                    radius = sized(radius),
                    side = sized(2 * (radius + fontSize)),
                    reach = sized(radius + fontSize / 2 - half),
                ),
            )
        }`;

export function renderAvatarAdornmentsSwift(): GeneratedMirror {
  matchesLaw('Swift', SWIFT_FORMULA);
  const content = [
    ...HEADER_LINES.map((line) => `// ${line}`),
    '',
    'import Foundation',
    '',
    '/// Un point dans l\'empreinte de l\'avatar : origine en haut, côté DÉBUT de ligne.',
    'public struct AvatarAdornmentPoint: Equatable, Sendable {',
    '    public let x: Double',
    '    public let y: Double',
    '}',
    '',
    ...DOC_LINES.map((line) => (line === '' ? '///' : `/// ${line}`)),
    'public struct AvatarAdornments: Equatable, Sendable {',
    '    public struct Presence: Equatable, Sendable {',
    '        public let diameter: Double',
    '        public let center: AvatarAdornmentPoint',
    '    }',
    '',
    '    public struct Mood: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let side: Double',
    '        public let glyph: Double',
    '        public let overhang: Double',
    '    }',
    '',
    '    public struct CircleBadge: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let diameter: Double',
    '        public let glyph: Double',
    '        public let center: AvatarAdornmentPoint',
    '    }',
    '',
    '    /// 👀 « quelqu\'un épie cette conversation » : coin haut, côté FIN ; `center` en est le milieu.',
    '    public struct Peek: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let diameter: Double',
    '        public let glyph: Double',
    '        public let center: AvatarAdornmentPoint',
    '    }',
    '',
    '    public struct Battery: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let iconWidth: Double',
    '        public let iconHeight: Double',
    '        public let showsLevel: Bool',
    '        public let offset: AvatarAdornmentPoint',
    '    }',
    '',
    '    public struct Phone: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let glyph: Double',
    '        public let offset: AvatarAdornmentPoint',
    '    }',
    '',
    '    public struct Orbit: Equatable, Sendable {',
    '        public let drawn: Bool',
    '        public let fontSize: Double',
    '        public let radius: Double',
    '        public let side: Double',
    '        public let reach: Double',
    '    }',
    '',
    '    /// Le liseré qui détache un badge du visage, commun à tous.',
    '    public let rim: Double',
    '    public let presence: Presence',
    '    public let mood: Mood',
    '    public let circle: CircleBadge',
    '    public let peek: Peek',
    '    public let battery: Battery',
    '    public let phone: Phone',
    '    public let orbit: Orbit',
    '',
    '    /// Les constantes de la loi, lues dans `AVATAR_ADORNMENT_LAW`.',
    '    public enum Law {',
    ...constants.map((constant) => `        public static let ${constant.name}: Double = ${decimal(constant.value)}`),
    '    }',
    '',
    SWIFT_FORMULA,
    '',
    '    /// Le point à 45° sur le cercle de l\'empreinte, en fraction de son diamètre : (1 + cos 45°) / 2.',
    '    private static let farAnchor: Double = (1 + (0.5).squareRoot()) / 2',
    '    private static let nearAnchor: Double = 1 - farAnchor',
    '',
    '    private static func usable(_ value: Double) -> Bool { value.isFinite && value > 0 }',
    '    private static func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double { min(high, max(low, value)) }',
    '    private static func roundHalfUp(_ value: Double) -> Double { (value + 0.5).rounded(.down) }',
    '}',
    '',
  ].join('\n');
  return { path: AVATAR_ADORNMENTS_SWIFT_PATH, content };
}

export function renderAvatarAdornmentsKotlin(): GeneratedMirror {
  matchesLaw('Kotlin', KOTLIN_FORMULA);
  const formula = screamLawReferences(KOTLIN_FORMULA);
  const content = [
    ...HEADER_LINES.map((line) => `// ${line}`),
    '',
    'package me.meeshy.sdk.model.avatar',
    '',
    'import kotlin.math.floor',
    'import kotlin.math.sqrt',
    '',
    '/** Un point dans l\'empreinte de l\'avatar : origine en haut, côté DÉBUT de ligne. */',
    'public data class AvatarAdornmentPoint(val x: Double, val y: Double)',
    '',
    '/**',
    ...DOC_LINES.map((line) => (line === '' ? ' *' : ` * ${line}`)),
    ' */',
    'public data class AvatarAdornments(',
    '    /** Le liseré qui détache un badge du visage, commun à tous. */',
    '    val rim: Double,',
    '    val presence: Presence,',
    '    val mood: Mood,',
    '    val circle: CircleBadge,',
    '    val peek: Peek,',
    '    val battery: Battery,',
    '    val phone: Phone,',
    '    val orbit: Orbit,',
    ') {',
    '    public data class Presence(val diameter: Double, val center: AvatarAdornmentPoint)',
    '',
    '    public data class Mood(val drawn: Boolean, val side: Double, val glyph: Double, val overhang: Double)',
    '',
    '    public data class CircleBadge(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: AvatarAdornmentPoint)',
    '',
    '    /** 👀 « quelqu\'un épie cette conversation » : coin haut, côté FIN ; [center] en est le milieu. */',
    '    public data class Peek(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: AvatarAdornmentPoint)',
    '',
    '    public data class Battery(',
    '        val drawn: Boolean,',
    '        val iconWidth: Double,',
    '        val iconHeight: Double,',
    '        val showsLevel: Boolean,',
    '        val offset: AvatarAdornmentPoint,',
    '    )',
    '',
    '    public data class Phone(val drawn: Boolean, val glyph: Double, val offset: AvatarAdornmentPoint)',
    '',
    '    public data class Orbit(val drawn: Boolean, val fontSize: Double, val radius: Double, val side: Double, val reach: Double)',
    '',
    '    /** Les constantes de la loi, lues dans `AVATAR_ADORNMENT_LAW`. */',
    '    public object Law {',
    ...constants.map((constant) => `        public const val ${screaming(constant.name)}: Double = ${decimal(constant.value)}`),
    '    }',
    '',
    '    public companion object {',
    formula,
    '',
    '        /** Le point à 45° sur le cercle de l\'empreinte, en fraction de son diamètre : (1 + cos 45°) / 2. */',
    '        private val FAR_ANCHOR: Double = (1 + sqrt(0.5)) / 2',
    '        private val NEAR_ANCHOR: Double = 1 - FAR_ANCHOR',
    '',
    '        private fun usable(value: Double): Boolean = value.isFinite() && value > 0.0',
    '        private fun clamp(value: Double, low: Double, high: Double): Double = minOf(high, maxOf(low, value))',
    '        private fun roundHalfUp(value: Double): Double = floor(value + 0.5)',
    '    }',
    '}',
    '',
  ].join('\n');
  return { path: AVATAR_ADORNMENTS_KOTLIN_PATH, content };
}

const range = (from: number, to: number, step: number): readonly number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

/** Chaque entier jusqu'à 72 (tous les seuils et planchers y tombent), puis de 4 en 4, puis les grands formats. */
const FIXTURE_SIZES: readonly number[] = [...range(1, 72, 1), ...range(76, 160, 4), 176, 192, 200, 240, 256, 320];
const FRACTIONAL_SIZES: readonly number[] = [21.5, 27.9, 28.1, 35.5, 43.5, 55.9, 56.1, 63.75];
const FRAMED_SIZES: readonly number[] = [20, 28, 36, 40, 44, 52, 56, 80, 88, 90, 112, 160];
/** 0,84 : le cadre tient dans l'empreinte (web) ; 1 : la boîte normalisée d'iOS et d'Android ; 1,2 et 1,4 : un film qui déborde. */
const FRAME_REACHES: readonly number[] = [0.84, 1, 1.2, 1.4];
const HERE_SIZES: readonly number[] = [20, 24, 32, 44, 56, 72, 88, 112, 160];
const INVALID_SIZES: readonly number[] = [0, -4];

/** Le rayon peint par un cadre illustré de portée `reach` autour d'un visage de 0,84 de l'empreinte. */
const framedRadius = (nominal: number, reach: number): number => Math.round((nominal / 0.84) * reach * 50) / 100;

const fixtureInputs = (): readonly { readonly name: string; readonly input: AvatarAdornmentInput }[] => [
  ...FIXTURE_SIZES.map((nominal) => ({ name: `nu ${nominal}`, input: { nominal } })),
  ...FRACTIONAL_SIZES.map((nominal) => ({ name: `nu ${nominal}`, input: { nominal } })),
  ...FRAMED_SIZES.flatMap((nominal) =>
    FRAME_REACHES.map((reach) => ({
      name: `décoration qui déborde ${nominal} × ${reach}`,
      input: { nominal, outerRadius: framedRadius(nominal, reach) },
    })),
  ),
  ...HERE_SIZES.map((nominal) => ({ name: `ici ${nominal}`, input: { nominal, here: true } })),
  ...INVALID_SIZES.map((nominal) => ({ name: `taille invalide ${nominal}`, input: { nominal } })),
];

export function renderAvatarAdornmentsFixtures(): GeneratedMirror {
  const cases = fixtureInputs().map((entry) => ({ ...entry, expected: roundDeep(resolveAvatarAdornments(entry.input)) }));
  const content = renderFixtures({
    header: {
      law: 'packages/shared/utils/avatar-adornments.ts',
      generator: 'packages/shared/scripts/generate-avatar-adornments-mirrors.ts',
      units: 'px = pt = dp ; origine : coin haut, côté début de ligne, de l\'empreinte ; valeurs arrondies à 1e-4',
    },
    cases,
  });
  return { path: AVATAR_ADORNMENTS_FIXTURES_PATH, content };
}

export const renderAvatarAdornmentsMirrors = (): readonly GeneratedMirror[] => [
  renderAvatarAdornmentsSwift(),
  renderAvatarAdornmentsKotlin(),
  renderAvatarAdornmentsFixtures(),
];

runMirrorCli({ moduleUrl: import.meta.url, render: renderAvatarAdornmentsMirrors, command: 'bun run avatar-adornments:generate' });
