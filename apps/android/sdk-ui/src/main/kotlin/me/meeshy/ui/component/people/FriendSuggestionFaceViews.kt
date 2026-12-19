package me.meeshy.ui.component.people

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import coil.compose.AsyncImage
import java.util.Locale
import me.meeshy.sdk.model.friend.FriendSuggestionFace
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.sdk.util.resolveServedImageUrl
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.bubble.CompactFlagChip
import me.meeshy.ui.component.bubble.LanguageChip
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * La teinte d'une personne proposée (#21346) : l'accent de sa fiche publique quand la passerelle le
 * sert, sinon la couleur déterministe de son [name] — la même pour la carte de la bande et la ligne
 * de la vue Amis.
 */
public fun friendSuggestionAccent(face: FriendSuggestionFace, name: String): Color =
    hexColor(face.accentHex.orEmpty(), hexColor(DynamicColorGenerator.colorForName(name), MeeshyPalette.Indigo500))

/**
 * Le fond d'en-tête d'une suggestion : le dégradé de l'[accent], et la bannière de la personne
 * par-dessus quand elle en a une. Le dégradé reste dessous : il tient la place pendant le
 * chargement et si la photo échoue. Décoratif, donc absent de TalkBack.
 */
@Composable
public fun FriendSuggestionBanner(face: FriendSuggestionFace, accent: Color, modifier: Modifier = Modifier) {
    val apiBaseUrl = LocalMediaBaseUrl.current
    val photo = remember(face.bannerUrl, apiBaseUrl) { resolveServedImageUrl(face.bannerUrl, apiBaseUrl) }
    Box(
        modifier
            .background(
                Brush.linearGradient(listOf(accent.copy(alpha = MeeshyOpacity.intense), accent.copy(alpha = MeeshyOpacity.medium))),
            )
            .decorative(),
    ) {
        if (photo != null) {
            AsyncImage(
                model = photo,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}

/**
 * Les langues déclarées d'une suggestion : deux drapeaux au plus, soulignés de la couleur de leur
 * langue ([CompactFlagChip], l'indicateur de langue des bulles), puis « +n ». TalkBack lit UNE
 * phrase, avec le nom de chaque langue dans la langue de l'interface. Rien si aucune n'est servie.
 */
@Composable
public fun FriendSuggestionLanguageBadges(face: FriendSuggestionFace, modifier: Modifier = Modifier) {
    if (face.languages.isEmpty()) return
    val interfaceLocale: Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val names = face.languages.map { sharedLanguageName(it.code, interfaceLocale) } +
        listOfNotNull(overflowText(face.moreLanguages))
    val spoken = stringResource(R.string.friend_suggestion_languages_a11y, names.joinToString(", "))
    Row(
        modifier = modifier.clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        face.languages.forEach { language ->
            CompactFlagChip(
                chip = LanguageChip(code = language.code, info = language.info, isOriginal = false, isActive = true),
                onColor = hexColor(language.colorHex, MeeshyTheme.tokens.textSecondary),
                onFlagTap = null,
            )
        }
        overflowText(face.moreLanguages)?.let { more ->
            Text(
                text = more,
                fontSize = MeeshyFontSize.footnote,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textSecondary,
                maxLines = 1,
            )
        }
    }
}

/**
 * Le drapeau du pays d'une suggestion, dans une pastille translucide lisible sur une bannière comme
 * sur le verre. Il n'existe que si la passerelle sert un pays, donc un pays AUTRE que celui du
 * lecteur ; TalkBack lit le nom du pays dans la langue de l'interface.
 */
@Composable
public fun FriendSuggestionCountryFlag(face: FriendSuggestionFace, modifier: Modifier = Modifier) {
    val flag = face.countryFlag ?: return
    val interfaceLocale: Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val spoken = stringResource(R.string.friend_suggestion_country_a11y, face.countryName(interfaceLocale).orEmpty())
    Text(
        text = flag,
        fontSize = MeeshyFontSize.label,
        maxLines = 1,
        modifier = modifier
            .clip(CircleShape)
            .background(MeeshyTheme.tokens.backgroundPrimary.copy(alpha = MeeshyOpacity.heavy))
            .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs)
            .clearAndSetSemantics { contentDescription = spoken },
    )
}

private fun overflowText(more: Int): String? = if (more > 0) "+$more" else null
