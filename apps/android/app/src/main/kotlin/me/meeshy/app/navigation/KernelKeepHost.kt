package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.kernel.KernelKeepCoordinator
import me.meeshy.app.kernel.KernelKeepNavigation
import me.meeshy.app.kernel.KernelKeepNavigator
import me.meeshy.app.kernel.KernelKeepPreparingIndicator
import me.meeshy.app.navigation.graph.KernelDestinations
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.app.startup.AppOverlay
import me.meeshy.ui.component.kernel.LocalKernelKeep

/** « Ajouter au Kernel » partout (#24445) : chaque écran lit le verbe par [LocalKernelKeep], sans rien savoir du coffre. */
class KernelKeepLocalsProvider @Inject constructor(
    private val coordinator: KernelKeepCoordinator,
) : AppLocalsProvider {
    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        CompositionLocalProvider(LocalKernelKeep provides coordinator, content = content)
    }
}

/**
 * Présente ce que la garde demande : « Préparation… » tant qu'elle lit ses médias, puis la feuille G6 par-dessus l'écran
 * en cours, ou le Kernel (« Ouvrir » du toast vert). La demande est un ÉTAT : une activité recréée la retrouve.
 */
class KernelKeepOverlay @Inject constructor(
    private val navigator: KernelKeepNavigator,
    private val coordinator: KernelKeepCoordinator,
) : AppOverlay {
    @Composable
    override fun Content(navController: NavHostController) {
        val preparing by coordinator.isPreparing.collectAsState()
        KernelKeepPreparingIndicator(preparing)
        val destination by navigator.navigation.collectAsState()
        LaunchedEffect(navController, destination) {
            val target = destination ?: return@LaunchedEffect
            when (target) {
                KernelKeepNavigation.SHEET -> navController.navigateSingleTop(KernelDestinations.KEEP_ROUTE)
                KernelKeepNavigation.KERNEL -> navController.navigateSingleTop(KernelDestinations.ROUTE)
            }
            navigator.presented(target)
        }
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelKeepHostModule {
    @Binds
    @IntoSet
    fun bindLocals(provider: KernelKeepLocalsProvider): AppLocalsProvider

    @Binds
    @IntoSet
    fun bindOverlay(overlay: KernelKeepOverlay): AppOverlay
}
