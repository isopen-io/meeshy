package me.meeshy.sdk.model.avatar

import kotlin.math.hypot

/**
 * Le rectangle d'un badge dans l'EMPREINTE de l'avatar, en dp : origine en haut, côté DÉBUT de ligne. Un [x] ou un [y]
 * négatif déborde l'empreinte ; le miroir RTL se fait UNE fois, par celui qui pose (jamais ici).
 */
public data class AvatarBadgeFrame(val x: Float, val y: Float, val width: Float, val height: Float) {
    public val centerX: Float get() = x + width / 2f
    public val centerY: Float get() = y + height / 2f

    /** Le même rectangle, miré de bas en haut dans une empreinte [nominal] : la vue Amis pose l'humeur en HAUT côté fin. */
    public fun flippedVertically(nominal: Float): AvatarBadgeFrame = copy(y = nominal - y - height)

    /** Le même rectangle, miré de la fin vers le début dans une empreinte [nominal] : le « + » du rail est le jumeau de l'humeur. */
    public fun flippedHorizontally(nominal: Float): AvatarBadgeFrame = copy(x = nominal - x - width)

    /**
     * Le même rectangle, ramené DANS une empreinte [nominal] : une image qui ne peint rien hors de ses bords (le bitmap
     * d'un widget) garde la taille de la loi et rentre le débord.
     */
    public fun containedIn(nominal: Float): AvatarBadgeFrame = copy(
        x = x.coerceIn(0f, maxOf(0f, nominal - width)),
        y = y.coerceIn(0f, maxOf(0f, nominal - height)),
    )

    /** La cible tactile du badge : centrée sur lui, d'au moins [minimum] de côté — elle déborde sans rien déplacer. */
    public fun touchTarget(minimum: Float): AvatarBadgeFrame {
        val targetWidth = maxOf(width, minimum)
        val targetHeight = maxOf(height, minimum)
        return AvatarBadgeFrame(centerX - targetWidth / 2f, centerY - targetHeight / 2f, targetWidth, targetHeight)
    }
}

/** L'orbite « en écoute » d'une empreinte, en dp : la police, le rayon où se centrent les lettres, le carré, la portée. */
public data class AvatarOrbitFrame(val fontSize: Float, val radius: Float, val side: Float, val reach: Float)

/**
 * OÙ ET À QUELLE TAILLE SE POSE CHAQUE BADGE D'UN AVATAR (#22623) : la projection, en dp, d'[AvatarAdornments.resolve]
 * sur l'EMPREINTE [nominal] — la taille que l'hôte demande, jamais le visage tel qu'il est peint. Tout ce qu'un avatar
 * porte sur Android lit ses tailles et ses ancres ICI : aucun composant ne garde de ratio ni de taille à lui.
 *
 * Un badge absent de la loi à cette taille rend `null` : ce qui ne se dessine pas se DIT encore à TalkBack, par l'hôte.
 * [outerRadius] est le rayon de ce que peint la décoration ÉQUIPÉE : chaque badge glisse sur la diagonale de SON coin
 * jusqu'à en sortir, et l'orbite s'en écarte ; aucune taille ne change (décision porteur, #20532). `null` sans
 * décoration : la loi nue. L'anneau de story n'en est pas une.
 */
public data class AvatarBadgeLayout(val nominal: Float, val outerRadius: Float? = null) {
    private val law: AvatarAdornments = AvatarAdornments.resolve(nominal.toDouble(), outerRadius?.toDouble())
    private val lawHere: AvatarAdornments = AvatarAdornments.resolve(nominal.toDouble(), outerRadius?.toDouble(), here = true)

    /** Le liseré qui détache un badge du visage : peint AUTOUR du badge, il n'entame pas son diamètre. */
    public val rim: Float get() = law.rim.toFloat()

    /** Le diamètre du disque coloré du point : 26 % de l'échelle perçue, 30 % pour « ici ». */
    public fun presenceDiameter(here: Boolean = false): Float = presenceLaw(here).diameter.toFloat()

    /** Le point de présence, liseré COMPRIS, à 45° en bas côté fin : sur le cercle de l'empreinte, ou hors de la décoration. */
    public fun presence(here: Boolean = false): AvatarBadgeFrame =
        rimmed(presenceLaw(here).center, presenceLaw(here).diameter)

    /** L'humeur, qui prend le coin du point : son angle bas-fin déborde l'empreinte de `mood.overhang`. */
    public val mood: AvatarBadgeFrame
        get() {
            val side = law.mood.side
            val origin = nominal.toDouble() + law.mood.overhang - side
            return frame(origin, origin, side, side)
        }

    public val moodGlyph: Float get() = law.mood.glyph.toFloat()

    public val circleDiameter: Float get() = law.circle.diameter.toFloat()

