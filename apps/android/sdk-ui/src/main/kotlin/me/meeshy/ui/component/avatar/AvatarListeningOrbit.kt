package me.meeshy.ui.component.avatar

import androidx.annotation.StringRes
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.listening.ListeningStore
import me.meeshy.sdk.model.avatar.AvatarListeningOrbitLayout
import me.meeshy.sdk.model.relation.ListeningBand
import me.meeshy.sdk.model.relation.ListeningEntry
import me.meeshy.sdk.model.relation.NowPlayingCategory
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/** Le magasin des écoutes de la session, fourni à la racine (`MainActivity`). Absent (aperçus, tests) : aucune orbite. */
val LocalListeningStore = staticCompositionLocalOf<ListeningStore?> { null }

/** Étiquette de test de l'orbite : absente de l'arbre quand rien n'est écouté. */
const val AvatarListeningOrbitTestTag: String = "avatar-listening-orbit"

/**
 * Ce qu'écoute [userId], lu AU PLUS BAS niveau (seule la surface qui l'appelle se recompose). `null` sans écoute servie,
 * et dès son échéance passée : le magasin l'éteint de lui-même, sans attendre `now-playing:cleared`.
 */
@Composable
fun rememberListening(userId: String?): ListeningEntry? {
    val store = LocalListeningStore.current ?: return null
    if (userId.isNullOrBlank()) return null
    val flow = remember(store, userId) { store.entryOf(userId) }
    val initial = remember(store, userId) { store.roster.value.entryOf(userId, System.currentTimeMillis()) }
    val entry by flow.collectAsStateWithLifecycle(initialValue = initial)
    return entry
}

@StringRes
private fun NowPlayingCategory.labelRes(): Int = when (this) {
    NowPlayingCategory.MUSIC -> R.string.listening_category_music
    NowPlayingCategory.VIDEO -> R.string.listening_category_video
    NowPlayingCategory.BROWSING -> R.string.listening_category_browsing
}

/** Le corps de l'écoute : la catégorie traduite pour un Proche, « titre · origine » tel que servi pour un Sang. */
@Composable
private fun listeningBody(band: ListeningBand): String = when (band) {
    is ListeningBand.Category -> stringResource(band.category.labelRes())
    is ListeningBand.Detailed -> band.text
}

/** Le texte posé sur l'orbite : le glyphe de la catégorie, puis le corps (iso `listening.glyph listening.text` iOS). */
@Composable
fun listeningOrbitText(entry: ListeningEntry): String {
    val band = ListeningBand.of(entry) ?: return ""
    return ListeningBand.glyph(band.category) + " " + listeningBody(band)
}

/** La phrase dite : « En ce moment : Écoute de la musique », « En ce moment : Flowers · Spotify ». */
@Composable
fun listeningSpoken(entry: ListeningEntry): String {
    val band = ListeningBand.of(entry) ?: return ""
    return stringResource(R.string.listening_spoken, listeningBody(band))
}

/**
 * L'ORBITE D'ÉCOUTE (#19854, vue Amis v2 A3) — port de `AvatarListeningOrbit` iOS : [text] suit un cercle AUTOUR d'un
 * avatar d'EMPREINTE [avatarSize], au-delà de l'anneau de story et de ce que sa décoration peint ([outerRadius]), sans
 * rien recouvrir, et le cercle fait un tour en [AvatarListeningOrbitLayout.TURN_DURATION_MILLIS]. Sous Réduire les
 * animations, il reste immobile, le début en haut.
 *
 * Police, rayon et carré viennent de la loi des ornements par [AvatarListeningOrbitLayout] (rayon 33 dans un carré de
 * 82 pour un avatar de 44) : un texte trop long garde ce qui tient et se termine par « … », 12 % du tour restent vides,
 * un emoji n'est jamais coupé. Encre indigo 700 (indigo 100 en sombre). Le carré DÉBORDE l'avatar de
 * [AvatarListeningOrbitLayout.overflow] : il se centre de lui-même sur l'empreinte qui le porte, et l'hôte lui réserve
 * la marge. Décorative : le libellé de l'avatar, ou la phrase de la ligne, dit l'écoute.
 */
@Composable
fun AvatarListeningOrbit(text: String, avatarSize: Dp, modifier: Modifier = Modifier, outerRadius: Dp? = null) {
    val avatar = avatarSize.value
    val painted = outerRadius?.value
    val reduceMotion = LocalReduceMotion.current
    val ink = if (MeeshyTheme.isDark) MeeshyPalette.Indigo100 else MeeshyPalette.Indigo700
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    // La police suit l'avatar, pas l'échelle du texte : la géométrie de l'orbite en dépend.
    val style = TextStyle(
        color = ink,
        fontSize = with(density) { AvatarListeningOrbitLayout.fontSize(avatar).dp.toSp() },
        fontWeight = FontWeight.SemiBold,
    )
    val radius = with(density) { AvatarListeningOrbitLayout.radius(avatar, painted).dp.toPx() }
    val glyphs = remember(text, style, radius, measurer) { orbitGlyphs(text, style, radius, measurer) }
    val turn = if (reduceMotion) {
        null
    } else {
        rememberInfiniteTransition(label = "listening-orbit").animateFloat(
            initialValue = 0f,
            targetValue = FULL_TURN_DEGREES,
            animationSpec = infiniteRepeatable(tween(AvatarListeningOrbitLayout.TURN_DURATION_MILLIS, easing = LinearEasing)),
            label = "listening-orbit-turn",
        )
    }
    Canvas(
        modifier = modifier
            .requiredSize(AvatarListeningOrbitLayout.side(avatar, painted).dp)
            .testTag(AvatarListeningOrbitTestTag)
            .clearAndSetSemantics { },
    ) {
        rotate(turn?.value ?: 0f) {
            glyphs.forEach { glyph ->
                rotate(glyph.angleDegrees) {
                    val size = glyph.layout.size
                    drawText(glyph.layout, topLeft = Offset(center.x - size.width / 2f, center.y - radius - size.height / 2f))
                }
            }
        }
    }
}

/** Une lettre posée : sa mise en page et l'angle de son centre, en degrés depuis le haut, dans le sens horaire. */
private class OrbitGlyph(val layout: TextLayoutResult, val angleDegrees: Float)

private fun orbitGlyphs(text: String, style: TextStyle, radius: Float, measurer: TextMeasurer): List<OrbitGlyph> {
    // Une espace seule se mesure nulle : l'espace insécable garde sa chasse.
    val characters = AvatarListeningOrbitLayout.graphemes(text.replace(' ', NO_BREAK_SPACE))
    val laid = HashMap<String, TextLayoutResult>()
    fun measure(character: String) = laid.getOrPut(character) { measurer.measure(character, style, softWrap = false, maxLines = 1) }
    val widths = characters.map { measure(it).size.width.toFloat() }
    val ellipsis = measure(AvatarListeningOrbitLayout.ELLIPSIS).size.width.toFloat()
    val circumference = 2f * Math.PI.toFloat() * radius
    val shown = AvatarListeningOrbitLayout.fitted(characters, widths, circumference, ellipsis).map(::measure)
    val angles = AvatarListeningOrbitLayout.angles(shown.map { it.size.width.toFloat() }, radius)
    return shown.zip(angles) { layout, angle -> OrbitGlyph(layout, Math.toDegrees(angle.toDouble()).toFloat()) }
}

private const val FULL_TURN_DEGREES = 360f
private const val NO_BREAK_SPACE = ' '
