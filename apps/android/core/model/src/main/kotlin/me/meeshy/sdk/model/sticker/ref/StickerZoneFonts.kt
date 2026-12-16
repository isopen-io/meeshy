// Écrit par apps/web/scripts/sticker-zone-fonts/run.ts (#23530, #23225) depuis les polices servies : ne se modifie pas à la main.
package me.meeshy.sdk.model.sticker.ref

/** Les chasses d'une police de zone par classe de glyphe (`StickerTextMetrics.zoneGlyphClass`), en fraction de la taille. */
data class StickerZoneFontAdvances(
    val space: Double,
    val narrow: Double,
    val wide: Double,
    val capital: Double,
    val small: Double,
    val symbol: Double,
) {
    fun advance(glyphClass: StickerZoneGlyphClass): Double = when (glyphClass) {
        StickerZoneGlyphClass.SPACE -> space
        StickerZoneGlyphClass.NARROW -> narrow
        StickerZoneGlyphClass.WIDE -> wide
        StickerZoneGlyphClass.CAPITAL -> capital
        StickerZoneGlyphClass.SMALL -> small
        StickerZoneGlyphClass.SYMBOL -> symbol
    }
}

/** Une police de zone, servie sous `/stickers/catalogue/<file>`, à sa graisse (`wght`) si elle est variable. */
data class StickerZoneFont(val file: String, val weight: Double?, val advances: StickerZoneFontAdvances)

