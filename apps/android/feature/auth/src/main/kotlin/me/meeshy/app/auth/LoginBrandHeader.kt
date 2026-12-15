package me.meeshy.app.auth

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.component.auth.AnimatedBrandLogo
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val LOGO_SIZE = 56.dp
private val LOGO_LINE_WIDTH = 6.dp
private const val TITLE_SIZE_SP = 40
private const val BRAND_NAME = "Meeshy"

internal const val LOGIN_BRAND_LOGO_TAG: String = "login.brand.logo"
internal const val LOGIN_BRAND_NAME_TAG: String = "login.brand.name"

/** Le dégradé du titre et des liens de marque (iOS `purple700 → purple600 → purple500`). */
internal fun loginTitleBrush(): Brush =
    Brush.horizontalGradient(listOf(MeeshyPalette.Purple700, MeeshyPalette.Purple600, MeeshyPalette.Purple500))

/**
 * L'en-tête de la connexion : « (logo) Meeshy » sur UNE ligne, comme le site (#24060) — le logo animé
 * (tracé une fois, sans souffle continu) à gauche du nom en dégradé violet, jamais de retour à la ligne.
 * Le logo est décor ; le titre est un en-tête pour le lecteur d'écran.
 */
@Composable
internal fun LoginBrandHeader(reduceMotion: Boolean, modifier: Modifier = Modifier) {
    val isDark = MeeshyTheme.isDark
    Row(
        modifier = modifier.padding(bottom = MeeshySpacing.xxxl),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(modifier = Modifier.size(LOGO_SIZE).testTag(LOGIN_BRAND_LOGO_TAG)) {
            AnimatedBrandLogo(
                modifier = Modifier.fillMaxSize(),
                color = if (isDark) MeeshyPalette.White else MeeshyPalette.Indigo950,
                lineWidth = LOGO_LINE_WIDTH,
                continuous = false,
                reduceMotion = reduceMotion,
            )
        }
        BasicText(
            text = BRAND_NAME,
            style = MaterialTheme.typography.displaySmall.merge(
                TextStyle(
                    brush = loginTitleBrush(),
                    fontSize = TITLE_SIZE_SP.sp,
                    fontWeight = FontWeight.Bold,
                    fontFamily = FontFamily.SansSerif,
                    shadow = Shadow(
                        color = MeeshyPalette.Purple700.copy(alpha = if (isDark) 0.5f else 0.25f),
                        offset = Offset(0f, 4f),
                        blurRadius = 12f,
                    ),
                ),
            ),
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Clip,
            modifier = Modifier
                .testTag(LOGIN_BRAND_NAME_TAG)
                .semantics { heading() },
        )
    }
}
