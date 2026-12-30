package me.meeshy.app.navigation.graph

import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.kernel.KernelKeepSheet
import me.meeshy.app.kernel.KernelScreen
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.closeSheet
import me.meeshy.app.navigation.navigateSingleTop
import me.meeshy.app.navigation.pushFrom
import me.meeshy.app.navigation.rememberChatOpener
import me.meeshy.app.navigation.rememberKeptMessageOpener
import me.meeshy.app.navigation.sheetComposable
import me.meeshy.core.kernel.kept.KernelKeptLink

/**
 * My Kernel (#23850), présenté en feuille comme sur iOS. L'entrée est la rangée « Ouvrir My Kernel » de l'écran
 * Sécurité, et « Ouvrir » du toast vert d'une garde. Fermer la feuille, c'est sortir du Kernel : ses clés s'effacent
 * avec l'écran. La feuille G6 « Ajouter au Kernel » (#24445) se présente par-dessus l'écran qui l'a demandée.
 */
class KernelDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.sheetComposable(ROUTE, navController, secure = true) { entry, dismiss ->
            val openConversation = rememberKeptMessageOpener(navController)
            val openChat = rememberChatOpener(navController)
            KernelScreen(
                onClose = dismiss,
                onCreatePassword = { navController.pushFrom(entry, Routes.CHANGE_PASSWORD) },
                onOpenLink = { target ->
                    navController.closeSheet(entry)
                    navController.navigateSingleTop(linkRoute(target))
                },
                onOpenConversation = { origin ->
                    navController.closeSheet(entry)
                    openConversation(origin)
                },
                onOpenChat = { id ->
                    navController.closeSheet(entry)
                    openChat(id)
                },
            )
        }
        builder.sheetComposable(KEEP_ROUTE, navController, secure = true) { entry, dismiss ->
            KernelKeepSheet(onClose = dismiss, onCreatePassword = { navController.pushFrom(entry, Routes.CHANGE_PASSWORD) })
        }
    }

    companion object {
        const val ROUTE = "settings/kernel"
        const val KEEP_ROUTE = "kernel/keep"

        /** Là où vit un signet : une story dans son lecteur, une humeur dans sa surface, tout le reste dans sa page. */
        internal fun linkRoute(target: KernelKeptLink.Target): String = when (target) {
            is KernelKeptLink.Community -> CommunityRoutes.detail(target.id)
            is KernelKeptLink.Post -> when (target.type.uppercase()) {
                "STORY" -> StoryRoutes.storyPost(target.id)
                "STATUS" -> Routes.moodSpotlight(target.id)
                else -> Routes.postDetail(target.id)
            }
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: KernelDestinations): NavGraphContributor
}
