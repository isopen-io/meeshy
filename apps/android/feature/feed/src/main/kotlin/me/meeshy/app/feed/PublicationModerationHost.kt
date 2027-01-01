package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.PublicationVisibilityModeration
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.ui.component.presentation.MeeshySheetPresence

/** La publication d'autrui qu'un menu modère : son adresse et l'audience que la passerelle a servie. */
data class ModeratedPublication(val postId: String, val visibility: String?)

/** Le niveau choisi et la raison, déjà jugée selon le rang : ce qui part à la passerelle. */
data class PublicationVisibilityChange(
    val postId: String,
    val level: StoryVisibility,
    val reason: PublicationVisibilityModeration.Reason.Accepted,
)

/**
 * Ce que l'application met derrière « Vues » (#26973) et « Visibilité… » (#26974) : qui regarde, les audiences qu'il vient
 * d'écrire, la feuille des vues (elle vit avec les stories) et l'écriture, qui dit elle-même son résultat.
 */
class PublicationModerationHost(
    val viewerId: String?,
    val viewerRole: String?,
    val written: Map<String, StoryVisibility>,
    val viewersSheet: @Composable (postId: String, onDismiss: () -> Unit) -> Unit,
    /** Rend `true` quand la passerelle a appliqué ; l'appelant annulé n'annule que son attente. */
    val change: suspend (PublicationVisibilityChange) -> Boolean,
) {
    fun visibility(publication: ModeratedPublication): String? = written[publication.postId]?.wire ?: publication.visibility

    fun hides(postId: String, authorId: String?): Boolean = written[postId] == StoryVisibility.PRIVATE && authorId != viewerId
}

/** `null` hors de l'application (aperçus, tests) : les deux entrées n'existent pas. */
val LocalPublicationModeration = compositionLocalOf<PublicationModerationHost?> { null }

/** La liste sans ce que la modération vient de rendre privé ; un refus y remet la publication à sa place. */
internal fun List<FeedPostPresentation>.withoutWithdrawn(host: PublicationModerationHost?): List<FeedPostPresentation> =
    if (host == null || none { host.hides(it.id, it.authorId) }) this else filterNot { host.hides(it.id, it.authorId) }

@Composable
internal fun rememberVisiblePosts(posts: List<FeedPostPresentation>): List<FeedPostPresentation> {
    val host = LocalPublicationModeration.current
    return remember(posts, host) { posts.withoutWithdrawn(host) }
}

internal class PublicationModerationControl(
    val viewerRole: String?,
    val visibility: String?,
    val openViewers: () -> Unit,
    val openVisibility: () -> Unit,
)

private enum class ModerationSheet { VIEWERS, VISIBILITY }

/** Les deux gestes de la modération sur [publication] et les feuilles qu'ils ouvrent ; `null` sans hôte. */
@Composable
internal fun rememberPublicationModeration(publication: ModeratedPublication?, onWithdrawn: () -> Unit): PublicationModerationControl? {
    val host = LocalPublicationModeration.current
    if (host == null || publication == null) return null
    val scope = rememberCoroutineScope()
    var sheet by remember(publication.postId) { mutableStateOf<ModerationSheet?>(null) }
    val visibility = host.visibility(publication)
    if (sheet == ModerationSheet.VIEWERS) host.viewersSheet(publication.postId) { sheet = null }
    MeeshySheetPresence(sheet.takeIf { it == ModerationSheet.VISIBILITY }) {
        PublicationVisibilitySheet(
            visibility = visibility,
            viewerRole = host.viewerRole,
            onDismiss = { sheet = null },
            onAccept = { level, reason ->
                sheet = null
                scope.launch {
                    val applied = host.change(PublicationVisibilityChange(publication.postId, level, reason))
                    if (applied && level == StoryVisibility.PRIVATE) onWithdrawn()
                }
            },
        )
    }
    return PublicationModerationControl(
        viewerRole = host.viewerRole,
        visibility = visibility,
        openViewers = { sheet = ModerationSheet.VIEWERS },
        openVisibility = { sheet = ModerationSheet.VISIBILITY },
    )
}
