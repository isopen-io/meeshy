package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.currentBackStackEntryAsState
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.navigation.graph.KernelDestinations
import me.meeshy.app.startup.AppOverlay
import me.meeshy.sdk.lock.KernelDoor

/**
 * Présente le Kernel qu'une liste ou un chat rangé demande (#26785). La demande est un ÉTAT : une activité recréée la
 * retrouve, et elle attend la fin de la connexion, dont le graphe se remonte.
 */
class KernelDoorOverlay @Inject constructor(private val door: KernelDoor) : AppOverlay {
    @Composable
    override fun Content(navController: NavHostController) {
        val requested by door.requested.collectAsState()
        val current by navController.currentBackStackEntryAsState()
        val ready = current?.destination?.route.let { it != null && it != Routes.LOGIN }
        LaunchedEffect(navController, requested, ready) {
            val opening = requested?.takeIf { ready } ?: return@LaunchedEffect
            navController.navigateSingleTop(KernelDestinations.ROUTE)
            door.presented(opening)
        }
    }
}

/**
 * Un chat rangé dans le Kernel, ouvert d'ailleurs que du Kernel (notification, lien, recherche) : c'est le Kernel qui
 * demande son code. Refermé sans l'avoir ouvert, il rend la main à l'écran d'où l'on venait.
 */
@Composable
internal fun KernelKeepsChat(conversationId: String, viewModel: ChatLockGateViewModel, onBack: () -> Unit) {
    var asked by rememberSaveable(conversationId) { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(conversationId, viewModel, lifecycle) {
        if (!asked) {
            asked = true
            viewModel.askKernel(conversationId)
        }
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            viewModel.awaitKernel(conversationId)
            if (viewModel.staysInKernel(conversationId)) {
                viewModel.abandon(conversationId)
                onBack()
            }
        }
    }
}

/** Ouvre le chat que le Kernel vient d'admettre ; s'il attendait dessous, il est rejoint. */
@Composable
internal fun rememberChatOpener(navController: NavHostController): (String) -> Unit {
    val navigator = LocalAppNavigator.current
    return remember(navigator, navController) {
        { id -> if (navigator != null) navigator.openConversation(id) else navController.navigateSingleTop(Routes.chat(id)) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelDoorHostModule {
    @Binds
    @IntoSet
    fun bindOverlay(overlay: KernelDoorOverlay): AppOverlay
}