/** La liste fermée des polices qu'une zone peut déclarer : la table de `packages/shared/types/sticker-zone-fonts.ts`. */
object StickerZoneFonts {
    val TABLE: Map<String, StickerZoneFont> = mapOf(
        "allura" to StickerZoneFont("fonts/allura.ttf", null, StickerZoneFontAdvances(0.219, 0.257, 1.095, 0.868, 0.583, 0.773)),
        "anton" to StickerZoneFont("fonts/anton.ttf", null, StickerZoneFontAdvances(0.235, 0.249, 1.057, 0.5, 0.506, 0.547)),
        "baloo2-800" to StickerZoneFont("fonts/baloo2.ttf", 800.0, StickerZoneFontAdvances(0.2, 0.298, 1.069, 0.705, 0.606, 0.714)),
        "bangers" to StickerZoneFont("fonts/bangers.ttf", null, StickerZoneFontAdvances(0.195, 0.302, 0.987, 0.525, 0.525, 0.626)),
        "bebas-neue" to StickerZoneFont("fonts/bebas-neue.ttf", null, StickerZoneFontAdvances(0.16, 0.5, 0.696, 0.427, 0.427, 0.5)),
        "bungee" to StickerZoneFont("fonts/bungee.ttf", null, StickerZoneFontAdvances(0.225, 0.695, 1.031, 0.759, 0.759, 0.75)),
        "cabin-sketch-700" to StickerZoneFont("fonts/cabin-sketch-700.ttf", null, StickerZoneFontAdvances(0.225, 0.291, 0.918, 0.723, 0.689, 0.716)),
        "caveat-700" to StickerZoneFont("fonts/caveat.ttf", 700.0, StickerZoneFontAdvances(0.242, 0.33, 0.784, 0.619, 0.473, 0.559)),
        "caveat-brush" to StickerZoneFont("fonts/caveat-brush.ttf", null, StickerZoneFontAdvances(0.212, 0.252, 0.803, 0.553, 0.47, 0.64)),
        "courier-prime-700" to StickerZoneFont("fonts/courier-prime-700.ttf", null, StickerZoneFontAdvances(0.6, 0.6, 0.6, 0.6, 0.6, 0.6)),
        "covered-by-your-grace" to StickerZoneFont("fonts/covered-by-your-grace.ttf", null, StickerZoneFontAdvances(0.401, 0.36, 0.98, 0.75, 0.735, 0.583)),
        "finger-paint" to StickerZoneFont("fonts/finger-paint.ttf", null, StickerZoneFontAdvances(0.35, 0.347, 1.056, 0.781, 0.685, 0.724)),
        "fredoka-700" to StickerZoneFont("fonts/fredoka.ttf", 700.0, StickerZoneFontAdvances(0.235, 0.311, 1.068, 0.782, 0.577, 0.768)),
        "gloria-hallelujah" to StickerZoneFont("fonts/gloria-hallelujah.ttf", null, StickerZoneFontAdvances(0.451, 0.272, 0.982, 0.858, 0.69, 0.687)),
        "gochi-hand" to StickerZoneFont("fonts/gochi-hand.ttf", null, StickerZoneFontAdvances(0.237, 0.314, 0.988, 0.672, 0.599, 0.514)),
        "knewave" to StickerZoneFont("fonts/knewave.ttf", null, StickerZoneFontAdvances(0.312, 0.421, 0.976, 0.833, 0.667, 0.833)),
        "londrina-sketch" to StickerZoneFont("fonts/londrina-sketch.ttf", null, StickerZoneFontAdvances(0.2, 0.36, 0.716, 0.518, 0.531, 0.669)),
        "luckiest-guy" to StickerZoneFont("fonts/luckiest-guy.ttf", null, StickerZoneFontAdvances(0.196, 0.452, 1.044, 0.704, 0.691, 0.607)),
        "neonderthaw" to StickerZoneFont("fonts/neonderthaw.ttf", null, StickerZoneFontAdvances(0.237, 0.562, 1.469, 1.389, 0.56, 1.0)),
        "orbitron-800" to StickerZoneFont("fonts/orbitron.ttf", 800.0, StickerZoneFontAdvances(0.315, 0.332, 1.375, 1.003, 0.834, 0.828)),
        "parisienne" to StickerZoneFont("fonts/parisienne.ttf", null, StickerZoneFontAdvances(0.293, 0.5, 1.581, 1.255, 0.724, 0.555)),
        "patrick-hand" to StickerZoneFont("fonts/patrick-hand.ttf", null, StickerZoneFontAdvances(0.23, 0.266, 0.682, 0.655, 0.495, 0.572)),
        "permanent-marker" to StickerZoneFont("fonts/permanent-marker.ttf", null, StickerZoneFontAdvances(0.371, 0.534, 1.154, 0.79, 0.687, 0.755)),
        "pinyon-script" to StickerZoneFont("fonts/pinyon-script.ttf", null, StickerZoneFontAdvances(0.246, 0.374, 1.054, 0.858, 0.731, 0.513)),
        "quicksand-600" to StickerZoneFont("fonts/quicksand.ttf", 600.0, StickerZoneFontAdvances(0.278, 0.263, 0.967, 0.762, 0.634, 0.692)),
        "quicksand-700" to StickerZoneFont("fonts/quicksand.ttf", 700.0, StickerZoneFontAdvances(0.28, 0.294, 0.964, 0.759, 0.638, 0.704)),
        "rock-salt" to StickerZoneFont("fonts/rock-salt.ttf", null, StickerZoneFontAdvances(0.411, 0.526, 1.607, 1.471, 0.972, 1.136)),
        "rubik-wet-paint" to StickerZoneFont("fonts/rubik-wet-paint.ttf", null, StickerZoneFontAdvances(0.186, 0.33, 1.005, 0.772, 0.735, 0.725)),
        "rye" to StickerZoneFont("fonts/rye.ttf", null, StickerZoneFontAdvances(0.245, 0.415, 1.203, 0.841, 0.715, 0.68)),
        "share-tech-mono" to StickerZoneFont("fonts/share-tech-mono.ttf", null, StickerZoneFontAdvances(0.54, 0.54, 0.54, 0.54, 0.54, 0.54)),
        "space-mono-700" to StickerZoneFont("fonts/space-mono-700.ttf", null, StickerZoneFontAdvances(0.612, 0.612, 0.612, 0.612, 0.612, 0.612)),
        "special-elite" to StickerZoneFont("fonts/special-elite.ttf", null, StickerZoneFontAdvances(0.293, 0.569, 0.916, 0.653, 0.661, 0.682)),
        "tilt-neon" to StickerZoneFont("fonts/tilt-neon.ttf", null, StickerZoneFontAdvances(0.215, 0.315, 1.023, 0.732, 0.592, 0.7)),
    )
}
