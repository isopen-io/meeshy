package me.meeshy.app.feed

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import me.meeshy.sdk.model.text.HashtagLink
import me.meeshy.ui.accessibility.ProvideSpokenLanguage
import me.meeshy.ui.component.bubble.RichPostText
import me.meeshy.ui.component.contentcard.PostTextContentCard
import me.meeshy.ui.profile.LocalProfileSheetOpener
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Corps de la carte : texte du post (texte riche, abrégé en mots, façade YouTube) puis l'action de traduction.
 */
@Composable
internal fun FeedPostCardBody(
    post: FeedPostPresentation,
    onOpenHashtag: (String) -> Unit = {},
    onOpenProfile: ((String) -> Unit)? = null,
    translation: SocialTranslationRow? = null,
) {
    val profileOpener = LocalProfileSheetOpener.current
    Column {
        if (post.content.isNotBlank()) {
            Spacer(Modifier.height(MeeshySpacing.md))
            ProvideSpokenLanguage(translation?.textLanguage) {
                RichPostText(
                    text = post.content,
                    color = MeeshyTheme.tokens.textPrimary,
                    postId = post.id,
                    style = MaterialTheme.typography.bodyMedium,
                    trackedLinks = post.trackedLinks.takeIf { it.isNotEmpty() },
                    validUsernames = post.mentionUserIds.keys,
                    mentionDisplayNames = post.mentionDisplayNames.takeIf { it.isNotEmpty() },
                    onHashtagClick = onOpenHashtag,
                    onMentionClick = { username -> post.mentionProfile(username)?.let(profileOpener::open) },
                )
            }
            // Le premier lien de contenu du texte, déplié en carte vivante sous le texte (#19331).
            PostTextContentCard(text = post.content, postId = post.id)
        }

        if (translation?.hasAction == true) {
            Spacer(Modifier.height(MeeshySpacing.xs))
            SocialTranslationMark(translation)
        }
    }
}

/**
 * Un toucher sur un `#tag` du texte ouvre ses résultats (iOS `Route.hashtagResults`) ; tout
 * autre lien garde le gestionnaire du système.
 */
@Composable
internal fun HashtagAwareLinks(onOpenHashtag: (String) -> Unit, content: @Composable () -> Unit) {
    val system = LocalUriHandler.current
    val handler = remember(system, onOpenHashtag) {
        object : UriHandler {
            override fun openUri(uri: String) {
                HashtagLink.tagFrom(uri)?.let(onOpenHashtag) ?: system.openUri(uri)
            }
        }
    }
    CompositionLocalProvider(LocalUriHandler provides handler, content = content)
}
