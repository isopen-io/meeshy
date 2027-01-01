package me.meeshy.app.navigation

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.async
import me.meeshy.app.feed.LocalPublicationModeration
import me.meeshy.app.feed.PublicationModerationHost
import me.meeshy.app.feed.PublicationVisibilityChange
import me.meeshy.app.feed.publicationVisibilityMessage
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.stories.StoryViewersSheet
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostModerationRepository
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.SessionRepository

/** « Vues » (#26973) et « Visibilité… » (#26974) dans toute l'application : la modération d'une publication d'autrui. */
class PublicationModerationLocalsProvider @Inject constructor(
    private val moderation: PostModerationRepository,
    private val posts: PostRepository,
    private val session: SessionRepository,
    private val toasts: FeedbackToastCenter,
    @ApplicationContext private val context: Context,
) : AppLocalsProvider {
    override val order: Int get() = 1

    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        val scope = rememberCoroutineScope()
        val user by session.currentUser.collectAsState()
        val written by moderation.visibilities.collectAsState()
        val host = remember(scope, user?.id, user?.role, written) {
            PublicationModerationHost(
                viewerId = user?.id,
                viewerRole = user?.role,
                written = written,
                viewersSheet = { postId, onDismiss -> StoryViewersSheet(storyId = postId, accentHex = VIEWERS_ACCENT, onDismiss = onDismiss) },
                // La carte rendue privée quitte l'écran avant la réponse : le résultat se dit quand même.
                change = { change -> scope.async { apply(change) }.await() },
            )
        }
        CompositionLocalProvider(LocalPublicationModeration provides host, content = content)
    }

    internal suspend fun apply(change: PublicationVisibilityChange): Boolean {
        val applied = moderation.setVisibility(change.postId, change.level, change.reason) is NetworkResult.Success
        if (applied && change.level == StoryVisibility.PRIVATE) posts.applyDeletion(change.postId)
        toasts.show(
            context.getString(publicationVisibilityMessage(change.reason, applied)),
            if (applied) FeedbackToastKind.SUCCESS else FeedbackToastKind.ERROR,
        )
        return applied
    }

    private companion object {
        const val VIEWERS_ACCENT = "6366F1"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PublicationModerationLocalsModule {
    @Binds
    @IntoSet
    fun bindLocals(provider: PublicationModerationLocalsProvider): AppLocalsProvider
}
