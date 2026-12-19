package me.meeshy.ui.component.contentcard

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import me.meeshy.sdk.model.contentcard.PublicationVisualAlignment
import me.meeshy.sdk.model.contentcard.PublicationVisualMotif
import me.meeshy.sdk.model.contentcard.PublicationVisualPaletteColors
import me.meeshy.sdk.model.contentcard.PublicationVisualPalettes
import me.meeshy.sdk.model.contentcard.PublicationVisualSeed
import me.meeshy.sdk.model.contentcard.PublicationVisualTypeface
import me.meeshy.ui.R
import me.meeshy.ui.theme.hexColor

/**
 * **Le visuel d'une publication sans média** (#21165, graine #21166) — un post texte, une humeur, le fond d'un son : le
 * visuel « Imager » que la graine de l'identifiant tire ([me.meeshy.sdk.model.contentcard.ContentCard.imagerSeed]),
 * toujours le même pour la même publication, sur les trois plateformes et dans son image d'aperçu. Planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 2 et § 5 ; miroir d'iOS `ContentLinkCardImagerFace`.
 *
 * Les couleurs sont les 14 palettes d'Imager ([PublicationVisualPalettes]). Le texte est celui que le Prisme sert au
 * lecteur. Décoratif pour TalkBack : la carte se dit en une phrase.
 */
@Composable
internal fun ContentLinkCardImagerFace(seed: PublicationVisualSeed, text: String?, emoji: String?, height: Dp) {
    val colors = remember(seed.palette) { PublicationVisualPalettes.all.first { it.id == seed.palette } }
    val centered = seed.alignment == PublicationVisualAlignment.CENTER
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(height)
            .clipToBounds()
            .imagerBackground(colors)
            .clearAndSetSemantics {}
            .testTag(ImagerFaceTag),
    ) {
        if (seed.motif == PublicationVisualMotif.CADRE) {
            Box(
                Modifier.fillMaxSize().padding(ImagerFaceLayout.frameInset)
                    .border(1.5.dp, hexColor(colors.accent).copy(alpha = FRAME_ALPHA), RoundedCornerShape(ImagerFaceLayout.frameRadius)),
            )
        }
        Box(
            contentAlignment = if (centered) Alignment.Center else Alignment.CenterStart,
            modifier = Modifier
                .fillMaxSize()
                .rotate(seed.tilt.degrees.toFloat())
                .padding(horizontal = ImagerFaceLayout.horizontalInset, vertical = ImagerFaceLayout.verticalInset),
        ) {
            ImagerBlock(seed, colors, text, emoji, centered)
        }
    }
}

@Composable
private fun ImagerBlock(seed: PublicationVisualSeed, colors: PublicationVisualPaletteColors, text: String?, emoji: String?, centered: Boolean) {
    val ink = hexColor(colors.ink)
    val accent = hexColor(colors.accent)
    val served = text?.let(ContentLinkCardImagerText::body)?.takeIf { it.text.isNotEmpty() }
    Box {
        if (seed.motif == PublicationVisualMotif.GUILLEMETS) {
            Text(
                "“",
                color = accent.copy(alpha = QUOTE_ALPHA),
                fontSize = QUOTE_SIZE.sp,
                fontFamily = FontFamily.Serif,
                modifier = Modifier.align(if (centered) Alignment.TopCenter else Alignment.TopStart).offset(x = if (centered) 0.dp else (-8).dp, y = (-34).dp),
            )
        }
        Column(
            horizontalAlignment = if (centered) Alignment.CenterHorizontally else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier
                .fillMaxWidth()
                .then(
                    if (seed.motif == PublicationVisualMotif.PANNEAU) {
                        Modifier.background(Color.White.copy(alpha = if (colors.isDark) PANEL_ALPHA_DARK else PANEL_ALPHA_LIGHT), RoundedCornerShape(PANEL_RADIUS.dp))
                            .padding(PANEL_RADIUS.dp)
                    } else {
                        Modifier
                    },
                ),
        ) {
            if (seed.motif == PublicationVisualMotif.FILET) {
                Box(Modifier.size(width = 46.dp, height = 4.dp).background(accent, RoundedCornerShape(2.dp)))
            }
            emoji?.let { Text(it, fontSize = EMOJI_SIZE.sp) }
            served?.let { body ->
                Text(
                    body.text,
                    color = ink,
                    fontSize = (if (emoji == null) body.size else MOOD_TEXT_SIZE).sp,
                    fontFamily = seed.typeface.family(),
                    maxLines = ContentLinkCardImagerText.MAX_LINES,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = if (centered) TextAlign.Center else TextAlign.Start,
                )
            }
        }
    }
}

