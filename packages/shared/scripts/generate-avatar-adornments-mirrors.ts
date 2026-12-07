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
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments, type AvatarAdornmentInput } from '../utils/avatar-adornments.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const AVATAR_ADORNMENTS_REPO_ROOT = resolve(HERE, '../../..');

export const AVATAR_ADORNMENTS_SWIFT_PATH = 'packages/MeeshySDK/Sources/MeeshySDK/Appearance/AvatarAdornments.swift';
export const AVATAR_ADORNMENTS_KOTLIN_PATH = 'apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/avatar/AvatarAdornments.kt';
export const AVATAR_ADORNMENTS_FIXTURES_PATH = 'packages/shared/design/appearance/avatar-adornments-fixtures.json';

export type GeneratedMirror = { readonly path: string; readonly content: string };

type Constant = { readonly name: string; readonly value: number };

const capitalize = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/** `battery.offsetXRatio` → `batteryOffsetXRatio` : le nom d'une constante est son chemin dans la loi. */
const constants: readonly Constant[] = Object.entries(AVATAR_ADORNMENT_LAW).flatMap(([group, values]) =>
  Object.entries(values).map(([key, value]) => ({ name: `${group}${capitalize(key)}`, value })),
);

const decimal = (value: number): string => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/** `batteryOffsetXRatio` → `BATTERY_OFFSET_X_RATIO` : la convention des constantes Kotlin. */
const screaming = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toUpperCase();

const assertTemplateMatchesLaw = (language: string, template: string): void => {
  const cited = new Set([...template.matchAll(/\bLaw\.([A-Za-z0-9]+)/g)].map((match) => match[1]));
  const declared = new Set(constants.map((constant) => constant.name));
  const unknown = [...cited].filter((name) => !declared.has(name ?? ''));
  const unused = [...declared].filter((name) => !cited.has(name));
  if (unknown.length > 0 || unused.length > 0) {
    throw new Error(
      `gabarit ${language} désaccordé de AVATAR_ADORNMENT_LAW — constantes inconnues : [${unknown.join(', ')}], constantes non lues : [${unused.join(', ')}]`,
    );
  }
};

const HEADER_LINES = [
  'GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/avatar-adornments.ts',
  'Régénérer : `cd packages/shared && bun run avatar-adornments:generate`.',
  'Fraîcheur gardée par packages/shared/__tests__/avatar-adornments-mirrors.test.ts ;',
  'comportement gardé par packages/shared/design/appearance/avatar-adornments-fixtures.json (vitest, Swift ET Kotlin).',
];

const DOC_LINES = [
  'CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS (#22621) : point de présence, humeur, pastille de',
  'cercle, batterie (et le téléphone injoignable qui prend son coin), orbite d\'écoute.',
  '',
  'UNE grandeur décide de tout : `nominal`, la taille que l\'hôte DEMANDE (44 dans une liste), l\'EMPREINTE de l\'avatar.',
  'Tailles ET ancres en découlent, jamais du visage tel qu\'il est peint : un anneau de story, un contour, un cadre',
  'illustré fixe ou animé changent ce qui se dessine DANS l\'empreinte, pas ce que l\'avatar porte. Les badges se posent',
  'AU-DESSUS de la décoration, sur le cercle de l\'empreinte, jamais sous un film ni réduits avec le visage.',
  '',
  'Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l\'empreinte. `outerRadius` est le rayon de ce qu\'une',
  'décoration peint au-delà de l\'empreinte : seule l\'orbite d\'écoute s\'en écarte.',
];

const SWIFT_FORMULA = `    /// La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne.
    public static func badgeScale(_ nominal: Double) -> Double {
        nominal <= Law.scaleKnee ? nominal : Law.scaleKnee + (nominal - Law.scaleKnee) * Law.scaleSlopeBeyond
    }

    public static func resolve(nominal: Double, outerRadius: Double? = nil, here: Bool = false) -> AvatarAdornments {
        let size = usable(nominal) ? nominal : 0
        let painted = outerRadius.map { usable($0) ? $0 : 0 } ?? 0
        let shown = size > 0
        let scale = badgeScale(size)
        func sized(_ value: Double) -> Double { shown ? value : 0 }

        let circleDrawn = size >= Law.circleMinAvatar
        let circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
        let moodSide = sized(max(Law.moodMinSide, scale * Law.moodRatio, circleDrawn ? circleDiameter : 0))
        let iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
        let corner = shown
            ? AvatarAdornmentPoint(x: scale * Law.batteryOffsetXRatio, y: scale * Law.batteryOffsetYRatio)
            : AvatarAdornmentPoint(x: 0, y: 0)
        let cornerDrawn = size >= Law.batteryMinAvatar

        let fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
        let radius = max(size / 2 + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2
        let presenceRatio = here ? Law.presenceHereRatio : Law.presenceRatio

        return AvatarAdornments(
            rim: sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax)),
            presence: Presence(
                diameter: sized(max(Law.presenceMinDiameter, scale * presenceRatio)),
                center: AvatarAdornmentPoint(x: size * farAnchor, y: size * farAnchor)
            ),
            mood: Mood(drawn: shown, side: moodSide, glyph: moodSide * Law.moodGlyphRatio, overhang: scale * Law.moodOverhangRatio),
            circle: CircleBadge(
                drawn: circleDrawn,
                diameter: circleDiameter,
                glyph: circleDiameter * Law.circleGlyphRatio,
                center: AvatarAdornmentPoint(x: size * nearAnchor, y: size * farAnchor)
            ),
            battery: Battery(
                drawn: cornerDrawn,
                iconWidth: iconWidth,
                iconHeight: iconWidth / Law.batteryBodyAspect,
                showsLevel: cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                offset: corner
            ),
            phone: Phone(
                drawn: cornerDrawn,
                glyph: sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph)),
                offset: corner
            ),
            orbit: Orbit(
                drawn: size >= Law.orbitMinAvatar,
                fontSize: fontSize,
                radius: sized(radius),
                side: sized(2 * (radius + fontSize)),
                reach: sized(radius + fontSize / 2 - size / 2)
            )
        )
    }`;

