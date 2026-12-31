// GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/avatar-adornments.ts
// Régénérer : `cd packages/shared && bun run avatar-adornments:generate`.
// Fraîcheur gardée par packages/shared/__tests__/avatar-adornments-mirrors.test.ts ;
// comportement gardé par packages/shared/design/appearance/avatar-adornments-fixtures.json (vitest, Swift ET Kotlin).

package me.meeshy.sdk.model.avatar

import kotlin.math.floor
import kotlin.math.sqrt

/** Un point dans l'empreinte de l'avatar : origine en haut, côté DÉBUT de ligne. */
public data class AvatarAdornmentPoint(val x: Double, val y: Double)

/**
 * CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS (#22621) : point de présence, humeur, pastille de
 * cercle, batterie (et le téléphone injoignable qui prend son coin), 👀 d'épiage (#26255), orbite d'écoute.
 *
 * UNE grandeur décide des TAILLES : `nominal`, la taille que l'hôte DEMANDE (44 dans une liste), l'EMPREINTE de
 * l'avatar, jamais le visage tel qu'il est peint.
 *
 * LES BADGES SE POSENT HORS DE LA DÉCORATION, JAMAIS SUR ELLE (#20532). `outerRadius` est le rayon de ce qu'un contour ou
 * un cadre illustré peint autour du visage : chaque badge glisse le long de la diagonale de son coin jusqu'à être entier
 * hors de ce cercle, au liseré près ; l'orbite d'écoute aussi. Sans décoration, les badges sont sur le cercle de
 * l'empreinte, à 45°. L'anneau de story ne déplace rien.
 *
 * Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l'empreinte.
 */
