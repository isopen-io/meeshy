package me.meeshy.app.reels

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.app.feed.SocialTranslationMark
import me.meeshy.app.feed.SocialTranslationRow
import me.meeshy.feature.reels.R
import me.meeshy.sdk.model.format.CompactCountFormat
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.ui.accessibility.ProvideSpokenLanguage
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.component.fullscreen.LocalFullscreenChromeInteractive
import me.meeshy.ui.format.RelativeTimeFormat
import me.meeshy.ui.format.rememberRelativeTimeStrings
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.component.contentcard.CaptionContentCardScope
import me.meeshy.ui.component.viewer.MediaCaptionOverlay
import me.meeshy.ui.theme.MeeshySpacing
import java.time.ZoneId
import java.util.Locale

/** La hauteur au-delà de laquelle une légende dépliée défile au lieu de monter hors de l'écran. */
private val EXPANDED_CAPTION_MAX_HEIGHT = 240.dp

/**
 * La colonne d'information d'un réel (iOS `ReelPageView.infoOverlay`) : l'auteur et sa ligne méta, la légende repliable,
 * puis l'horodatage et l'action de traduction de la légende.
 */
@Composable
internal fun ReelInfo(
    reel: ReelPresentation,
    isOwn: Boolean,
    onOpenAuthor: (() -> Unit)?,
    modifier: Modifier = Modifier,
    translation: SocialTranslationRow? = null,
) {
    var expanded by rememberSaveable(reel.id) { mutableStateOf(false) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        ReelAuthorRow(reel = reel, isOwn = isOwn, onOpenAuthor = onOpenAuthor)
        if (!reel.caption.isNullOrBlank()) {
            ProvideSpokenLanguage(translation?.textLanguage) {
                ReelCaptionText(
                    text = reel.caption,
                    expanded = expanded,
                    onToggle = { expanded = !expanded },
                    trackedLinks = reel.trackedLinks,
                    contentCard = CaptionContentCardScope(ownerPostId = reel.id, linkSource = reel.captionOriginal),
                )
            }
        }
        ReelMetaRow(createdAtIso = reel.createdAtIso, translation = translation)
    }
}

@Composable
internal fun ReelAuthorRow(
    reel: ReelPresentation,
    isOwn: Boolean,
    onOpenAuthor: (() -> Unit)?,
) {
    val interactive = LocalFullscreenChromeInteractive.current
    val profileLabel = stringResource(R.string.reels_author_profile)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .let { base ->
                if (onOpenAuthor == null || !interactive) base
                else base.clickable(onClickLabel = profileLabel, role = Role.Button, onClick = onOpenAuthor)
            }
            .heightIn(min = 44.dp)
            .padding(end = MeeshySpacing.sm),
    ) {
        MeeshyAvatar(
            name = reel.authorName ?: "?",
            size = 36.dp,
            imageUrl = reel.authorAvatarUrl,
            presence = rememberPresence(reel.authorId.takeUnless { isOwn }),
        )
        Spacer(Modifier.width(MeeshySpacing.sm))
        Column {
            Text(
                text = reel.authorName ?: "",
                color = MeeshyPalette.White,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            ReelAuthorMeta(username = reel.username, reel = reel, isOwn = isOwn)
        }
    }
}

/** `@pseudo`, puis — pour l'auteur seul, à qui la passerelle les sert — impressions et vues : l'icône et le nombre, jamais un zéro. */
@Composable
private fun ReelAuthorMeta(username: String?, reel: ReelPresentation, isOwn: Boolean) {
    val locale = Locale.getDefault()
    val impressionsLabel = stringResource(R.string.reels_impressions)
    val viewsLabel = stringResource(R.string.reels_views)
    val figures = ReelAuthorFigures.of(isOwn, reel.impressionCount, reel.viewCount, locale)
    if (username == null && figures.isEmpty()) return
    val tint = MeeshyPalette.White.copy(alpha = 0.7f)
    val spoken = buildList {
        username?.let { add("@$it") }
        figures.forEach { add((if (it.kind == ReelAuthorFigures.Kind.Impressions) impressionsLabel else viewsLabel) + " " + it.text) }
    }.joinToString(", ")
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
        modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = spoken },
    ) {
        username?.let {
            Text(
                text = "@$it",
                color = tint,
                style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
        }
        figures.forEach { figure ->
            Icon(
                imageVector = if (figure.kind == ReelAuthorFigures.Kind.Impressions) MeeshyIcons.ChartBar else MeeshyIcons.EyeFilled,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(12.dp),
            )
            Text(text = figure.text, color = tint, style = androidx.compose.material3.MaterialTheme.typography.labelSmall, maxLines = 1)
        }
    }
}

/** Les nombres de portée d'un réel, pour son auteur seul : un nombre nul n'est pas écrit, les mots restent lus par le lecteur d'écran. */
internal object ReelAuthorFigures {
    enum class Kind { Impressions, Views }
    data class Figure(val kind: Kind, val text: String)

    fun of(isOwn: Boolean, impressions: Int, views: Int, locale: Locale): List<Figure> {
        if (!isOwn) return emptyList()
        return listOfNotNull(
            impressions.takeIf { it > 0 }?.let { Figure(Kind.Impressions, CompactCountFormat.text(it, locale)) },
            views.takeIf { it > 0 }?.let { Figure(Kind.Views, CompactCountFormat.text(it, locale)) },
        )
    }
}

/**
 * La légende : la loi partagée des 30 → 15 mots, le rendu riche (liens, mentions, hashtags) et l'ombre
 * du [MediaCaptionOverlay] de `:sdk-ui`, la même que la story. En ligne dans la colonne du réel :
 * dépliée, bornée en hauteur et défilante, un toucher du texte bascule. Le premier lien de contenu se montre en carte
 * compacte sous le texte (#19363), élu sur la légende d'origine, jamais celle du réel lui-même.
 */
@Composable
private fun ReelCaptionText(
    text: String,
    expanded: Boolean,
    onToggle: () -> Unit,
    trackedLinks: Map<String, String>?,
    contentCard: CaptionContentCardScope,
) {
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        MediaCaptionOverlay(
            caption = text,
            expanded = expanded,
            onToggle = onToggle,
            trackedLinks = trackedLinks,
            startInset = 0.dp,
            endInset = 0.dp,
            maxExpandedHeight = EXPANDED_CAPTION_MAX_HEIGHT,
            anchoredToParent = false,
            contentCard = contentCard,
        )
    }
}

@Composable
private fun ReelMetaRow(
    createdAtIso: String?,
    translation: SocialTranslationRow?,
) {
    val strings = rememberRelativeTimeStrings()
    val timestamp = remember(createdAtIso, strings) {
        isoToEpochMillisOrNull(createdAtIso)?.let {
            RelativeTimeFormat.short(it, System.currentTimeMillis(), ZoneId.systemDefault(), Locale.getDefault(), strings)
        }
    }
    if (timestamp == null && translation?.hasAction != true) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        timestamp?.let {
            Text(text = it, color = MeeshyPalette.White.copy(alpha = 0.7f), style = androidx.compose.material3.MaterialTheme.typography.labelSmall)
        }
        translation?.takeIf { it.hasAction }?.let { SocialTranslationMark(it, tint = MeeshyPalette.White, statusInk = MeeshyPalette.White) }
    }
}