const KOTLIN_FORMULA = `        /** La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne. */
        public fun badgeScale(nominal: Double): Double =
            if (nominal <= Law.scaleKnee) nominal else Law.scaleKnee + (nominal - Law.scaleKnee) * Law.scaleSlopeBeyond

        public fun resolve(nominal: Double, outerRadius: Double? = null, here: Boolean = false): AvatarAdornments {
            val size = if (usable(nominal)) nominal else 0.0
            val painted = if (outerRadius != null && usable(outerRadius)) outerRadius else 0.0
            val shown = size > 0.0
            val scale = badgeScale(size)
            fun sized(value: Double): Double = if (shown) value else 0.0

            val circleDrawn = size >= Law.circleMinAvatar
            val circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
            val moodSide = sized(maxOf(Law.moodMinSide, scale * Law.moodRatio, if (circleDrawn) circleDiameter else 0.0))
            val iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
            val corner = if (shown) {
                AvatarAdornmentPoint(scale * Law.batteryOffsetXRatio, scale * Law.batteryOffsetYRatio)
            } else {
                AvatarAdornmentPoint(0.0, 0.0)
            }
            val cornerDrawn = size >= Law.batteryMinAvatar

            val fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
            val radius = maxOf(size / 2 + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2
            val presenceRatio = if (here) Law.presenceHereRatio else Law.presenceRatio

            return AvatarAdornments(
                rim = sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax)),
                presence = Presence(
                    diameter = sized(maxOf(Law.presenceMinDiameter, scale * presenceRatio)),
                    center = AvatarAdornmentPoint(size * FAR_ANCHOR, size * FAR_ANCHOR),
                ),
                mood = Mood(drawn = shown, side = moodSide, glyph = moodSide * Law.moodGlyphRatio, overhang = scale * Law.moodOverhangRatio),
                circle = CircleBadge(
                    drawn = circleDrawn,
                    diameter = circleDiameter,
                    glyph = circleDiameter * Law.circleGlyphRatio,
                    center = AvatarAdornmentPoint(size * NEAR_ANCHOR, size * FAR_ANCHOR),
                ),
                battery = Battery(
                    drawn = cornerDrawn,
                    iconWidth = iconWidth,
                    iconHeight = iconWidth / Law.batteryBodyAspect,
                    showsLevel = cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                    offset = corner,
                ),
                phone = Phone(
                    drawn = cornerDrawn,
                    glyph = sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph)),
                    offset = corner,
                ),
                orbit = Orbit(
                    drawn = size >= Law.orbitMinAvatar,
                    fontSize = fontSize,
                    radius = sized(radius),
                    side = sized(2 * (radius + fontSize)),
                    reach = sized(radius + fontSize / 2 - size / 2),
                ),
            )
        }`;

export function renderAvatarAdornmentsSwift(): GeneratedMirror {
  assertTemplateMatchesLaw('Swift', SWIFT_FORMULA);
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
  assertTemplateMatchesLaw('Kotlin', KOTLIN_FORMULA);
  const formula = KOTLIN_FORMULA.replace(/\bLaw\.([A-Za-z0-9]+)/g, (_, name: string) => `Law.${screaming(name)}`);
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
const FRAMED_SIZES: readonly number[] = [40, 44, 56, 88, 112, 160];
const FRAME_REACHES: readonly number[] = [1.2, 1.4];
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

const roundDeep = (value: unknown): unknown => {
  if (typeof value === 'number') {
    const rounded = Math.round(value * 10_000) / 10_000;
    return rounded === 0 ? 0 : rounded;
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, roundDeep(inner)]));
  }
  return value;
};

export function renderAvatarAdornmentsFixtures(): GeneratedMirror {
  const cases = fixtureInputs().map((entry) => ({ ...entry, expected: roundDeep(resolveAvatarAdornments(entry.input)) }));
  const content = [
    '{',
    '  "law": "packages/shared/utils/avatar-adornments.ts",',
    '  "generator": "packages/shared/scripts/generate-avatar-adornments-mirrors.ts",',
    '  "units": "px = pt = dp ; origine : coin haut, côté début de ligne, de l\'empreinte ; valeurs arrondies à 1e-4",',
    '  "cases": [',
    cases.map((entry) => `    ${JSON.stringify(entry)}`).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n');
  return { path: AVATAR_ADORNMENTS_FIXTURES_PATH, content };
}

export const renderAvatarAdornmentsMirrors = (): readonly GeneratedMirror[] => [
  renderAvatarAdornmentsSwift(),
  renderAvatarAdornmentsKotlin(),
  renderAvatarAdornmentsFixtures(),
];

const readOrEmpty = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const drifted = renderAvatarAdornmentsMirrors().filter(
    (mirror) => readOrEmpty(resolve(AVATAR_ADORNMENTS_REPO_ROOT, mirror.path)) !== mirror.content,
  );
  if (process.argv.includes('--check')) {
    drifted.forEach((mirror) => console.error(`${mirror.path} a dérivé de la loi — bun run avatar-adornments:generate`));
    process.exit(drifted.length === 0 ? 0 : 1);
  }
  drifted.forEach((mirror) => writeFileSync(resolve(AVATAR_ADORNMENTS_REPO_ROOT, mirror.path), mirror.content));
  console.log(drifted.length === 0 ? 'miroirs à jour' : `régénérés : ${drifted.map((mirror) => mirror.path).join(', ')}`);
}
