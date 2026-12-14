package me.meeshy.app.navigation.graph

import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.kernel.KernelScreen
import me.meeshy.app.navigation.sheetComposable

/**
 * My Kernel (#23850), présenté en feuille comme sur iOS. L'entrée est la rangée « Ouvrir My Kernel » de l'écran
 * Sécurité. Fermer la feuille, c'est sortir du Kernel : ses clés s'effacent avec l'écran.
 */
class KernelDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.sheetComposable(ROUTE, navController, secure = true) { _, dismiss -> KernelScreen(onClose = dismiss) }
    }

    companion object {
        const val ROUTE = "settings/kernel"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KernelDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: KernelDestinations): NavGraphContributor
}
