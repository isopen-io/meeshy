package me.meeshy.app.navigation.graph

import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.app.chat.space.MeeshySpaceScreen
import me.meeshy.app.composer.inbound.ComposerSeedStore
import me.meeshy.app.composer.inbound.InboundSource
import me.meeshy.app.navigation.ProfileRoutes
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.SheetStyle
import me.meeshy.app.navigation.pushFrom
import me.meeshy.app.navigation.rememberRootConversationOpener
import me.meeshy.app.navigation.sheetComposable
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.composer.ComposerOrigin

/**
 * L'espace Meeshy en plein écran (#24442), présenté en couverture depuis ma page, comme sur iOS (`MeeshySpaceDoor`). « Publier »
 * ouvre le studio par la porte des médias venus d'ailleurs : le format, l'audience et la légende s'y choisissent, et la
 * couverture se referme sous lui.
 */
class MeeshySpaceDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.sheetComposable(ProfileRoutes.SPACE, navController, style = SheetStyle.COVER) { entry, dismiss ->
            val studio: MeeshySpaceStudioViewModel = hiltViewModel()
            MeeshySpaceScreen(
                onClose = dismiss,
                onOpenConversation = rememberRootConversationOpener(navController),
                onPublish = { item ->
                    val route = studio.route(item)
                    if (route != null) navController.pushFrom(entry, route)
                    route != null
                },
            )
        }
    }
}

/** Remet au studio une copie à lui du média choisi, qu'il reprend une fois par son jeton. */
@HiltViewModel
class MeeshySpaceStudioViewModel @Inject constructor(private val seeds: ComposerSeedStore) : ViewModel() {
    /** La route du studio ouvert sur [item] ; `null` : ses octets ne sont ni une photo ni une vidéo que le studio prend. */
    suspend fun route(item: MediaUploadItem): String? = withContext(Dispatchers.IO) {
        seeds.stash(listOf(InboundSource({ item.source.open() }, item.mimeType)))?.let { Routes.composer(ComposerOrigin.Share, it) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MeeshySpaceDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: MeeshySpaceDestinations): NavGraphContributor
}
