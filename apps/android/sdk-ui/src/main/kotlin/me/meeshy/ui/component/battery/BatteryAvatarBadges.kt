package me.meeshy.ui.component.battery

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.battery.BatteryAvatarGlyph
import me.meeshy.sdk.model.battery.BatteryState
import me.meeshy.ui.component.avatar.AvatarBadgeScope
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.theme.MeeshyFriendRowColors
import me.meeshy.ui.theme.MeeshyPalette

/**
 * LA PILE POSÉE SUR UN AVATAR, dans sa couche de badges ([AvatarBadgeScope]) : en haut côté début, en léger débord, à la
 * largeur et à la hauteur que la loi des ornements donne à l'EMPREINTE de l'avatar — aucun hôte ne lui passe de taille.
 * Un fond sombre pour le contraste, le remplissage à la teinte du niveau, le contour, et le niveau écrit DANS l'icône
 * en encre claire cernée d'ombre — jamais à côté, jamais de « % ». En charge, l'éclair se dessine d'abord, le chiffre
 * par-dessus. Sans chiffre ([BatteryAvatarGlyph.number] nul : la loi ne l'écrit pas à cette taille), le remplissage
 * seul. Sous le seuil de la loi, rien ne se peint. Le dessin ne se mire pas en RTL (les coordonnées du canevas sont
 * absolues). Décoratif : l'hôte porte le libellé accessible dans [modifier].
 */
@Composable
fun AvatarBadgeScope.BatteryLevelGlyph(glyph: BatteryAvatarGlyph, modifier: Modifier = Modifier) {
    val frame = layout.battery ?: return
    val width = frame.width.dp
    val height = frame.height.dp
    val tint = glyph.tone.color()
    val numberSize = with(LocalDensity.current) { (height * BatteryAvatarGlyph.NUMBER_HEIGHT_RATIO).toSp() }
    Box(modifier.avatarBadge(frame), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(width, height)) {
            val stroke = size.height * STROKE_RATIO
            val nub = size.width * NUB_RATIO
            val body = Size(size.width - nub - stroke, size.height - stroke)
            val origin = Offset(stroke / 2, stroke / 2)
            val radius = CornerRadius(size.height * CORNER_RATIO)
            drawRoundRect(Color.Black.copy(alpha = 0.6f), origin, body, radius)
            val inner = stroke * 1.3f
            val innerWidth = (body.width - 2 * inner).coerceAtLeast(0f) * glyph.fill.coerceIn(0f, 1f)
            if (innerWidth > 0f) {
                drawRoundRect(tint, Offset(origin.x + inner, origin.y + inner), Size(innerWidth, body.height - 2 * inner), CornerRadius(radius.x / 2))
            }
            drawRoundRect(Color.White, origin, body, radius, style = Stroke(width = stroke))
            drawRect(Color.White, Offset(size.width - nub, size.height * 0.32f), Size(nub, size.height * 0.36f))
            if (glyph.bolt) {
                val cx = origin.x + body.width / 2
                val top = origin.y + body.height * 0.12f
                val bottom = origin.y + body.height * 0.88f
                val half = body.height * 0.32f
                val bolt = Path().apply {
                    moveTo(cx + half * 0.35f, top)
                    lineTo(cx - half, (top + bottom) / 2 + body.height * 0.06f)
                    lineTo(cx, (top + bottom) / 2 + body.height * 0.06f)
                    lineTo(cx - half * 0.35f, bottom)
                    lineTo(cx + half, (top + bottom) / 2 - body.height * 0.06f)
                    lineTo(cx, (top + bottom) / 2 - body.height * 0.06f)
                    close()
                }
                drawPath(bolt, Color.White.copy(alpha = if (glyph.number == null) 0.95f else 0.5f))
            }
        }
        glyph.number?.let { number ->
            Text(
                text = number,
                color = Color.White,
                textAlign = TextAlign.Center,
                maxLines = 1,
                style = TextStyle(
                    fontSize = numberSize,
                    lineHeight = numberSize,
                    fontWeight = FontWeight.Black,
                    shadow = Shadow(Color.Black, blurRadius = 3f),
                ),
                modifier = Modifier.offset(x = -(width * NUB_RATIO / 2)),
            )
        }
    }
}

/**
 * La batterie du pair sur l'avatar d'une ligne de liste (spec 2026-12-06 § 3) : rien hors épisode servi ; le niveau
 * écrit dans l'icône, sans « % », quand la loi lui en donne la place. TalkBack dit TOUJOURS le niveau, même sous la
 * taille où la pile ne se dessine pas.
 */
@Composable
fun AvatarBadgeScope.BatteryAvatarBadge(userId: String?, name: String, modifier: Modifier = Modifier) {
    val state = rememberBattery(userId) ?: return
    val description = batteryDescription(state, name)
    val spoken = modifier.clearAndSetSemantics { contentDescription = description }
    if (layout.battery == null) {
        Box(spoken)
        return
    }
    BatteryLevelGlyph(glyph = BatteryAvatarGlyph.of(state, layout.nominal), modifier = spoken)
}

/**
 * La capsule de la ligne d'ami (vue Amis v2, A2), en haut côté début de l'avatar, au débord de la loi : une capsule
 * sombre, la pile en blanc remplie à la teinte de la phase, à la largeur que la loi donne à l'empreinte. Rien hors
 * épisode servi ni sous le seuil de la loi ; décorative, la phrase de la ligne dit la batterie.
 */
@Composable
fun AvatarBadgeScope.BatteryAvatarCapsule(state: BatteryState, modifier: Modifier = Modifier) {
    val frame = layout.battery ?: return
    Box(
        modifier = modifier
            .avatarBadge(frame)
            .background(MeeshyFriendRowColors.BatteryCapsule, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        BatteryGlyph(BatteryGlyphModel.of(state), width = frame.width.dp - layout.rim.dp * 2, outline = MeeshyPalette.White)
    }
}

private const val NUB_RATIO = 0.09f
private const val STROKE_RATIO = 0.11f
private const val CORNER_RATIO = 0.3f