    public val circleGlyph: Float get() = law.circle.glyph.toFloat()

    /** La pastille de cercle, liseré COMPRIS, en bas côté début ; `null` sous le seuil de la loi. */
    public val circle: AvatarBadgeFrame?
        get() = if (law.circle.drawn) rimmed(law.circle.center, law.circle.diameter) else null

    public val peekGlyph: Float get() = law.peek.glyph.toFloat()

    /** 👀 « quelqu'un épie cette conversation », liseré COMPRIS, en haut côté FIN ; `null` sous le seuil de la loi. */
    public val peek: AvatarBadgeFrame?
        get() = if (law.peek.drawn) rimmed(law.peek.center, law.peek.diameter) else null

    /** La zone tactile de 👀 : un carré d'au moins [minimum] centré sur lui, qui déborde l'empreinte ; `null` sans 👀. */
    public fun peekTouchZone(minimum: Float): AvatarBadgeFrame? = peek?.touchTarget(minimum)

    /**
     * Le point ([x], [y]) de l'empreinte est-il à 👀 ? Seulement s'il en est plus près que du centre du visage : sur un
     * petit avatar la zone de 👀 couvre ce centre, qui reste à son hôte (profil, story, détails).
     */
    public fun peekOwnsTouch(x: Float, y: Float): Boolean {
        val badge = peek ?: return false
        val centre = nominal / 2f
        return hypot(x - badge.centerX, y - badge.centerY) < hypot(x - centre, y - centre)
    }

    /** La pile, en haut côté début, en léger débord ; `null` sous le seuil de la loi. */
    public val battery: AvatarBadgeFrame?
        get() = if (law.battery.drawn) {
            frame(law.battery.offset.x, law.battery.offset.y, law.battery.iconWidth, law.battery.iconHeight)
        } else {
            null
        }

    /** Le niveau s'écrit dans la pile seulement quand elle est assez large pour qu'il se lise. */
    public val batteryShowsLevel: Boolean get() = law.battery.showsLevel

    /** Le téléphone injoignable, qui prend le coin de la pile ; `null` sous le seuil de la loi. */
    public val phone: AvatarBadgeFrame?
        get() = if (law.phone.drawn) {
            frame(law.phone.offset.x, law.phone.offset.y, law.phone.glyph, law.phone.glyph)
        } else {
            null
        }

    /** L'orbite « en écoute », au-delà de l'anneau de story et de la décoration ; `null` sous le seuil de la loi. */
    public val orbit: AvatarOrbitFrame? get() = if (law.orbit.drawn) orbitGeometry else null

    /** La géométrie de l'orbite même quand elle ne se dessine pas : une ligne lui réserve sa place sans attendre. */
    public val orbitGeometry: AvatarOrbitFrame
        get() = AvatarOrbitFrame(
            fontSize = law.orbit.fontSize.toFloat(),
            radius = law.orbit.radius.toFloat(),
            side = law.orbit.side.toFloat(),
            reach = law.orbit.reach.toFloat(),
        )

    /**
     * La zone tactile du point : un carré d'au plus [maximum] centré sur lui, qui s'arrête à [centerClearance] du
     * centre du visage — le centre de l'avatar reste à son hôte.
     */
    public fun presenceTouchZone(maximum: Float, centerClearance: Float): AvatarBadgeFrame {
        val center = law.presence.center
        val fromCentre = center.x - nominal.toDouble() / 2
        val side = minOf(maximum.toDouble(), 2 * (fromCentre - centerClearance)).coerceAtLeast(0.0)
        return frame(center.x - side / 2, center.y - side / 2, side, side)
    }

    /**
     * Ce que les badges du BAS (point, humeur, cercle) peignent au-delà de l'empreinte, liseré compris, dessous comme de
     * chaque côté : la marge qu'un hôte serré laisse libre, sans découpe, ni texte, ni voisin.
     */
    public val spill: Float
        get() {
            val dot = presence(here = true)
            val lowest = maxOf(dot.y + dot.height, mood.y + mood.height + rim, circle?.let { it.y + it.height } ?: 0f)
            return maxOf(0f, lowest - nominal)
        }

    private fun presenceLaw(here: Boolean): AvatarAdornments.Presence = if (here) lawHere.presence else law.presence

    private fun rimmed(center: AvatarAdornmentPoint, diameter: Double): AvatarBadgeFrame {
        val side = diameter + 2 * law.rim
        return frame(center.x - side / 2, center.y - side / 2, side, side)
    }

    private fun frame(x: Double, y: Double, width: Double, height: Double): AvatarBadgeFrame =
        AvatarBadgeFrame(x.toFloat(), y.toFloat(), width.toFloat(), height.toFloat())
}
