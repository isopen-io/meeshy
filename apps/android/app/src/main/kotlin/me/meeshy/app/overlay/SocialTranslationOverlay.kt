package me.meeshy.app.overlay

import androidx.compose.runtime.Composable
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.feed.ProvideSocialTranslations
import me.meeshy.app.feed.SocialTranslationSheet
import me.meeshy.app.feed.SocialTranslations
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.startup.AppOverlay

/** Les traductions des publications, des réels et des commentaires, servies à tout l'arbre. */
class SocialTranslationLocals @Inject constructor(private val translations: SocialTranslations) : AppLocalsProvider {
    @Composable
    override fun Provide(content: @Composable () -> Unit) = ProvideSocialTranslations(translations, content)
}

/** La feuille de traduction des contenus sociaux, une seule pour tous les écrans, sous la pilule des traductions. */
class SocialTranslationOverlay @Inject constructor(private val translations: SocialTranslations) : AppOverlay {
    override val order: Int = 805

    @Composable
    override fun Content(navController: NavHostController) {
        SocialTranslationSheet(translations)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SocialTranslationOverlayModule {
    @Binds
    @IntoSet
    fun bindLocals(locals: SocialTranslationLocals): AppLocalsProvider

    @Binds
    @IntoSet
    fun bindOverlay(overlay: SocialTranslationOverlay): AppOverlay
}
