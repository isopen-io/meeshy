package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.ui.component.feedback.LocalFeedbackToastCenter

/** Fournit la pile des toasts de retour à tout l'arbre : « Enregistrer » d'un média s'y annonce, comme sur iOS (#22590). */
class FeedbackToastCenterLocalsProvider @Inject constructor(
    private val toasts: FeedbackToastCenter,
) : AppLocalsProvider {
    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        CompositionLocalProvider(LocalFeedbackToastCenter provides toasts, content = content)
    }
}

@Module
@InstallIn(SingletonComponent::class)
abstract class FeedbackToastCenterLocalsModule {
    @Binds
    @IntoSet
    abstract fun bindFeedbackToastCenterLocalsProvider(provider: FeedbackToastCenterLocalsProvider): AppLocalsProvider
}
