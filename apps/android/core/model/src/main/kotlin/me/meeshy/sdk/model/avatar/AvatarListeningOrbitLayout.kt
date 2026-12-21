package me.meeshy.sdk.model.avatar

import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.max

/**
 * Ce qu'une personne écoute, en ORBITE autour de son avatar (#19854, port d'`AvatarListeningOrbitLayout` iOS) : le texte
 * suit un cercle posé au-delà de l'anneau de story et de ce que la décoration peint, sans rien recouvrir, et le cercle
 * tourne lentement. Les valeurs sont en dp ; la police, le rayon, le carré et la portée sont ceux de la loi des
 * ornements ([AvatarAdornments], [AvatarBadgeLayout.orbitGeometry]) — le dessin (Canvas Compose) les lit et ne décide rien.
 *
 * `outerRadius` est le rayon de ce qu'une décoration (contour, cadre illustré) peint au-delà de l'EMPREINTE `avatarSize`.
 */
public object AvatarListeningOrbitLayout {
    /** Un tour complet, en millisecondes : assez lent pour se lire en suivant. */
    public const val TURN_DURATION_MILLIS: Int = 14_000

    /** La part du tour laissée vide entre la fin et le début du texte. */
    public const val CLOSING_GAP: Float = 0.12f

    /** Le caractère qui termine un texte trop long pour le tour. */
    public const val ELLIPSIS: String = "…"

    /** Sous le seuil de la loi, l'orbite ne se dessine pas : TalkBack dit encore ce qui s'écoute. */
    public fun isDrawn(avatarSize: Float): Boolean = AvatarBadgeLayout(avatarSize).orbit != null

    /** La taille des lettres, réglée sur l'échelle perçue de l'avatar. */
    public fun fontSize(avatarSize: Float): Float = AvatarBadgeLayout(avatarSize).orbitGeometry.fontSize

    /** Le rayon où se centrent les lettres : leur pied passe au-delà de l'anneau de story et de la décoration. */
    public fun radius(avatarSize: Float, outerRadius: Float? = null): Float =
        AvatarBadgeLayout(avatarSize, outerRadius).orbitGeometry.radius

    /** Le côté du carré qui contient l'orbite et le haut de ses lettres. */
    public fun side(avatarSize: Float, outerRadius: Float? = null): Float =
        AvatarBadgeLayout(avatarSize, outerRadius).orbitGeometry.side

    /** Ce que le carré de l'orbite déborde de l'empreinte, de chaque côté. */
    public fun overflow(avatarSize: Float, outerRadius: Float? = null): Float = (side(avatarSize, outerRadius) - avatarSize) / 2f

    /**
     * Ce que l'orbite déborde VRAIMENT de l'empreinte : jusqu'au haut de ses lettres (iso `FriendRowLayout.orbitReach`
     * iOS). Plus court que [overflow], dont le carré garde une police entière de marge.
     */
    public fun reach(avatarSize: Float, outerRadius: Float? = null): Float =
        AvatarBadgeLayout(avatarSize, outerRadius).orbitGeometry.reach

    /**
     * La marge qu'un côté de l'avatar réserve pour que l'orbite garde [clearance] avant ce qui le borde, quand ce côté en
     * donne déjà [given] (la marge de la ligne, l'écart avant le nom). Réservée qu'une écoute tourne ou non, elle garde
     * le nom immobile quand l'orbite paraît ; jamais négative.
     */
    public fun room(avatarSize: Float, given: Float, clearance: Float, outerRadius: Float? = null): Float =
        max(0f, ceil(reach(avatarSize, outerRadius) + clearance) - given)

    /** La circonférence où courent les lettres. */
    public fun circumference(avatarSize: Float, outerRadius: Float? = null): Float =
        2f * PI.toFloat() * radius(avatarSize, outerRadius)

    /**
     * Les caractères qui tiennent sur le tour, la fin laissée vide ([CLOSING_GAP]) ; un texte trop long garde ce qui
     * tient avec « … » et se termine par lui. [widths] est la largeur mesurée de chaque caractère, dans l'ordre.
     */
    public fun fitted(characters: List<String>, widths: List<Float>, circumference: Float, ellipsisWidth: Float): List<String> {
        val room = circumference * (1f - CLOSING_GAP)
        if (widths.sum() <= room) return characters
        val kept = ArrayList<String>()
        var used = 0f
        for ((character, width) in characters.zip(widths)) {
            if (used + width + ellipsisWidth > room) break
            kept += character
            used += width
        }
        return kept + ELLIPSIS
    }

    /**
     * L'angle (radians, sens horaire depuis le haut) où se centre chaque caractère placé : le texte commence en haut et
     * avance le long du cercle de [radius].
     */
    public fun angles(widths: List<Float>, radius: Float): List<Float> {
        if (radius <= 0f) return widths.map { 0f }
        var travelled = 0f
        return widths.map { width ->
            val angle = (travelled + width / 2f) / radius
            travelled += width
            angle
        }
    }

    /**
     * Les graphèmes d'un texte, pour qu'un émoji composé (🎵, un drapeau) ne soit jamais coupé en deux sur le tour.
     * Découpe par point de code, en gardant les sélecteurs de variante, les liaisons et les modificateurs avec le
     * caractère qu'ils habillent.
     */
    public fun graphemes(text: String): List<String> {
        val out = ArrayList<String>()
        var index = 0
        var joinNext = false
        var openFlag = false
        while (index < text.length) {
            val codePoint = text.codePointAt(index)
            val piece = String(Character.toChars(codePoint))
            val regional = codePoint in REGIONAL_INDICATORS
            val attaches = joinNext || isAttaching(codePoint) || (regional && openFlag)
            if (attaches && out.isNotEmpty()) out[out.lastIndex] = out.last() + piece else out += piece
            openFlag = regional && !openFlag
            joinNext = codePoint == ZERO_WIDTH_JOINER
            index += Character.charCount(codePoint)
        }
        return out
    }

    private fun isAttaching(codePoint: Int): Boolean =
        codePoint == ZERO_WIDTH_JOINER ||
            codePoint in VARIATION_SELECTORS ||
            codePoint in SKIN_TONES ||
            codePoint == COMBINING_ENCLOSING_KEYCAP ||
            Character.getType(codePoint) == Character.NON_SPACING_MARK.toInt()

    private const val ZERO_WIDTH_JOINER = 0x200D
    private const val COMBINING_ENCLOSING_KEYCAP = 0x20E3
    private val VARIATION_SELECTORS = 0xFE00..0xFE0F
    private val SKIN_TONES = 0x1F3FB..0x1F3FF
    private val REGIONAL_INDICATORS = 0x1F1E6..0x1F1FF
}
