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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.app.feed.LocalSceneKernelKeeper
import me.meeshy.app.feed.SceneKernelKeeper
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.stories.rememberSceneKernelKeep
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.post.PublicationKeepingPermissions
import me.meeshy.ui.R
import me.meeshy.ui.component.kernel.KeepingPermissionHost
import me.meeshy.ui.component.kernel.LocalKeepingPermission

/**
 * La garde du RENDU d'une publication (#22821) dans toute l'application : la coche de l'auteur, et le moteur
 * d'« Enregistrer » qui rend l'œuvre d'un autre avant de la remettre au Kernel. Après [KernelKeepLocalsProvider], dont il
 * lit le verbe.
 */
class PublicationKeepingLocalsProvider @Inject constructor(
    private val permissions: PublicationKeepingPermissions,
    private val toasts: FeedbackToastCenter,
    @ApplicationContext private val context: Context,
) : AppLocalsProvider {
    override val order: Int get() = 1

    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        val scope = rememberCoroutineScope()
        val host = remember(scope) { Host(scope) }
        val sceneKernelKeep = rememberSceneKernelKeep(KERNEL_RENDER_KEY)
        val sceneKeeper: SceneKernelKeeper = remember(sceneKernelKeep) { { work, scenes -> sceneKernelKeep(work, scenes.items, scenes.accentHex, scenes.provenance) } }
        CompositionLocalProvider(LocalKeepingPermission provides host, LocalSceneKernelKeeper provides sceneKeeper, content = content)
    }

    private inner class Host(private val scope: CoroutineScope) : KeepingPermissionHost {
        @Composable
        override fun isAllowed(postId: String, served: Boolean): Boolean {
            val written by permissions.written.collectAsState()
            return written[postId] ?: served
        }

        override fun set(postId: String, allowed: Boolean) {
            scope.launch {
                if (!permissions.set(postId, allowed)) toasts.show(context.getString(R.string.publication_keeping_error), FeedbackToastKind.ERROR)
            }
        }
    }

    private companion object {
        const val KERNEL_RENDER_KEY = "kernel-render"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PublicationKeepingLocalsModule {
    @Binds
    @IntoSet
    fun bindLocals(provider: PublicationKeepingLocalsProvider): AppLocalsProvider
}
