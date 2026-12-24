package me.meeshy.app.startup

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Provider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.sdk.composer.ComposerCopySweeper

/**
 * Les copies gardées par l'onglet Meeshy partent avec le verrou de leur conversation et la suppression de leur message (#26286),
 * que le panneau soit ouvert ou non. Tout se construit sur le dispatcher IO : le démarrage n'attend rien.
 */
class ComposerCopySweepInitializer @Inject constructor(
    private val sweeper: Provider<ComposerCopySweeper>,
) : AppInitializer {
    override fun initialize() {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        scope.launch { sweeper.get().launchIn(scope) }
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface ComposerCopySweepModule {
    @Binds
    @IntoSet
    fun composerCopySweepInitializer(impl: ComposerCopySweepInitializer): AppInitializer
}