public data class AvatarAdornments(
    /** Le liseré qui détache un badge du visage, commun à tous. */
    val rim: Double,
    val presence: Presence,
    val mood: Mood,
    val circle: CircleBadge,
    val peek: Peek,
    val battery: Battery,
    val phone: Phone,
    val orbit: Orbit,
) {
    public data class Presence(val diameter: Double, val center: AvatarAdornmentPoint)

    public data class Mood(val drawn: Boolean, val side: Double, val glyph: Double, val overhang: Double)

    public data class CircleBadge(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: AvatarAdornmentPoint)

    /** 👀 « quelqu'un épie cette conversation » : coin haut, côté FIN ; [center] en est le milieu. */
    public data class Peek(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: AvatarAdornmentPoint)

    public data class Battery(
        val drawn: Boolean,
        val iconWidth: Double,
        val iconHeight: Double,
        val showsLevel: Boolean,
        val offset: AvatarAdornmentPoint,
    )

    public data class Phone(val drawn: Boolean, val glyph: Double, val offset: AvatarAdornmentPoint)

    public data class Orbit(val drawn: Boolean, val fontSize: Double, val radius: Double, val side: Double, val reach: Double)

    /** Les constantes de la loi, lues dans `AVATAR_ADORNMENT_LAW`. */
    public object Law {
        public const val SCALE_KNEE: Double = 56.0
        public const val SCALE_SLOPE_BEYOND: Double = 0.45
        public const val RIM_RATIO: Double = 0.045
        public const val RIM_MIN: Double = 1.5
        public const val RIM_MAX: Double = 3.0
        public const val PRESENCE_RATIO: Double = 0.26
        public const val PRESENCE_HERE_RATIO: Double = 0.3
        public const val PRESENCE_MIN_DIAMETER: Double = 6.0
        public const val MOOD_RATIO: Double = 0.42
        public const val MOOD_MIN_SIDE: Double = 9.0
        public const val MOOD_GLYPH_RATIO: Double = 0.65
        public const val MOOD_OVERHANG_RATIO: Double = 0.06
        public const val CIRCLE_RATIO: Double = 0.36
        public const val CIRCLE_MIN_DIAMETER: Double = 10.0
        public const val CIRCLE_MAX_DIAMETER: Double = 30.0
        public const val CIRCLE_MIN_AVATAR: Double = 28.0
        public const val CIRCLE_GLYPH_RATIO: Double = 0.6
        public const val PEEK_RATIO: Double = 0.4
        public const val PEEK_MIN_DIAMETER: Double = 12.0
        public const val PEEK_MAX_DIAMETER: Double = 32.0
        public const val PEEK_MIN_AVATAR: Double = 28.0
        public const val PEEK_GLYPH_RATIO: Double = 0.68
        public const val PLATE_BATTERY_X_RIMS: Double = 1.5
        public const val PLATE_BATTERY_Y_RIMS: Double = 1.0
        public const val PLATE_DISC_RIMS: Double = 1.0
        public const val BATTERY_WIDTH_RATIO: Double = 0.46
        public const val BATTERY_MIN_WIDTH: Double = 18.0
        public const val BATTERY_MAX_WIDTH: Double = 34.0
        public const val BATTERY_BODY_ASPECT: Double = 2.1
        public const val BATTERY_MIN_AVATAR: Double = 36.0
        public const val BATTERY_MIN_LEVEL_WIDTH: Double = 22.0
        public const val BATTERY_OFFSET_X_RATIO: Double = -0.08
        public const val BATTERY_OFFSET_Y_RATIO: Double = -0.04
        public const val PHONE_RATIO: Double = 0.3
        public const val PHONE_MIN_GLYPH: Double = 12.0
        public const val PHONE_MAX_GLYPH: Double = 22.0
        public const val ORBIT_MIN_AVATAR: Double = 40.0
        public const val ORBIT_FONT_RATIO: Double = 0.17
        public const val ORBIT_MIN_FONT: Double = 8.0
        public const val ORBIT_MAX_FONT: Double = 14.0
        public const val ORBIT_STORY_RING_OUTSET: Double = 5.5
        public const val ORBIT_GAP: Double = 1.5
    }

    public companion object {
        /** La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne. */
        public fun badgeScale(nominal: Double): Double =
            if (nominal <= Law.SCALE_KNEE) nominal else Law.SCALE_KNEE + (nominal - Law.SCALE_KNEE) * Law.SCALE_SLOPE_BEYOND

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

            val rim = sized(clamp(roundHalfUp(scale * Law.RIM_RATIO * 2) / 2, Law.RIM_MIN, Law.RIM_MAX))
            val half = size / 2
            fun push(x: Double, y: Double, radius: Double): Double =
                if (painted > 0.0 && shown) outward(x, y, reach = painted + rim + radius) else 0.0
            val onCircle = half * sqrt(0.5)

            val presenceDiameter = sized(maxOf(Law.PRESENCE_MIN_DIAMETER, scale * (if (here) Law.PRESENCE_HERE_RATIO else Law.PRESENCE_RATIO)))
            val presencePush = push(onCircle, onCircle, presenceDiameter / 2)
            val circleDrawn = size >= Law.CIRCLE_MIN_AVATAR
            val circleDiameter = sized(clamp(scale * Law.CIRCLE_RATIO, Law.CIRCLE_MIN_DIAMETER, Law.CIRCLE_MAX_DIAMETER))
            val circlePush = push(onCircle, onCircle, circleDiameter / 2)
            val moodSide = sized(maxOf(Law.MOOD_MIN_SIDE, scale * Law.MOOD_RATIO, if (circleDrawn) circleDiameter else 0.0))
            val moodOverhang = scale * Law.MOOD_OVERHANG_RATIO
            val moodReach = half + moodOverhang - moodSide / 2
            val peekDiameter = sized(clamp(scale * Law.PEEK_RATIO, Law.PEEK_MIN_DIAMETER, Law.PEEK_MAX_DIAMETER))
            val peekPush = push(onCircle, onCircle, peekDiameter / 2)

            val iconWidth = sized(clamp(scale * Law.BATTERY_WIDTH_RATIO, Law.BATTERY_MIN_WIDTH, Law.BATTERY_MAX_WIDTH))
            val iconHeight = iconWidth / Law.BATTERY_BODY_ASPECT
            val phoneGlyph = sized(clamp(scale * Law.PHONE_RATIO, Law.PHONE_MIN_GLYPH, Law.PHONE_MAX_GLYPH))
            val cornerX = sized(scale * Law.BATTERY_OFFSET_X_RATIO)
            val cornerY = sized(scale * Law.BATTERY_OFFSET_Y_RATIO)
            val cornerDrawn = size >= Law.BATTERY_MIN_AVATAR
            val capsuleEnd = iconHeight / 2 + rim * Law.PLATE_BATTERY_Y_RIMS
            val capsuleWidth = iconWidth + 2 * rim * Law.PLATE_BATTERY_X_RIMS
            val batteryPush = push(half - (cornerX + capsuleWidth - capsuleEnd), half - (cornerY + capsuleEnd), capsuleEnd)
            val discRadius = phoneGlyph / 2 + rim * Law.PLATE_DISC_RIMS
            val phonePush = push(half - (cornerX + discRadius), half - (cornerY + discRadius), discRadius)

            val fontSize = sized(clamp(roundHalfUp(scale * Law.ORBIT_FONT_RATIO), Law.ORBIT_MIN_FONT, Law.ORBIT_MAX_FONT))
            val radius = maxOf(half + Law.ORBIT_STORY_RING_OUTSET, painted) + Law.ORBIT_GAP + fontSize / 2

            return AvatarAdornments(
                rim = rim,
                presence = Presence(
                    diameter = presenceDiameter,
                    center = AvatarAdornmentPoint(size * FAR_ANCHOR + presencePush, size * FAR_ANCHOR + presencePush),
                ),
                mood = Mood(
                    drawn = shown,
                    side = moodSide,
                    glyph = moodSide * Law.MOOD_GLYPH_RATIO,
                    overhang = moodOverhang + push(moodReach, moodReach, moodSide / 2),
                ),
                circle = CircleBadge(
                    drawn = circleDrawn,
                    diameter = circleDiameter,
                    glyph = circleDiameter * Law.CIRCLE_GLYPH_RATIO,
                    center = AvatarAdornmentPoint(size * NEAR_ANCHOR - circlePush, size * FAR_ANCHOR + circlePush),
                ),
                peek = Peek(
                    drawn = size >= Law.PEEK_MIN_AVATAR,
                    diameter = peekDiameter,
                    glyph = peekDiameter * Law.PEEK_GLYPH_RATIO,
                    center = AvatarAdornmentPoint(size * FAR_ANCHOR + peekPush, size * NEAR_ANCHOR - peekPush),
                ),
                battery = Battery(
                    drawn = cornerDrawn,
                    iconWidth = iconWidth,
                    iconHeight = iconHeight,
                    showsLevel = cornerDrawn && iconWidth >= Law.BATTERY_MIN_LEVEL_WIDTH,
                    offset = AvatarAdornmentPoint(cornerX - batteryPush, cornerY - batteryPush),
                ),
                phone = Phone(
                    drawn = cornerDrawn,
                    glyph = phoneGlyph,
                    offset = AvatarAdornmentPoint(cornerX - phonePush, cornerY - phonePush),
                ),
                orbit = Orbit(
                    drawn = size >= Law.ORBIT_MIN_AVATAR,
                    fontSize = fontSize,
                    radius = sized(radius),
                    side = sized(2 * (radius + fontSize)),
                    reach = sized(radius + fontSize / 2 - half),
                ),
            )
        }

        /** Le point à 45° sur le cercle de l'empreinte, en fraction de son diamètre : (1 + cos 45°) / 2. */
        private val FAR_ANCHOR: Double = (1 + sqrt(0.5)) / 2
        private val NEAR_ANCHOR: Double = 1 - FAR_ANCHOR

        private fun usable(value: Double): Boolean = value.isFinite() && value > 0.0
        private fun clamp(value: Double, low: Double, high: Double): Double = minOf(high, maxOf(low, value))
        private fun roundHalfUp(value: Double): Double = floor(value + 0.5)
    }
}