/** Le dégradé à 160° de la palette, et sa lueur posée en haut à droite. */
private fun Modifier.imagerBackground(colors: PublicationVisualPaletteColors): Modifier = drawBehind {
    val radians = Math.toRadians(GRADIENT_DEGREES - 90.0)
    val half = max(size.width, size.height) / 2f
    val dx = (cos(radians) * half).toFloat()
    val dy = (sin(radians) * half).toFloat()
    val center = Offset(size.width / 2f, size.height / 2f)
    val stops = colors.background.map { it.offset.toFloat() to hexColor(it.color) }.toTypedArray()
    drawRect(Brush.linearGradient(colorStops = stops, start = center - Offset(dx, dy), end = center + Offset(dx, dy)))
    ImagerRgba.parse(colors.glow)?.let { glow ->
        drawRect(Brush.radialGradient(listOf(glow, Color.Transparent), center = Offset(size.width * 0.75f, size.height * 0.25f), radius = size.height * 0.8f))
    }
}

/**
 * Les polices d'Imager, rapprochées des faces embarquées par le kit Android (Fredoka, Prata, Caveat, Anton, Saira
 * Condensed, Cutive et Permanent Marker n'y sont pas) : même famille de dessin — ronde, didone, manuscrite, affiche,
 * futuriste, machine, marqueur — sans un octet de plus dans l'APK.
 */
private fun PublicationVisualTypeface.family(): FontFamily = when (this) {
    PublicationVisualTypeface.ROND -> FontFamily(Font(R.font.nunito))
    PublicationVisualTypeface.DIDONE -> FontFamily(Font(R.font.story_abril_fatface))
    PublicationVisualTypeface.PLUME -> FontFamily(Font(R.font.story_courgette))
    PublicationVisualTypeface.AFFICHE -> FontFamily(Font(R.font.story_bebas_neue))
    PublicationVisualTypeface.FUTUR -> FontFamily(Font(R.font.story_orbitron))
    PublicationVisualTypeface.MACHINE -> FontFamily(Font(R.font.story_courier_prime))
    PublicationVisualTypeface.MARQUEUR -> FontFamily(Font(R.font.story_gochi_hand))
    PublicationVisualTypeface.SYSTEME -> FontFamily.Default
}

/** Le corps posé sur le visuel (planche § 5) : un extrait de 140 signes au plus coupé à un mot, et sa taille. */
internal object ContentLinkCardImagerText {
    const val EXCERPT_LIMIT: Int = 140
    const val MAX_LINES: Int = 5

    data class Body(val text: String, val size: Int)

    /** 26 jusqu'à 40 signes, 20 jusqu'à 90, 16 au-delà. */
    fun body(text: String): Body {
        val trimmed = text.trim()
        val body = if (trimmed.length <= EXCERPT_LIMIT) trimmed else excerpt(trimmed)
        val size = when {
            body.length <= 40 -> 26
            body.length <= 90 -> 20
            else -> 16
        }
        return Body(body, size)
    }

    private fun excerpt(text: String): String {
        val cut = text.take(EXCERPT_LIMIT)
        val space = cut.lastIndexOf(' ')
        val kept = if (space > 0) cut.substring(0, space) else cut
        return kept.trim() + "…"
    }
}

/** `rgba(r, g, b, a)` → la couleur ; autre chose → `null`. */
internal object ImagerRgba {
    private val RGBA = Regex("""^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([0-9.]+)\s*\)$""")

    fun parse(value: String?): Color? {
        val match = value?.trim()?.let(RGBA::find) ?: return null
        val (r, g, b, a) = match.destructured
        return Color(r.toInt().coerceIn(0, 255), g.toInt().coerceIn(0, 255), b.toInt().coerceIn(0, 255)).copy(alpha = (a.toFloatOrNull() ?: 0f).coerceIn(0f, 1f))
    }
}

internal object ImagerFaceLayout {
    val faceHeight: Dp = 350.dp
    val soundFaceHeight: Dp = 280.dp
    /** La face d'un contenu dont le texte vit dans la zone du bas (#21338) : assez haute pour l'en-tête et les compteurs. */
    val textlessFaceHeight: Dp = 132.dp
    val horizontalInset: Dp = 22.dp
    val verticalInset: Dp = 50.dp
    val frameInset: Dp = 12.dp
    val frameRadius: Dp = 4.dp
}

internal const val ImagerFaceTag = "content-link-card-imager"

private const val GRADIENT_DEGREES = 160.0
private const val FRAME_ALPHA = 0.55f
private const val QUOTE_ALPHA = 0.3f
private const val QUOTE_SIZE = 86
private const val EMOJI_SIZE = 54
private const val MOOD_TEXT_SIZE = 18
private const val PANEL_RADIUS = 14
private const val PANEL_ALPHA_DARK = 0.08f
private const val PANEL_ALPHA_LIGHT = 0.62f
